"use client";

import React, { useMemo, useState } from "react";
import { ArrowLeftRight, Plus, AlertTriangle, CheckCircle2, Package, ArrowRight, ArrowLeft, Wrench, RefreshCw, Search, EyeOff } from "lucide-react";
import { recordStockMovement, setLowStockIgnored } from "@/app/actions";
import { cn } from "@/lib/utils";
import { MOVEMENT_COLUMNS, PlaceholderRows, STOCK_COLUMNS } from "@/components/skeletons/placeholders";
import { EmptyState } from "@/components/shared/EmptyState";
import { useResources } from "@/lib/useResources";
import { resources } from "@/lib/resources";
import { Dropdown } from "@/components/shared/Dropdown";
import { ShowMoreButton, useShowMore } from "@/components/shared/ShowMore";
import { Modal } from "@/components/shared/Modal";
import { Button } from "@/components/shared/Button";
import { mutate } from "@/lib/mutate";
import { useUrlState } from "@/lib/useUrlState";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { lowStockLines, lowStockName, type LowStockLine } from "@/lib/lowStock";

type MovementType = "STOCK_IN" | "STOCK_OUT" | "DAMAGED" | "RETURNED" | "ADJUSTMENT";

const MOVEMENT_TYPES = [
  { value: "STOCK_IN", label: "Stock In", color: "emerald", icon: ArrowLeft },
  { value: "STOCK_OUT", label: "Stock Out", color: "blue", icon: ArrowRight },
  { value: "DAMAGED", label: "Damaged", color: "red", icon: AlertTriangle },
  { value: "ADJUSTMENT", label: "Adjustment", color: "amber", icon: Wrench },
  { value: "RETURNED", label: "Returned", color: "violet", icon: RefreshCw },
] as const;

const BLANK_FORM = { productId: "", type: "STOCK_IN" as MovementType, quantity: 1, notes: "" };
const BLANK_FORM_JSON = JSON.stringify(BLANK_FORM);

// Ledger filters. Restocks are saved as STOCK_IN with notes starting "Restock",
// so "Stock in" here means the other stock-ins.
const isRestock = (m: { type: string; notes?: string | null }) => m.type === "STOCK_IN" && /^restock/i.test(m.notes ?? "");
const LEDGER_FILTERS = [
  { value: "all", label: "All", match: () => true },
  { value: "in", label: "Stock in", match: (m: { type: string; notes?: string | null }) => m.type === "STOCK_IN" && !isRestock(m) },
  { value: "restock", label: "Restock", match: isRestock },
  { value: "out", label: "Stock out", match: (m: { type: string }) => m.type === "STOCK_OUT" },
  { value: "adjust", label: "Adjustments", match: (m: { type: string }) => m.type === "ADJUSTMENT" },
  { value: "damaged", label: "Damaged", match: (m: { type: string }) => m.type === "DAMAGED" },
  { value: "returned", label: "Returned", match: (m: { type: string }) => m.type === "RETURNED" },
  { value: "other", label: "Other", match: (m: { type: string }) => !["STOCK_IN", "STOCK_OUT", "ADJUSTMENT", "DAMAGED", "RETURNED"].includes(m.type) },
] as const;
type LedgerFilter = (typeof LEDGER_FILTERS)[number]["value"];

// +1 when the movement added stock, -1 when it took stock away. Every movement
// names the warehouse stock came into (destWhId) or left (sourceWhId), which
// also gives adjustments their direction; the type is the fallback.
function movementSign(m: { type: string; sourceWhId?: string | null; destWhId?: string | null }) {
  if (m.destWhId && !m.sourceWhId) return 1;
  if (m.sourceWhId && !m.destWhId) return -1;
  return m.type === "STOCK_OUT" || m.type === "DAMAGED" ? -1 : 1;
}

const TYPE_STYLES: Record<string, string> = {
  STOCK_IN: "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400",
  STOCK_OUT: "bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-400",
  DAMAGED: "bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-400",
  ADJUSTMENT: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400",
  RETURNED: "bg-violet-100 dark:bg-violet-950/30 text-violet-700 dark:text-violet-400",
};

