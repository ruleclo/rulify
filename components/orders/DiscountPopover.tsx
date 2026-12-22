"use client";

// The till's discount pop-up: one Rs | % switch, one number, and Apply. Used for
// the whole order (from the tag button above the Total) and for one cart line
// (from the tag on the line). It shows what the price becomes before it's applied.

import React, { useEffect, useRef, useState } from "react";
import { Popover } from "@/components/shared/Popover";
import { cn } from "@/lib/utils";

export type DiscountValue = { kind: "rs" | "pct"; value: string };

interface DiscountPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  align?: "start" | "end";
  /** "Discount on the order" or "Discount on Phantom Shorts". */
  title: string;
  /** What's there already, to edit; null for a new discount. */
  initial: DiscountValue | null;
  /** The most it can take off in rupees: the items' total, or one piece's price. */
  maxRs: number;
  /** Shown before anything is typed, e.g. "Off the items (Rs. 2,900.00), not the delivery." */
  hint: string;
  /** What the price becomes with this discount, e.g. "Total Rs. 2,900.00 → Rs. 2,610.00". */
  preview: (d: DiscountValue) => string;
  onApply: (d: DiscountValue) => void;
  /** Given when there's a discount to take away. */
  onRemove?: () => void;
}

export function DiscountPopover({ open, onClose, anchorRef, align = "start", title, initial, maxRs, hint, preview, onApply, onRemove }: DiscountPopoverProps) {
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchorRef={anchorRef}
      align={align}
      className="w-[calc(100vw-1rem)] max-w-[19rem] rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-xl"
    >
      <DiscountForm title={title} initial={initial} maxRs={maxRs} hint={hint} preview={preview} onApply={onApply} onRemove={onRemove} onClose={onClose} />
    </Popover>
  );
}

function DiscountForm({ title, initial, maxRs, hint, preview, onApply, onRemove, onClose }: Omit<DiscountPopoverProps, "open" | "anchorRef" | "align">) {
  // Opens in rupees unless it's editing a %; the switch is one tap away.
  const [kind, setKind] = useState<"rs" | "pct">(initial?.kind ?? "rs");
  const [value, setValue] = useState(initial?.value ?? "");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const n = parseFloat(value);
  const typed = Number.isFinite(n) && n > 0;
  const problem = !typed ? null
    : kind === "pct" && n > 100 ? "A discount can't be more than 100%."
    : kind === "rs" && n > maxRs ? `It can't be more than Rs. ${maxRs.toLocaleString("en-IN")}.`
    : null;
  const ok = typed && !problem;

  function apply() {
    if (!ok) return;
    onApply({ kind, value: String(n) });
    onClose();
  }

  return (
    <form onSubmit={e => { e.preventDefault(); apply(); }} className="space-y-3">
      <p className="text-sm font-bold text-foreground">{title}</p>
      <div className="flex items-center gap-2">
        <div role="group" aria-label="Rupees or percent" className="flex shrink-0 rounded-lg border border-border bg-muted/50 p-0.5">
          {(["rs", "pct"] as const).map(k => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                if (kind !== k) { setKind(k); setValue(""); }
                input.current?.focus();
              }}
              className={cn("h-8 min-w-10 rounded-md px-2.5 text-xs font-bold transition-colors", kind === k ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
            >
              {k === "rs" ? "Rs" : "%"}
            </button>
          ))}
        </div>
        <span className="relative min-w-0 flex-1">
          <input
            ref={input}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={kind === "pct" ? "Percent off" : "Rupees off"}
            placeholder="0"
            value={value}
            onChange={e => setValue(e.target.value.replace(/[^0-9.]/g, ""))}
            className="h-10 w-full rounded-lg border border-border bg-background pl-3 pr-9 text-right text-base font-bold tabular-nums focus:border-foreground focus:outline-none focus:ring-2 focus:ring-primary/15"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">{kind === "pct" ? "%" : "Rs"}</span>
        </span>
      </div>
      <p className={cn("min-h-[1.1rem] text-xs", problem ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
        {problem ?? (ok ? preview({ kind, value: String(n) }) : hint)}
      </p>
      <div className="flex items-center gap-2">
        {onRemove && (
          <button type="button" onClick={() => { onRemove(); onClose(); }} className="px-1 text-xs font-semibold text-red-600 hover:underline dark:text-red-400">
            Remove
          </button>
        )}
        <button type="button" onClick={onClose} className="ml-auto h-9 rounded-lg border border-border px-3.5 text-xs font-semibold hover:bg-muted">
          Cancel
        </button>
        <button type="submit" disabled={!ok} className="h-9 rounded-lg bg-foreground px-4 text-xs font-bold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
          Apply
        </button>
      </div>
    </form>
  );
}
