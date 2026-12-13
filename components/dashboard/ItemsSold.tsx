"use client";

// Dashboard → Items sold: how many pieces of each item sold today, in the last
// 7 days or the last 30 days, best sellers first, split into shop and online.

import React, { useMemo, useState } from "react";
import { cn, formatNPR } from "@/lib/utils";
import { LowStockRowPlaceholder } from "@/components/skeletons/placeholders";
import { countsAsSale } from "@/lib/orders";
import { isShopSale } from "@/lib/analytics";
import { buildBuckets } from "@/components/dashboard/RangeSelector";
import type { Sale } from "@/lib/types";

const card = "bg-card border border-border/80 rounded-2xl shadow-sm";

const PERIODS = [
  { key: "today", label: "Today", note: "today" },
  { key: "week", label: "7 days", note: "in the last 7 days" },
  { key: "month", label: "30 days", note: "in the last 30 days" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

type Row = { productId: string; name: string; pieces: number; shop: number; online: number; revenue: number };

export function ItemsSold({ sales, loading, className }: { sales: Sale[]; loading: boolean; className?: string }) {
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [showAll, setShowAll] = useState(false);

  const { rows, pieces } = useMemo(() => {
    const buckets = buildBuckets(period);
    const start = buckets[0].start.getTime();
    const end = buckets[buckets.length - 1].end.getTime();
    const byProduct = new Map<string, Row>();
    for (const sale of sales) {
      const t = new Date(sale.createdAt).getTime();
      if (t < start || t >= end || !countsAsSale(sale)) continue;
      const shop = isShopSale(sale);
      for (const item of sale.items) {
        const row = byProduct.get(item.productId) ?? { productId: item.productId, name: item.product.name, pieces: 0, shop: 0, online: 0, revenue: 0 };
        row.pieces += item.quantity;
        if (shop) row.shop += item.quantity;
        else row.online += item.quantity;
        row.revenue += item.quantity * item.unitPrice;
        byProduct.set(item.productId, row);
      }
    }
    const rows = [...byProduct.values()].sort((a, b) => b.pieces - a.pieces || b.revenue - a.revenue || a.name.localeCompare(b.name));
    return { rows, pieces: rows.reduce((sum, row) => sum + row.pieces, 0) };
  }, [sales, period]);

  const visible = showAll ? rows : rows.slice(0, 8);
  const note = PERIODS.find(p => p.key === period)?.note ?? "";

  return (
    <section className={cn(card, "flex flex-col p-5 sm:p-6", className)} aria-labelledby="items-sold-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="items-sold-title" className="text-base font-bold text-foreground">Items sold</h2>
          <p className="text-[11px] text-muted-foreground">
            {loading ? "Pieces of each item" : `${pieces} piece${pieces === 1 ? "" : "s"} of ${rows.length} item${rows.length === 1 ? "" : "s"} ${note} · best sellers first`}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="radiogroup" aria-label="Period">
          {PERIODS.map(p => (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={period === p.key}
              onClick={() => {
                setPeriod(p.key);
                setShowAll(false);
              }}
              className={cn(
                "cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                period === p.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3 border-b border-border/60 pb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="w-7 shrink-0" />
        <span className="min-w-0 flex-1">Item</span>
        <span className="hidden w-12 shrink-0 text-right sm:block">Shop</span>
        <span className="hidden w-12 shrink-0 text-right sm:block">Online</span>
        <span className="w-14 shrink-0 text-right">Pieces</span>
      </div>
      <ol className="mt-1 divide-y divide-border/40">
        {loading ? (
          Array.from({ length: 4 }, (_, i) => <li key={i} className="py-1.5"><LowStockRowPlaceholder /></li>)
        ) : rows.length === 0 ? (
          <li className="py-8 text-center text-xs text-muted-foreground">Nothing sold {note} yet.</li>
        ) : (
          visible.map((row, i) => (
            <li key={row.productId} className="flex items-center gap-3 py-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-black text-muted-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-foreground">{row.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {formatNPR(row.revenue)}
                  <span className="sm:hidden"> · {row.shop} shop · {row.online} online</span>
                </span>
              </span>
              <span className="hidden w-12 shrink-0 text-right text-xs text-muted-foreground sm:block">{row.shop}</span>
              <span className="hidden w-12 shrink-0 text-right text-xs text-muted-foreground sm:block">{row.online}</span>
              <span className="w-14 shrink-0 text-right text-sm font-black text-foreground">{row.pieces}</span>
            </li>
          ))
        )}
      </ol>
      {!loading && rows.length > 8 && (
        <button
          type="button"
          onClick={() => setShowAll(v => !v)}
          aria-expanded={showAll}
          className="mt-2 w-full cursor-pointer text-center text-[11px] font-semibold text-muted-foreground hover:text-foreground"
        >
          {showAll ? "Show fewer" : `Show all ${rows.length} items`}
        </button>
      )}
    </section>
  );
}
