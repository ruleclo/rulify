"use server";

import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { requireTenant } from "@/lib/tenant";
import { guarded, UserError } from "@/lib/actions/result";
import { logActivity } from "@/lib/actions/helpers";
import { OWNER_COOKIE } from "@/lib/ownerPaths";
import { verifyOwnerToken } from "@/lib/ownerAccess";
import { formatNPR } from "@/lib/utils";

// The Dashboard's cash counter: cash taken out of it, and counts of what it
// actually held. Cash sales are added from the orders themselves (lib/cash.ts).
// Like the Dashboard, it's only for a device the owner has unlocked in Settings.

const MAX_AMOUNT = 10_000_000;
const MAX_NOTE = 200;

async function requireOwner() {
  if (!(await verifyOwnerToken((await cookies()).get(OWNER_COOKIE)?.value))) {
    throw new UserError("Unlock the Dashboard in Settings first. The cash counter is for the owner.");
  }
}

function cleanAmount(value: unknown, { allowZero }: { allowZero: boolean }) {
  const amount = typeof value === "number" ? Math.round(value * 100) / 100 : NaN;
  if (!Number.isFinite(amount) || amount < 0 || (!allowZero && amount === 0)) {
    throw new UserError(allowZero ? "Enter the cash you counted (0 or more)." : "Enter an amount more than 0.");
  }
  if (amount > MAX_AMOUNT) throw new UserError("That amount is too large. Check it and try again.");
  return amount;
}

function cleanNote(value: unknown) {
  const note = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (note.length > MAX_NOTE) throw new UserError(`Keep the note under ${MAX_NOTE} characters.`);
  return note || null;
}

/** Cash taken out of the counter: for rent, a bank deposit, the owner… */
export async function recordCashOut(input: { amount: number; note?: string }) {
  return guarded("Could not save this cash out.", async () => {
    const tenant = await requireTenant();
    await requireOwner();
    const amount = cleanAmount(input?.amount, { allowZero: false });
    const note = cleanNote(input?.note);
    const entry = await db.cashEntry.create({
      data: { storeId: tenant.storeId, kind: "out", amount, note, createdBy: tenant.userId },
      select: { id: true },
    });
    await logActivity(tenant, "Cash Out", `${formatNPR(amount)} taken out of the cash counter${note ? ` · ${note}` : ""}`);
    return entry;
  });
}

/** The counter was counted: from now on its cash starts from this amount. */
export async function recordCashCount(input: { amount: number; note?: string }) {
  return guarded("Could not save this count.", async () => {
    const tenant = await requireTenant();
    await requireOwner();
    const amount = cleanAmount(input?.amount, { allowZero: true });
    const note = cleanNote(input?.note);
    const entry = await db.cashEntry.create({
      data: { storeId: tenant.storeId, kind: "count", amount, note, createdBy: tenant.userId },
      select: { id: true },
    });
    await logActivity(tenant, "Cash Counted", `The cash counter held ${formatNPR(amount)}${note ? ` · ${note}` : ""}`);
    return entry;
  });
}

/** Removes a cash out or count saved by mistake. */
export async function deleteCashEntry(id: string) {
  return guarded("Could not remove this entry.", async () => {
    const tenant = await requireTenant();
    await requireOwner();
    const entry = await db.cashEntry.findFirst({
      where: { id: String(id), storeId: tenant.storeId },
      select: { id: true, kind: true, amount: true, note: true },
    });
    // Already gone (removed on another phone) is fine: the outcome is the same.
    if (!entry) return { id: String(id) };
    await db.cashEntry.deleteMany({ where: { id: entry.id, storeId: tenant.storeId } });
    await logActivity(
      tenant,
      "Cash Entry Removed",
      `${entry.kind === "count" ? "Count" : "Cash out"} of ${formatNPR(entry.amount)} removed${entry.note ? ` · ${entry.note}` : ""}`
    );
    return { id: entry.id };
  });
}
