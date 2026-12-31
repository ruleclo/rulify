"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { refreshCourierShipments, syncWebsiteOrders } from "@/app/actions";
import { requestSync } from "@/lib/resourceCache";
import { cn } from "@/lib/utils";

/**
 * One tap brings everything up to date: website orders, Upaya statuses,
 * notifications and the page on screen. Rulify doesn't check the server on a
 * timer (that keeps it inside Vercel's free plan), so this is how staff pull in
 * news while the app stays open. Reloading the app does the same.
 */
export function useSync() {
  const [syncing, setSyncing] = useState(false);

  async function sync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const [website] = await Promise.all([
        syncWebsiteOrders().catch(() => null),
        refreshCourierShipments().catch(() => null),
      ]);
      const complete = await requestSync();
      const imported = website?.ok ? website.data.imported : 0;
      if (!complete) toast.warning("Synced, but some things couldn't be checked. Try again in a moment.");
      else toast.success(imported > 0 ? `Synced: ${imported} new website order${imported > 1 ? "s" : ""}.` : "Everything is up to date.");
    } catch {
      toast.error("Couldn't sync. Check your connection and try again.");
    } finally {
      setSyncing(false);
    }
  }

  return { syncing, sync };
}

export function SyncButton() {
  const { syncing, sync } = useSync();
  return (
    <button
      type="button"
      onClick={sync}
      disabled={syncing}
      aria-label="Sync"
      title="Sync orders, notifications and Upaya"
      className="flex items-center justify-center gap-1.5 w-10 h-10 sm:w-8 sm:h-8 lg:w-auto lg:px-2.5 rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors shrink-0 disabled:opacity-60"
    >
      <RefreshCw size={15} className={cn(syncing && "animate-spin")} />
      <span className="hidden lg:inline text-xs font-semibold">{syncing ? "Syncing…" : "Sync"}</span>
    </button>
  );
}
