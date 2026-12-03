"use client";

import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { revealProductCost } from "@/app/actions";
import { OwnerPasswordDialog } from "@/components/shared/OwnerPasswordDialog";
import { useOwnerUnlocked } from "@/lib/ownerLock";
import { formatNPR } from "@/lib/utils";

type CostDetails = { costPrice: number; margin: number };

export function CostMarginReveal({ productId }: { productId: string }) {
  const ownerUnlocked = useOwnerUnlocked();
  const [details, setDetails] = useState<CostDetails | null>(null);
  const [asking, setAsking] = useState(false);

  if (!ownerUnlocked) return null;

  return (
    <>
      <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
        {details ? (
          <>
            <span>
              cost {formatNPR(details.costPrice)} ·{" "}
              {details.costPrice > 0
                ? <span className="font-semibold text-emerald-700 dark:text-emerald-400">{details.margin}% margin</span>
                : <span className="font-medium text-amber-700 dark:text-amber-400">no cost price yet</span>}
            </span>
            <button
              type="button"
              onClick={() => setDetails(null)}
              aria-label="Hide cost price and margin"
              title="Hide cost price and margin"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Eye size={14} />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setAsking(true)}
            aria-label="Reveal cost price and margin"
            title="Reveal cost price and margin"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <EyeOff size={14} />
          </button>
        )}
      </span>

      <OwnerPasswordDialog
        open={asking}
        onClose={() => setAsking(false)}
        onVerified={setDetails}
        verify={password => revealProductCost(productId, password)}
        title="Reveal cost and margin"
      />
    </>
  );
}
