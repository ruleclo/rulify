/**
 * The discount on a whole order at the till, as staff enter it: rupees off, a %
 * of the items, or a lower final total typed into the Total box. It only ever
 * comes off the items, never the delivery charge, and it's saved like every other
 * cut: in rupees, in the sale's discount.
 */
export type OrderDiscount =
  | { kind: "rs" | "pct"; value: string }
  /**
   * A final total typed in, kept with the full total (items + delivery) it was typed
   * against, so it lapses by itself when the cart or the delivery charge changes.
   */
  | { kind: "total"; value: string; base: number };

/** A discount on one cart line, as staff typed it: rupees off each piece, or a % of its price. */
export type LineDiscount = { kind: "rs" | "pct"; value: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The rupees a discount takes off. `goods` is what the items come to after any
 * lowered prices and exchange credit; `delivery` is the delivery charge.
 * The result is never below 0 or above `goods`. A % is rounded to whole rupees.
 */
export function orderDiscountCut(d: OrderDiscount | null, goods: number, delivery: number): number {
  if (!d || goods <= 0) return 0;
  const n = parseFloat(d.value);
  if (!Number.isFinite(n)) return 0;
  const cut =
    d.kind === "total" ? (d.base === goods + delivery ? round2(goods + delivery - n) : 0)
    : d.kind === "pct" ? Math.round((goods * Math.min(n, 100)) / 100)
    : round2(n);
  return Math.min(goods, Math.max(0, cut));
}

/**
 * The rupees a line discount takes off ONE piece priced `price`. Never below 0 or
 * above the price. A % is rounded to whole rupees, like the order's.
 */
export function lineDiscountCut(d: LineDiscount | null | undefined, price: number): number {
  if (!d || price <= 0) return 0;
  const n = parseFloat(d.value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const cut = d.kind === "pct" ? Math.round((price * Math.min(n, 100)) / 100) : round2(n);
  return Math.min(price, Math.max(0, cut));
}

/** How a discount reads after its name: " (10%)", " (rounded)" or nothing for rupees. */
export function discountLabel(d: OrderDiscount | LineDiscount | null | undefined): string {
  if (!d) return "";
  if (d.kind === "pct") return ` (${parseFloat(d.value)}%)`;
  if (d.kind === "total") return " (rounded)";
  return "";
}
