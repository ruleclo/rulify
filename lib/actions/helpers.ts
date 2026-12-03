import "server-only";

import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pushNotification } from "@/lib/push";
import type { Tenant } from "@/lib/tenant";

// Best-effort helpers used by the action modules. They run after the real work
// has committed, so they must never throw: reporting a saved sale as failed
// because its audit line didn't write would invite the user to ring it up twice.

export async function logActivity(tenant: Pick<Tenant, "storeId"> & { userId?: string }, action: string, details: string) {
  try {
    await db.activityLog.create({
      data: { storeId: tenant.storeId, action, details, userId: tenant.userId },
    });
  } catch (err) {
    console.error("[activity] failed to log", action, err);
  }
}

export async function notify(
  storeId: string,
  title: string,
  message: string,
  type: "info" | "warning" | "error"
) {
  try {
    await db.notification.create({ data: { storeId, title, message, type } });
  } catch (err) {
    console.error("[notification] failed to create", title, err);
    return;
  }
  // Phones with notifications switched on get it too. Sent after the reply, so
  // a slow push service never holds up the save (or the website's order call).
  const send = () => pushNotification(storeId, title, message);
  try {
    after(send);
  } catch {
    // Outside a request (scripts, tests): send now instead.
    await send();
  }
}

/**
 * Today's prefix for a document series, e.g. `RULE-20260101-` for orders and
 * `PO-20260101-` for purchase orders. Dated in Nepal time, so orders placed
 * before 05:45 local don't carry yesterday's date.
 */
export function documentStem(series: "RULE" | "PO") {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu" }).format(new Date());
  return `${series}-${today.replace(/-/g, "")}-`;
}

/**
 * A number the website gave an order: RULE-YYYYMMDD-NNNN, four digits. Website
 * orders keep it in Rulify, so the customer, Rulify, receipts and courier labels
 * all show the same number. Orders made in Rulify count with three digits
 * (RULE-YYYYMMDD-NNN), so the two series never meet.
 */
export const WEBSITE_ORDER_NUMBER = /^RULE-\d{8}-\d{4}$/;

/**
 * Next number in a daily series. Uses the highest existing number rather than a
 * row count, because a count reissues a number that is still taken as soon as
 * any earlier document has been deleted. The website's four-digit numbers
 * (0001…) are skipped: they're counted by the website, not here.
 */
export function nextDocumentNumber(stem: string, existing: string[]) {
  const highest = existing.reduce((max, value) => {
    const tail = value.slice(stem.length);
    if (/^0\d{3,}$/.test(tail)) return max;
    const seq = Number(tail);
    return Number.isFinite(seq) && seq > max ? seq : max;
  }, 0);
  return `${stem}${String(highest + 1).padStart(3, "0")}`;
}

/**
 * Makes documents in a store number themselves one at a time, until the calling
 * transaction ends. Without this, a burst of simultaneous orders all read the
 * same "next number" and can fail after running out of retries. NO KEY UPDATE
 * doesn't block the store's other inserts, which only need the row to exist.
 */
export async function lockDocumentNumbering(tx: Pick<Prisma.TransactionClient, "$queryRaw">, storeId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Store" WHERE "id" = ${storeId} FOR NO KEY UPDATE`;
}

// The app only supports a single physical location per store for now — this
// resolves (creating on demand) that store's warehouse so callers never deal
// with warehouse selection.
export async function getDefaultWarehouseIdFor(storeId: string) {
  const warehouse = await db.warehouse.findFirst({
    where: { storeId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (warehouse) return warehouse.id;

  // Upsert, so two first-time requests can't collide on the unique name.
  const created = await db.warehouse.upsert({
    where: { storeId_name: { storeId, name: "Default Warehouse" } },
    update: {},
    create: {
      storeId,
      name: "Default Warehouse",
      location: "Default location",
      description: "Auto-created default warehouse",
    },
  });
  return created.id;
}
