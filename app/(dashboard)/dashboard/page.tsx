// app/(dashboard)/dashboard/page.tsx
"use client";

// The day-to-day overview, in calm black and white (the v2 sample built for real):
// today's shop and online sales, this month, the cash in the counter, COD to
// collect, sales over a period with the items sold, what needs doing and what
// is running low. This page loads the data and does the saving; the look is in
// components/dashboard/DashboardView.tsx. Deeper breakdowns live on Analytics.

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useResources } from "@/lib/useResources";
import { resources } from "@/lib/resources";
import { lowStockLines, lowStockName, type LowStockLine } from "@/lib/lowStock";
import { deleteCashEntry, setLowStockIgnored } from "@/app/actions";
import { mutate } from "@/lib/mutate";
import { formatNPR } from "@/lib/utils";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { InstallAppCard } from "@/components/shared/InstallAppCard";
import { CashDialog, type DialogMode } from "@/components/dashboard/CashCounter";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { counterBalance } from "@/lib/cash";
import type { CashEntry } from "@/lib/types";

export default function Dashboard() {
  const { products, sales, stocks, cash, loading, refetch } = useResources({
    products: resources.products,
    sales: resources.sales,
    stocks: resources.stocks,
    cash: resources.cash,
  });
  const [cashDialog, setCashDialog] = useState<DialogMode | null>(null);
  const [removing, setRemoving] = useState<CashEntry | null>(null);

  // The clock on the page, and which hours of today are still to come.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const stock = useMemo(() => {
    const qtyByProduct = new Map<string, number>();
    for (const s of stocks) qtyByProduct.set(s.productId, (qtyByProduct.get(s.productId) ?? 0) + s.quantity);
    const outOfStock = products
      .filter(p => p.status === "active" && (qtyByProduct.get(p.id) ?? 0) <= 0)
      .map(p => p.name);
    // Per size and colour, so one sold-out size shows even when the total looks fine.
    const lines = lowStockLines(products, qtyByProduct);
    return { outOfStock, low: lines.filter(l => !l.ignored), ignoredLow: lines.filter(l => l.ignored) };
  }, [products, stocks]);

  const expected = useMemo(() => counterBalance(cash, sales)?.balance ?? null, [cash, sales]);

  async function setIgnored(line: LowStockLine, ignore: boolean, undo = true) {
    const result = await mutate(() => setLowStockIgnored({ productId: line.productId, variantId: line.variantId, ignore }));
    if (!result.ok) return;
    await refetch();
    if (!undo) return;
    toast(ignore ? `${lowStockName(line)}: hidden until it's restocked.` : `${lowStockName(line)}: the alert is back on.`, {
      action: { label: "Undo", onClick: () => void setIgnored(line, !ignore, false) },
    });
  }

  async function removeCash(entry: CashEntry) {
    const result = await mutate(() => deleteCashEntry(entry.id), {
      success: `${entry.kind === "count" ? "Count" : "Cash out"} of ${formatNPR(entry.amount)} removed.`,
    });
    if (result.ok) await refetch();
  }

  return (
    <div className="animate-fade-in">
      <DashboardView
        top={<InstallAppCard />}
        sales={sales}
        cash={cash}
        low={stock.low}
        ignoredLow={stock.ignoredLow}
        outOfStock={stock.outOfStock}
        loading={loading}
        now={now}
        onCount={() => setCashDialog("count")}
        onCashOut={() => setCashDialog("out")}
        onRemoveCash={setRemoving}
        onIgnoreLow={line => void setIgnored(line, true)}
        onRestoreLow={line => void setIgnored(line, false)}
      />

      <CashDialog mode={cashDialog} expected={expected} onClose={() => setCashDialog(null)} onSaved={() => void refetch()} />
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing) await removeCash(removing);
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
    </div>
  );
}
