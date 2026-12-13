"use server";

import { cookies } from "next/headers";
import * as queries from "@/lib/queries";
import { requireTenant } from "@/lib/tenant";
import { guarded } from "@/lib/actions/result";
import type { ResourceBatch, ResourceKey } from "@/lib/types";
import { OWNER_COOKIE } from "@/lib/ownerPaths";
import { verifyOwnerToken } from "@/lib/ownerAccess";

const LOADERS = {
  products: queries.getProducts,
  categories: queries.getCategories,
  suppliers: queries.getSuppliers,
  stocks: queries.getStocks,
  sales: queries.getSales,
  movements: queries.getStockMovements,
  orders: queries.getPurchaseOrders,
  activities: queries.getActivityLogs,
  notifications: queries.getNotifications,
  notes: queries.getNotes,
  cash: queries.getCashEntries,
} satisfies Record<ResourceKey, (storeId: string) => Promise<unknown>>;

/**
 * Loads several resources in one round trip. Server Functions are dispatched
 * one at a time by the client, so calling one per resource made a dashboard
 * load wait on a chain of requests. A failing resource is reported on its own
 * instead of failing the whole batch.
 */
export async function loadResources(keys: ResourceKey[]): Promise<ResourceBatch> {
  const known = [...new Set(keys)].filter(key => Object.hasOwn(LOADERS, key));

  const tenant = await guarded("Could not load your store.", requireTenant);
  if (!tenant.ok) {
    return Object.fromEntries(known.map(key => [key, { ok: false, message: tenant.message }])) as ResourceBatch;
  }
  const { storeId } = tenant.data;

  // Cost prices and the cash counter are for the owner: only on a device unlocked in Settings.
  const isOwner = known.includes("products") || known.includes("cash")
    ? Boolean(await verifyOwnerToken((await cookies()).get(OWNER_COOKIE)?.value))
    : false;
  const settled = await Promise.allSettled(known.map(key =>
    key === "products" ? queries.getProducts(storeId, isOwner)
      : key === "cash" && !isOwner ? Promise.resolve(null)
      : LOADERS[key](storeId)
  ));

  return Object.fromEntries(
    known.map((key, i) => {
      if (key === "cash" && !isOwner) return [key, { ok: false, message: "Unlock the Dashboard in Settings to see the cash counter." }];
      const outcome = settled[i];
      if (outcome.status === "fulfilled") return [key, { ok: true, data: outcome.value }];
      console.error(`[resources] failed to load ${key}`, outcome.reason);
      return [key, { ok: false, message: `Could not load ${key}.` }];
    })
  ) as ResourceBatch;
}
