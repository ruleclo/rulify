"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { fetchResource, getCached, getCacheVersion, getServerCacheVersion, onSyncRequest, subscribeToCache } from "@/lib/resourceCache";
import { discountsByProduct, type WebsiteDiscount } from "@/lib/websiteDiscounts";

const KEY = "websiteDiscounts";
/** An event started, changed or ended early on the website reaches an open till within this long. */
const REFRESH_MS = 5 * 60_000;
const NONE: WebsiteDiscount[] = [];

async function fetchDiscounts(): Promise<WebsiteDiscount[]> {
  const res = await fetch("/api/website-discounts", { cache: "no-store" });
  if (!res.ok) throw new Error(`website discounts: ${res.status}`);
  return ((await res.json()) as { discounts: WebsiteDiscount[] }).discounts;
}

/**
 * The website's running discounts by product id. Kept apart from useResources so
 * a website that can't be reached never stops the till: `failed` says to check
 * prices by hand instead.
 */
export function useWebsiteDiscounts(products: { id: string; sku: string; name: string }[]) {
  useSyncExternalStore(subscribeToCache, getCacheVersion, getServerCacheVersion);
  const discounts = getCached<WebsiteDiscount[]>(KEY) ?? NONE;
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback((force = false) =>
    fetchResource(KEY, fetchDiscounts, { ttl: REFRESH_MS - 1_000, force }).then(
      () => { setFailed(false); return true; },
      () => { setFailed(true); return false; },
    ), []);

  useEffect(() => {
    const refresh = () => {
      setNow(Date.now());
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    const stopSync = onSyncRequest(async () => {
      if (!(await load(true))) throw new Error("website discounts not read"); // so Sync doesn't say all is up to date
    });
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      stopSync();
    };
  }, [load]);

  // The moment an event ends, its prices go, even if the website can't be asked.
  useEffect(() => {
    const ends = discounts.map(d => (d.endsAt ? Date.parse(d.endsAt) : Infinity)).filter(end => end > now);
    const wait = Math.min(...ends) - Date.now();
    if (!Number.isFinite(wait) || wait > REFRESH_MS * 2) return; // the refresh above comes round first
    const timer = setTimeout(() => {
      setNow(Date.now());
      void load(true);
    }, Math.max(0, wait) + 50);
    return () => clearTimeout(timer);
  }, [discounts, now, load]);

  const byProduct = useMemo(() => discountsByProduct(products, discounts, now), [products, discounts, now]);
  return { byProduct, failed, retry: () => void load(true) };
}