export default function InventoryPage() {
  const { products, stocks, movements, loading, refetch } = useResources({
    products: resources.products,
    stocks: resources.stocks,
    movements: resources.movements,
  });
  const [showModal, setShowModal] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState(BLANK_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useUrlState("q");
  const [lowOnly, setLowOnly] = useState(false);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("all");
  const [ledgerLimit, setLedgerLimit] = useState(30);
  const filteredMovements = useMemo(() => {
    const match = LEDGER_FILTERS.find(f => f.value === ledgerFilter)?.match ?? (() => true);
    return movements.filter(m => match(m));
  }, [movements, ledgerFilter]);

  const stockByProduct = useMemo(() => {
    const totals = new Map<string, number>();
    for (const s of stocks) totals.set(s.productId, (totals.get(s.productId) ?? 0) + s.quantity);
    return totals;
  }, [stocks]);

  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);

  const getTotalStock = (productId: string) => stockByProduct.get(productId) ?? 0;

  // Low stock per size and colour (ignored alerts left out), grouped by product.
  const lowByProduct = useMemo(() => {
    const map = new Map<string, LowStockLine[]>();
    for (const line of lowStockLines(products, stockByProduct)) {
      if (line.ignored) continue;
      map.set(line.productId, [...(map.get(line.productId) ?? []), line]);
    }
    return map;
  }, [products, stockByProduct]);

  const visibleProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(p => {
      if (lowOnly && !lowByProduct.has(p.id)) return false;
      return !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [products, search, lowOnly, lowByProduct]);

  const { visible: displayedProducts, remaining, step, showMore } = useShowMore(visibleProducts);

  // Counts sizes/colours, not products: a jacket low in two sizes is two alerts.
  const lowCount = useMemo(() => [...lowByProduct.values()].reduce((n, lines) => n + lines.length, 0), [lowByProduct]);

  const [ignoreTarget, setIgnoreTarget] = useState<LowStockLine | null>(null);

  async function ignoreLow(line: LowStockLine) {
    const result = await mutate(
      () => setLowStockIgnored({ productId: line.productId, variantId: line.variantId, ignore: true }),
      { success: `Ignoring ${lowStockName(line)} until it's restocked.` }
    );
    if (result.ok) await refetch();
  }

  async function handleSubmit() {
    setError("");
    const { productId, type, quantity, notes } = form;
    if (!productId) return setError("Please select a product.");
    if (quantity <= 0) return setError("Quantity must be greater than 0.");
    if (["STOCK_OUT", "DAMAGED"].includes(type)) {
      const available = getTotalStock(productId);
      if (quantity > available) return setError(`Insufficient stock. Only ${available} units available.`);
    }

    setSubmitting(true);
    const result = await mutate(
      () => recordStockMovement({ productId, type, quantity, notes: notes.trim() || undefined }),
      { success: `${MOVEMENT_TYPES.find(t => t.value === type)?.label} of ${quantity} recorded for ${productById.get(productId)?.name ?? "product"}.` }
    );
    if (result.ok) {
      setShowModal(false);
      setForm(BLANK_FORM);
      await refetch();
    }
    setSubmitting(false);
  }

  return (
<>
      <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Inventory & Stock Hub</h1>
          <p className="text-xs text-muted-foreground mt-0.5">Track and audit stock for your store</p>
        </div>
        <Button onClick={() => { setShowModal(true); setError(""); }} className="shrink-0">
          <Plus size={16} />
          Record Movement
        </Button>
      </div>

      {/* Stock Levels */}
      <div className="bg-card border border-border/80 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-5 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base">Stock Levels</h2>
            <p className="text-[11px] text-muted-foreground mt-0.5">Current physical unit counts</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or SKU..." aria-label="Search stock levels" className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/20" />
            </div>
            <button type="button" aria-pressed={lowOnly} onClick={() => setLowOnly(v => !v)} className={cn("flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap transition-colors", lowOnly ? "bg-red-600 text-white border-red-600" : "bg-background text-muted-foreground border-border hover:bg-muted")}>
              <AlertTriangle size={12} /> Low{!loading && ` (${lowCount})`}
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/20 border-b border-border/40">
                <th className="text-left px-3.5 sm:px-5 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide">Product</th>
                <th className="text-left px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide hidden sm:table-cell">Min Level</th>
                <th className="text-right px-3.5 sm:px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide">Total</th>
                <th className="text-center px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide hidden sm:table-cell">Health</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {loading && <PlaceholderRows columns={STOCK_COLUMNS} rows={8} cellClassName="px-5 py-4" />}
              {!loading && products.length === 0 && (
                <EmptyState colSpan={4} icon={Package} title="No products yet" description="Add products in the catalog to start tracking their stock levels here." />
              )}
              {!loading && products.length > 0 && visibleProducts.length === 0 && (
                <EmptyState colSpan={4} icon={Search} title="No matching products" description="Try a different search or turn off the low stock filter." />
              )}
              {!loading && displayedProducts.map(prod => {
                const total = getTotalStock(prod.id);
                const lowLines = lowByProduct.get(prod.id) ?? [];
                const isLow = lowLines.length > 0;
                const sized = prod.variants.length > 0;
                return (
                  <tr key={prod.id} className="data-row">
                    <td className="px-3.5 sm:px-5 py-4">
                      <div className="flex items-start gap-3 sm:items-center">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 border border-border/40 flex items-center justify-center shrink-0">
                          <Package size={14} className="text-primary/70" />
                        </div>
                        <div>
                          <p className="font-semibold text-xs text-foreground">{prod.name}</p>
                          <p className="text-[11px] text-muted-foreground font-mono">{prod.sku}</p>
                          {/* Phones: the min level here, its column is hidden */}
                          <p className="text-[11px] text-muted-foreground sm:hidden">Min {prod.minStockLevel}{sized ? " per size/colour" : ""}</p>
                          {isLow && (
                            <ul className="mt-1.5 flex flex-wrap gap-1" aria-label={`Low stock for ${prod.name}`}>
                              {lowLines.map(line => (
                                <li key={line.key} className={cn("inline-flex items-center gap-1 rounded-md pl-1.5 pr-0.5 py-0.5 text-[10px] font-bold", line.quantity <= 0 ? "bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-400" : "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400")}>
                                  {line.variant ? `${line.variant}: ` : ""}{line.quantity <= 0 ? "out" : `${line.quantity} left`}
                                  <button
                                    type="button"
                                    onClick={() => setIgnoreTarget(line)}
                                    title="Ignore until restocked"
                                    aria-label={`Ignore low stock for ${lowStockName(line)}`}
                                    // The invisible ::before pad makes a 32px target for fingers around the small icon.
                                    className="relative flex h-4 w-4 items-center justify-center rounded opacity-70 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer before:absolute before:-inset-2 before:content-['']"
                                  >
                                    <EyeOff size={10} />
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4 hidden sm:table-cell">
                      <span className="text-xs font-semibold text-muted-foreground">{prod.minStockLevel} units{sized && <span className="block text-[10px] font-medium">per size/colour</span>}</span>
                    </td>
                    <td className="px-3.5 sm:px-4 py-4 text-right align-top sm:align-middle">
                      <span className={cn("text-sm font-extrabold", isLow && !sized ? "text-red-500" : "text-foreground")}>{total}</span>
                      <span className={cn("mt-1 flex justify-end text-[10px] font-bold sm:hidden", isLow ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400")}>{isLow ? "Low" : "OK"}</span>
                    </td>
                    <td className="px-4 py-4 text-center hidden sm:table-cell">
                      <span className={cn("inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full", isLow ? "bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-400" : "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400")}>
                        {isLow ? <AlertTriangle size={9} /> : <CheckCircle2 size={9} />}
                        {isLow ? "Low" : "OK"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!loading && <ShowMoreButton remaining={remaining} step={step} onClick={showMore} />}
      </div>

      {/* Movement Log */}
      <div className="bg-card border border-border/80 rounded-2xl shadow-sm overflow-hidden">
        <div className="p-5 border-b border-border/60">
          <h2 className="font-bold text-base">Stock Movement Ledger</h2>
          <p className="text-[11px] text-muted-foreground mt-0.5">Full audit trail of every stock event recorded in the system</p>
          <div className="mt-3 flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-0.5" role="group" aria-label="Filter movements">
            {LEDGER_FILTERS.map(f => (
              <button
                key={f.value}
                type="button"
                aria-pressed={ledgerFilter === f.value}
                onClick={() => { setLedgerFilter(f.value); setLedgerLimit(30); }}
                className={cn(
                  "shrink-0 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors",
                  ledgerFilter === f.value ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/20 border-b border-border/40">
                <th className="text-left px-5 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide hidden sm:table-cell">Type</th>
                <th className="text-left px-3.5 sm:px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide">Product</th>
                <th className="text-right px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide">Qty</th>
                <th className="text-left px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide hidden lg:table-cell">Notes</th>
                <th className="text-right px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wide">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {loading && <PlaceholderRows columns={MOVEMENT_COLUMNS} rows={5} />}
              {!loading && movements.length === 0 && (
                <EmptyState colSpan={5} icon={ArrowLeftRight} title="No stock movements yet" description="Record a stock-in, stock-out, or adjustment and it will appear in this ledger." />
              )}
              {!loading && movements.length > 0 && filteredMovements.length === 0 && (
                <EmptyState colSpan={5} icon={Search} title="No movements of this kind" description="None in the latest 100 movements. Pick another filter." />
              )}
              {!loading && filteredMovements.slice(0, ledgerLimit).map(mov => {
                const prod = productById.get(mov.productId);
                return (
                  <tr key={mov.id} className="data-row">
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <span className={cn("text-[11px] font-bold uppercase px-2.5 py-1 rounded-lg", TYPE_STYLES[mov.type] ?? "bg-muted text-muted-foreground")}>
                        {isRestock(mov) ? "Restock" : mov.type.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-3.5 sm:px-4 py-3.5">
                      {/* Phones: the type here, its column is hidden */}
                      <span className={cn("mb-1 inline-block text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md sm:hidden", TYPE_STYLES[mov.type] ?? "bg-muted text-muted-foreground")}>
                        {isRestock(mov) ? "Restock" : mov.type.replace("_", " ")}
                      </span>
                      <p className="text-xs font-semibold">{prod?.name ?? "—"}</p>
                      <p className="text-[11px] text-muted-foreground font-mono">{prod?.sku}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span className={cn("font-bold text-sm tabular-nums whitespace-nowrap", movementSign(mov) > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
                        {movementSign(mov) > 0 ? "+" : "−"}{mov.quantity}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 hidden lg:table-cell">
                      <p className="text-[11px] text-muted-foreground min-w-[240px] whitespace-normal break-words">{mov.notes ?? "—"}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <p className="text-[11px] text-muted-foreground whitespace-nowrap">{new Date(mov.createdAt).toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" })}</p>
                      <p className="text-[11px] text-muted-foreground/80 whitespace-nowrap">{new Date(mov.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!loading && filteredMovements.length > ledgerLimit && (
          <div className="p-3 border-t border-border/40 text-center">
            <button type="button" onClick={() => setLedgerLimit(n => n + 30)} className="text-xs font-semibold text-primary hover:underline">
              Show more ({filteredMovements.length - ledgerLimit} left)
            </button>
          </div>
        )}
      </div>

      {/* Stock Movement Modal */}
      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title="Record Stock Movement"
        icon={ArrowLeftRight}
        busy={submitting}
        dirty={JSON.stringify(form) !== BLANK_FORM_JSON}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowModal(false)} disabled={submitting} className="flex-1">Cancel</Button>
            <Button onClick={handleSubmit} loading={submitting} className="flex-1">{submitting ? "Applying…" : "Apply Movement"}</Button>
          </>
        }
      >
            <div className="p-5 sm:p-6 space-y-3">
              {/* Movement Type Picker */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-muted-foreground">Movement Type</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MOVEMENT_TYPES.map(t => (
                    <button key={t.value} type="button" aria-pressed={form.type === t.value} onClick={() => setForm(f => ({ ...f, type: t.value }))} className={cn("flex flex-col items-center gap-1 py-3 rounded-xl border text-xs font-semibold transition-all", form.type === t.value ? "border-primary bg-primary/5 text-primary" : "border-border bg-muted/20 text-muted-foreground hover:border-border/80 hover:text-foreground")}>
                      <t.icon size={15} />
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-muted-foreground">Product</label>
                <Dropdown
                  aria-label="Product"
                  value={form.productId}
                  onChange={v => setForm(f => ({ ...f, productId: v }))}
                  placeholder="Select product..."
                  options={products.map(p => ({ value: p.id, label: `${p.name} (${p.sku})` }))}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="movement-qty" className="text-xs font-semibold text-muted-foreground">Quantity</label>
                <input id="movement-qty" type="number" inputMode="numeric" min={1} value={form.quantity || ""} onChange={e => setForm(f => ({ ...f, quantity: Math.max(0, parseInt(e.target.value) || 0) }))} className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20" />
              </div>

              {form.productId && ["STOCK_OUT", "DAMAGED"].includes(form.type) && (
                <div className="flex items-center gap-2 p-3 bg-amber-50/50 dark:bg-amber-950/10 border border-amber-200/40 dark:border-amber-900/30 rounded-xl text-xs">
                  <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    Available in stock: <strong>{getTotalStock(form.productId)} units</strong>
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="movement-notes" className="text-xs font-semibold text-muted-foreground">Notes (optional)</label>
                <textarea id="movement-notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} placeholder="e.g. Quarterly damage audit" className="w-full px-3 py-2.5 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none" />
              </div>

              {error && (
                <div className="flex items-center gap-2 p-3 bg-red-50 dark:bg-red-950/20 border border-red-200/40 dark:border-red-900/30 rounded-xl text-xs text-red-600 dark:text-red-400 font-semibold">
                  <AlertTriangle size={13} />
                  {error}
                </div>
              )}
            </div>
      </Modal>
      <ConfirmDialog
        open={ignoreTarget !== null}
        onClose={() => setIgnoreTarget(null)}
        onConfirm={async () => {
          if (ignoreTarget) await ignoreLow(ignoreTarget);
          setIgnoreTarget(null);
        }}
        title={`Ignore low stock for ${ignoreTarget ? lowStockName(ignoreTarget) : "this item"}?`}
        description={
          ignoreTarget
            ? `It has ${ignoreTarget.quantity <= 0 ? "none" : ignoreTarget.quantity} left (minimum ${ignoreTarget.min}). The alert will stay hidden until this ${ignoreTarget.variant ? "size/colour" : "product"} is restocked, then come back if it runs low again. You can restore it from the dashboard.`
            : ""
        }
        confirmLabel="Ignore alert"
        cancelLabel="Keep alert"
      />
      </div>
</>
  );
}

