/**
 * How a walk-in was paid, kept in `Sale.payments` (JSON).
 *
 * `paymentMethod` stays CASH or QR for everything that already reads it (COD
 * logic, filters, the Sheets backup); `payments` adds the detail: which online
 * app was used, and a split such as 2,000 cash + 2,000 eSewa.
 * Missing (older orders, deliveries) = the whole amount by `paymentMethod`.
 */

export type PayVia = "cash" | "mobile_banking" | "esewa";
export type PaymentPart = { via: PayVia; amount: number };

export const PAY_VIA_LABEL: Record<PayVia, string> = {
  cash: "Cash",
  mobile_banking: "Mobile banking",
  esewa: "eSewa",
};

export const ONLINE_VIAS = ["mobile_banking", "esewa"] as const;
export type OnlineVia = (typeof ONLINE_VIAS)[number];

/** Reads `Sale.payments` safely; null when missing or malformed. */
export function readPayments(value: unknown): PaymentPart[] | null {
  if (!Array.isArray(value)) return null;
  const parts = value.filter(
    (p): p is PaymentPart =>
      !!p && typeof p === "object" && (p.via === "cash" || p.via === "mobile_banking" || p.via === "esewa") && typeof p.amount === "number" && p.amount > 0,
  );
  return parts.length ? parts : null;
}

/** Validates parts sent from the POS: known ways to pay, positive amounts, one entry per way. */
export function cleanPayments(value: unknown): PaymentPart[] | null {
  const parts = readPayments(value);
  if (!parts) return null;
  const merged = new Map<PayVia, number>();
  for (const p of parts) merged.set(p.via, Math.round(((merged.get(p.via) ?? 0) + p.amount) * 100) / 100);
  return [...merged].map(([via, amount]) => ({ via, amount }));
}

/** CASH when the cash part is the larger (or the only) one, QR otherwise. */
export const methodOfPayments = (parts: PaymentPart[]): "CASH" | "QR" => {
  const cash = parts.filter(p => p.via === "cash").reduce((s, p) => s + p.amount, 0);
  const online = parts.filter(p => p.via !== "cash").reduce((s, p) => s + p.amount, 0);
  return cash >= online ? "CASH" : "QR";
};

const npr = (n: number) => `Rs ${Math.round(n).toLocaleString("en-IN")}`;

/**
 * Short label: "Cash", "eSewa", "Cash Rs 2,000 + eSewa Rs 2,000".
 * Null when the sale has no payment detail (fall back to the old label).
 */
export function paymentPartsLabel(value: unknown): string | null {
  const parts = readPayments(value);
  if (!parts) return null;
  if (parts.length === 1) return PAY_VIA_LABEL[parts[0].via];
  return parts.map(p => `${PAY_VIA_LABEL[p.via]} ${npr(p.amount)}`).join(" + ");
}
