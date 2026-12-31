import "server-only";

import { db } from "@/lib/db";

// Read models for the dashboard. They take an already-resolved storeId, so one
// batched load pays for a single auth/tenant lookup, and they select only the
// relations the UI renders to keep the response small.

export function getCategories(storeId: string) {
  return db.category.findMany({ where: { storeId }, orderBy: { name: "asc" } });
}

export function getSuppliers(storeId: string) {
  return db.supplier.findMany({ where: { storeId }, orderBy: { companyName: "asc" } });
}

export async function getProducts(storeId: string, includeCostPrice = false) {
  const products = await db.product.findMany({
    relationLoadStrategy: "join",
    where: { storeId },
    orderBy: { name: "asc" },
    // Stock per size and colour, for clothing.
    include: { variants: { select: { id: true, size: true, color: true, quantity: true, lowStockIgnoredQty: true }, orderBy: [{ size: "asc" }, { color: "asc" }] } },
  });
  return includeCostPrice ? products : products.map(product => ({ ...product, costPrice: 0 }));
}

export function getStocks(storeId: string) {
  return db.stock.findMany({
    where: { storeId },
    select: { id: true, productId: true, warehouseId: true, quantity: true },
  });
}

export function getStockMovements(storeId: string) {
  return db.stockMovement.findMany({
    where: { storeId },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

// Every order is sent to the browser, so each field per line adds up quickly.
const saleInclude = {
  customer: { select: { code: true } },
  warehouse: { select: { name: true } },
  items: { select: { id: true, productId: true, variantId: true, quantity: true, returnedQty: true, unitPrice: true, variant: true, product: { select: { name: true, sku: true } } } },
} as const;

type BookedSale = { id: string; invoiceNumber: string; createdAt: Date; courierTrackingCode: string | null; courierBookedAt: Date | null };

/**
 * Orders booked with Upaya before the send time was saved (courierBookedAt) get
 * it once, from their "Sent To Upaya" activity entry (the latest, if booked more
 * than once), or their order date when there is none. Analytics counts
 * "Sent with Upaya" by that day. Looks only at the orders just loaded, so it
 * asks the database nothing when there is nothing to fill in.
 */
async function fillCourierBookedAt(storeId: string, sales: BookedSale[]) {
  const missing = sales.filter(s => s.courierTrackingCode !== null && s.courierBookedAt === null).slice(0, 500);
  if (missing.length === 0) return;
  const logs = await db.activityLog.findMany({
    where: { storeId, action: "Sent To Upaya", OR: missing.map(s => ({ details: { startsWith: `${s.invoiceNumber} ` } })) },
    select: { details: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const sentAt = new Map<string, Date>();
  for (const log of logs) sentAt.set(log.details.split(" ")[0], log.createdAt);
  const dated = missing.map(sale => ({ sale, at: sentAt.get(sale.invoiceNumber) ?? sale.createdAt }));
  await db.$transaction(dated.map(({ sale, at }) => db.sale.update({ where: { id: sale.id }, data: { courierBookedAt: at } })));
  for (const { sale, at } of dated) sale.courierBookedAt = at;
}

export async function getSales(storeId: string) {
  const sales = await db.sale.findMany({
    relationLoadStrategy: "join",
    where: { storeId },
    include: saleInclude,
    orderBy: { createdAt: "desc" },
  });
  await fillCourierBookedAt(storeId, sales).catch(err => console.error("[sales] could not fill Upaya send dates", err));
  return sales;
}

export function getPurchaseOrders(storeId: string) {
  return db.purchaseOrder.findMany({
    relationLoadStrategy: "join",
    where: { storeId },
    include: {
      supplier: { select: { companyName: true } },
      items: { include: { product: { select: { name: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export function getNotifications(storeId: string) {
  return db.notification.findMany({
    where: { storeId },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
}

export function getActivityLogs(storeId: string) {
  return db.activityLog.findMany({
    where: { storeId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

/**
 * The Notes page, newest first, with who wrote each: every open note (one jotted
 * down long ago must never drop off), and the most recently ticked-off ones.
 */
export async function getNotes(storeId: string) {
  const select = { id: true, body: true, pinned: true, doneAt: true, createdBy: true, createdAt: true, updatedAt: true } as const;
  const [open, done] = await Promise.all([
    db.note.findMany({ where: { storeId, doneAt: null }, orderBy: { createdAt: "desc" }, take: 2000, select }),
    db.note.findMany({ where: { storeId, doneAt: { not: null } }, orderBy: { doneAt: "desc" }, take: 300, select }),
  ]);
  const notes = [...open, ...done].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const ids = [...new Set(notes.map(n => n.createdBy).filter((id): id is string => Boolean(id)))];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(users.map(u => [u.id, u.name]));
  return notes.map(n => ({ ...n, author: n.createdBy ? names.get(n.createdBy) ?? null : null }));
}

/**
 * The cash counter's hand entries (cash taken out, counts), newest first:
 * everything since the latest count, which the balance is worked out from, and
 * at least the latest 30 for the history list. Cash sales come from `sales`.
 */
export async function getCashEntries(storeId: string) {
  const select = { id: true, kind: true, amount: true, note: true, createdAt: true } as const;
  const lastCount = await db.cashEntry.findFirst({
    where: { storeId, kind: "count" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const [sinceCount, recent] = await Promise.all([
    lastCount
      ? db.cashEntry.findMany({ where: { storeId, createdAt: { gte: lastCount.createdAt } }, orderBy: { createdAt: "desc" }, take: 5000, select })
      : Promise.resolve([]),
    db.cashEntry.findMany({ where: { storeId }, orderBy: { createdAt: "desc" }, take: 30, select }),
  ]);
  const byId = new Map([...sinceCount, ...recent].map(entry => [entry.id, entry]));
  return [...byId.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
