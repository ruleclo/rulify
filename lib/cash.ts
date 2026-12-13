import { countsAsSale } from "@/lib/orders";
import { readPayments } from "@/lib/payments";

// The shop's cash counter (Dashboard → Cash in counter). It starts from the
// latest count, adds the cash of every walk-in sale made since, and takes off
// what was taken out by hand (CashEntry). Online payments and COD never reach it.

type CashSale = {
  createdAt: Date | string;
  paymentMethod: string;
  payments?: unknown;
  totalAmount: number;
  source?: string | null;
  deliveryStatus?: string | null;
  kind?: string | null;
};

type CashEntryLike = { id: string; kind: string; amount: number; note: string | null; createdAt: Date | string };

/**
 * Cash a sale put in the counter: a walk-in paid in cash (studio, Yango or
 * Pathao), or the cash part of a split. Nothing for online payments, COD (the
 * rider collects it), website orders, cancelled orders or PR give-aways.
 */
export function cashIntoCounter(sale: CashSale): number {
  if (!countsAsSale(sale) || sale.paymentMethod === "COD" || sale.source === "website") return 0;
  const parts = readPayments(sale.payments);
  if (parts) return parts.filter(part => part.via === "cash").reduce((sum, part) => sum + part.amount, 0);
  return sale.paymentMethod === "CASH" ? sale.totalAmount : 0;
}

export type CounterBalance = {
  counted: number;
  countedAt: Date;
  cashSales: number;
  cashSaleCount: number;
  takenOut: number;
  balance: number;
};

/** What the counter should hold now, or null until it has been counted once. `entries` are newest first. */
export function counterBalance(entries: CashEntryLike[], sales: CashSale[]): CounterBalance | null {
  const count = entries.find(entry => entry.kind === "count");
  if (!count) return null;
  const since = new Date(count.createdAt).getTime();
  let cashSales = 0;
  let cashSaleCount = 0;
  let takenOut = 0;
  for (const sale of sales) {
    if (new Date(sale.createdAt).getTime() <= since) continue;
    const cash = cashIntoCounter(sale);
    if (cash > 0) {
      cashSales += cash;
      cashSaleCount += 1;
    }
  }
  for (const entry of entries) {
    if (entry.kind === "out" && new Date(entry.createdAt).getTime() > since) takenOut += entry.amount;
  }
  return {
    counted: count.amount,
    countedAt: new Date(count.createdAt),
    cashSales,
    cashSaleCount,
    takenOut,
    balance: Math.round((count.amount + cashSales - takenOut) * 100) / 100,
  };
}
