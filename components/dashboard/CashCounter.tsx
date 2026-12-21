"use client";

// Dashboard → Cash in counter: what the shop's cash counter should hold now.
// It starts from the latest count, adds the cash of walk-in sales made since,
// and takes off cash taken out by hand (lib/cash.ts).

import React, { useMemo, useState } from "react";
import { ArrowDownRight, Banknote, Calculator, Trash2 } from "lucide-react";
import { cn, formatNPR } from "@/lib/utils";
import { Pulse } from "@/components/shared/Pulse";
import { Button } from "@/components/shared/Button";
import { Modal } from "@/components/shared/Modal";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { useResources } from "@/lib/useResources";
import { resources } from "@/lib/resources";
import { counterBalance } from "@/lib/cash";
import { deleteCashEntry, recordCashCount, recordCashOut } from "@/app/actions";
import { mutate } from "@/lib/mutate";
import type { CashEntry } from "@/lib/types";

const card = "bg-card border border-border/80 rounded-2xl shadow-sm";
const field = "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20";
const when = (date: Date | string) =>
  new Date(date).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export type DialogMode = "out" | "count";

export function CashCounter({ className }: { className?: string }) {
  const { cash, sales, loading, refetch } = useResources({ cash: resources.cash, sales: resources.sales });
  const [dialog, setDialog] = useState<DialogMode | null>(null);
  const [removing, setRemoving] = useState<CashEntry | null>(null);
  const [showAll, setShowAll] = useState(false);
  const balance = useMemo(() => counterBalance(cash, sales), [cash, sales]);
  const history = showAll ? cash : cash.slice(0, 4);

  async function remove(entry: CashEntry) {
    const result = await mutate(() => deleteCashEntry(entry.id), {
      success: `${entry.kind === "count" ? "Count" : "Cash out"} of ${formatNPR(entry.amount)} removed.`,
    });
    if (result.ok) await refetch();
  }

  return (
    <section className={cn(card, "flex flex-col p-5 sm:p-6", className)} aria-labelledby="cash-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="cash-title" className="text-base font-bold text-foreground">Cash in counter</h2>
          <p className="text-[11px] text-muted-foreground">Walk-in cash sales in, cash taken out</p>
        </div>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
          <Banknote size={15} />
        </span>
      </div>

      {loading ? (
        <div className="mt-3 space-y-3">
          <Pulse className="h-8 w-32" />
          <Pulse className="h-16 w-full" />
        </div>
      ) : balance === null ? (
        <div className="mt-3 flex flex-1 flex-col justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            Count the notes and coins in the counter once to start. After that, cash from walk-in sales is added and
            anything you take out is taken off.
          </p>
          <Button onClick={() => setDialog("count")} className="w-full">
            <Calculator size={14} /> Enter the cash in the counter
          </Button>
        </div>
      ) : (
        <>
          <p className={cn("mt-2 text-2xl font-black tracking-tight sm:text-3xl", balance.balance < 0 ? "text-red-600 dark:text-red-400" : "text-foreground")}>
            {formatNPR(balance.balance)}
          </p>
          {balance.balance < 0 && (
            <p className="text-[11px] font-medium text-red-600 dark:text-red-400">Less than nothing: count the counter again.</p>
          )}
          <dl className="mt-3 space-y-1.5 rounded-xl bg-muted/40 px-3 py-2.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Counted {when(balance.countedAt)}</dt>
              <dd className="font-semibold text-foreground">{formatNPR(balance.counted)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">
                + Cash sales since · {balance.cashSaleCount} sale{balance.cashSaleCount === 1 ? "" : "s"}
              </dt>
              <dd className="font-semibold text-emerald-700 dark:text-emerald-400">{formatNPR(balance.cashSales)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">− Taken out</dt>
              <dd className="font-semibold text-red-600 dark:text-red-400">{formatNPR(balance.takenOut)}</dd>
            </div>
          </dl>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button onClick={() => setDialog("out")}>
              <ArrowDownRight size={14} /> Cash out
            </Button>
            <Button variant="secondary" onClick={() => setDialog("count")}>
              <Calculator size={14} /> Count
            </Button>
          </div>
        </>
      )}

      {!loading && cash.length > 0 && (
        <div className="mt-4 border-t border-border/60 pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Recent</h3>
          <ul className="mt-2 space-y-1">
            {history.map(entry => (
              <li key={entry.id} className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-foreground">
                    {entry.kind === "count" ? "Counted" : "Cash out"}
                    {entry.note && <span className="font-normal text-muted-foreground"> · {entry.note}</span>}
                  </span>
                  <span className="block text-[10px] text-muted-foreground">{when(entry.createdAt)}</span>
                </span>
                <span className={cn("shrink-0 font-bold", entry.kind === "out" ? "text-red-600 dark:text-red-400" : "text-foreground")}>
                  {entry.kind === "out" ? "−" : ""}{formatNPR(entry.amount)}
                </span>
                <button
                  type="button"
                  onClick={() => setRemoving(entry)}
                  title="Remove (saved by mistake)"
                  aria-label={`Remove ${entry.kind === "count" ? "count" : "cash out"} of ${formatNPR(entry.amount)}`}
                  className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
          {cash.length > 4 && (
            <button
              type="button"
              onClick={() => setShowAll(v => !v)}
              aria-expanded={showAll}
              className="mt-1 w-full cursor-pointer text-center text-[11px] font-semibold text-muted-foreground hover:text-foreground"
            >
              {showAll ? "Show less" : `Show all ${cash.length}`}
            </button>
          )}
        </div>
      )}

      <CashDialog
        mode={dialog}
        expected={balance?.balance ?? null}
        onClose={() => setDialog(null)}
        onSaved={() => void refetch()}
      />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing) await remove(removing);
          setRemoving(null);
        }}
        title={removing ? `Remove this ${removing.kind === "count" ? "count" : "cash out"} of ${formatNPR(removing.amount)}?` : "Remove this entry?"}
        description={
          removing?.kind === "count"
            ? "Only if it was saved by mistake. The counter then goes back to the count before it."
            : "Only if it was saved by mistake. The amount goes back into the counter."
        }
        confirmLabel="Remove"
        cancelLabel="Keep it"
      />
    </section>
  );
}

export function CashDialog({
  mode, expected, onClose, onSaved,
}: {
  mode: DialogMode | null;
  /** What the counter should hold now; null before the first count. */
  expected: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const value = amount.trim() === "" ? NaN : Number(amount);
  const valid = Number.isFinite(value) && (mode === "count" ? value >= 0 : value > 0);
  const difference = mode === "count" && expected !== null && valid ? Math.round((value - expected) * 100) / 100 : null;

  function close() {
    if (busy) return;
    setAmount("");
    setNote("");
    onClose();
  }

  async function submit() {
    if (!valid || busy || !mode) return;
    setBusy(true);
    try {
      const input = { amount: value, note: note.trim() || undefined };
      const result = await mutate(() => (mode === "out" ? recordCashOut(input) : recordCashCount(input)), {
        success: mode === "out" ? `${formatNPR(value)} taken out of the counter.` : `Counter set to ${formatNPR(value)}.`,
      });
      if (!result.ok) return;
      setAmount("");
      setNote("");
      onSaved();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={mode !== null}
      onClose={close}
      title={mode === "count" ? "Count the cash" : "Take cash out"}
      description={
        mode === "count"
          ? "Count the notes and coins in the counter and enter the total. Cash sales are added from here on."
          : "Cash taken out of the counter, for rent, a bank deposit or anything else."
      }
      icon={mode === "count" ? Calculator : ArrowDownRight}
      size="sm"
      busy={busy}
      dirty={amount.trim() !== "" || note.trim() !== ""}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy} className="flex-1">Cancel</Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!valid} className="flex-1">
            {mode === "count" ? "Save count" : "Take out"}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3 p-5 sm:p-6"
        onSubmit={event => {
          event.preventDefault();
          void submit();
        }}
      >
        {expected !== null && (
          <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            The counter should hold <span className="font-bold text-foreground">{formatNPR(expected)}</span> now.
          </p>
        )}
        <div className="space-y-1.5">
          <label htmlFor="cash-amount" className="text-xs font-semibold text-muted-foreground">
            {mode === "count" ? "Cash counted (Rs.)" : "Amount taken out (Rs.)"}
          </label>
          <input
            id="cash-amount"
            data-autofocus
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={amount}
            onChange={event => setAmount(event.target.value)}
            className={field}
          />
          {difference !== null && difference !== 0 && (
            <p className={cn("text-xs font-medium", difference < 0 ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400")}>
              {formatNPR(Math.abs(difference))} {difference < 0 ? "less" : "more"} than it should hold.
            </p>
          )}
          {difference === 0 && <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Exactly what it should hold.</p>}
          {mode === "out" && expected !== null && valid && value > expected && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-400">That&apos;s more than the counter should hold.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="cash-note" className="text-xs font-semibold text-muted-foreground">
            {mode === "count" ? "Note (optional)" : "What for? (optional)"}
          </label>
          <input
            id="cash-note"
            type="text"
            maxLength={200}
            placeholder={mode === "count" ? "e.g. Morning count" : "e.g. Rent, bank deposit"}
            value={note}
            onChange={event => setNote(event.target.value)}
            className={field}
          />
        </div>
      </form>
    </Modal>
  );
}
