"use client";

import { useSyncExternalStore } from "react";
import { getCached } from "@/lib/resourceCache";

// Rule has one shop, so every page shows everything ("all"). The shop helpers
// stay so website orders and products keep their "originals" tag.

export type Shop = "all" | "originals";
export type ShopName = Exclude<Shop, "all">;

export const SHOP_LABELS: Record<Shop, string> = { all: "All shops", originals: "Originals" };
/** The product "brand" text that puts a product in a shop. */
export const SHOP_BRAND: Record<ShopName, string> = { originals: "Rule Originals" };

const STORAGE_KEY = "karmify_shop";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function readShop(): Shop {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "originals" ? "originals" : "all";
  } catch {
    return "all";
  }
}

export function useShop(): Shop {
  return useSyncExternalStore(subscribe, readShop, () => "all");
}

export function setShop(shop: Shop) {
  try {
    sessionStorage.setItem(STORAGE_KEY, shop);
  } catch {
    // Storage blocked: stays on all.
  }
  listeners.forEach(listener => listener());
}

/** A product's shop from its brand text ("Rule Originals" → originals); null = not set. */
export function productShop(brand: string | null | undefined): ShopName | null {
  const b = (brand ?? "").toLowerCase();
  if (b.includes("original") || b.includes("activewear")) return "originals";
  return null;
}

type SaleLike = { brand?: string | null; customerAddress?: string | null; items?: { productId: string }[] };
type ProductLike = { id: string; brand?: string | null };

/** A sale's shop: stored on it, else from a website tag in the address, else from its products. */
export function saleShop(sale: SaleLike, shopOfProduct: (productId: string) => ShopName | null): ShopName | null {
  if (sale.brand === "originals") return sale.brand;
  const tag = /^\[([^\]]+)\]/.exec(sale.customerAddress ?? "")?.[1];
  const fromTag = tag ? productShop(tag) : null;
  if (fromTag) return fromTag;
  for (const item of sale.items ?? []) {
    const shop = shopOfProduct(item.productId);
    if (shop) return shop;
  }
  return null;
}

/** The shop a cart's products all belong to, or null when mixed/unset. */
export function shopOfProducts(products: ProductLike[]): ShopName | null {
  const shops = new Set(products.map(p => productShop(p.brand)));
  return shops.size === 1 ? [...shops][0] : null;
}

/** Keeps only the selected shop's rows of a loaded resource (by cache key). */
export function filterForShop(key: string, raw: unknown, shop: Shop): unknown {
  if (shop === "all" || !Array.isArray(raw)) return raw;
  const products = (getCached<ProductLike[]>("products") ?? []) as ProductLike[];
  const shopById = new Map(products.map(p => [p.id, productShop(p.brand)]));
  const inShop = (productId: string) => shopById.get(productId) === shop;

  switch (key) {
    case "products":
      return (raw as ProductLike[]).filter(p => productShop(p.brand) === shop);
    case "stocks":
    case "movements":
      return (raw as { productId: string }[]).filter(row => inShop(row.productId));
    case "sales":
      return (raw as SaleLike[]).filter(sale => saleShop(sale, id => shopById.get(id) ?? null) === shop);
    default:
      return raw;
  }
}
