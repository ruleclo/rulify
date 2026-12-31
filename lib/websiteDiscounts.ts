import { lineDiscountCut, type LineDiscount } from "./orderDiscount.ts";

/**
 * The website's discounts at the till: a product on offer at ruleclo.com (a sale
 * price or an event) is charged with the same discount over the counter. Rulify's
 * own prices never change; the discount is worked out on top while it lasts.
 */
export type WebsiteDiscount = {
  rulifyProductId: string | null;
  /** The product's URL name on the website, which is its SKU here. */
  slug: string;
  name: string;
  /** Whole % off, or null when the saving is only exact in rupees. */
  percent: number | null;
  fullPrice: number;
  price: number;
  /** When it ends by itself (an event); null for a sale price with no end. */
  endsAt: string | null;
};

export function isWebsiteDiscount(value: unknown): value is WebsiteDiscount {
  const d = value as Partial<WebsiteDiscount> | null;
  return Boolean(
    d &&
      (d.rulifyProductId === null || typeof d.rulifyProductId === "string") &&
      typeof d.slug === "string" && typeof d.name === "string" &&
      (d.percent === null || (Number.isInteger(d.percent) && d.percent! >= 1 && d.percent! <= 99)) &&
      Number.isFinite(d.fullPrice) && Number.isFinite(d.price) && d.price! >= 0 && d.fullPrice! > d.price! &&
      (d.endsAt === null || (typeof d.endsAt === "string" && !Number.isNaN(Date.parse(d.endsAt))))
  );
}

const matchKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Discounts still running at `now`, by Rulify product id. Products are matched like website orders: link, SKU, then name. */
export function discountsByProduct(products: { id: string; sku: string; name: string }[], discounts: WebsiteDiscount[], now: number) {
  const ids = new Set(products.map(p => p.id));
  const bySku = new Map(products.map(p => [matchKey(p.sku), p.id]));
  const byName = new Map(products.map(p => [matchKey(p.name), p.id]));
  const found = new Map<string, WebsiteDiscount>();
  for (const d of discounts) {
    if (d.endsAt && Date.parse(d.endsAt) <= now) continue;
    const id = (d.rulifyProductId && ids.has(d.rulifyProductId) ? d.rulifyProductId : undefined)
      ?? bySku.get(matchKey(d.slug)) ?? byName.get(matchKey(d.name));
    if (id) found.set(id, d);
  }
  return found;
}

/**
 * The website's discount on a product priced `price` here, or null. A shop price
 * already at or below the website's offer is left alone, so nothing is discounted twice.
 */
export function websiteLineDiscount(d: WebsiteDiscount | undefined, price: number): LineDiscount | null {
  if (!d || price <= d.price) return null;
  const saving = d.fullPrice - d.price;
  if (d.percent !== null) {
    const pct: LineDiscount = { kind: "pct", value: String(d.percent) };
    // At the website's own full price, charge exactly what it does (a % can round a rupee apart).
    if (price !== d.fullPrice || lineDiscountCut(pct, price) === saving) return pct;
  }
  return { kind: "rs", value: String(Math.min(saving, price)) };
}
