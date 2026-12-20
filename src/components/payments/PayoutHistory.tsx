"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { SellerAdjustment, SellerPayout } from "@/types";
import { PaymentTables } from "./PaymentTables";

export function AdjustmentsList({ adjustments }: { adjustments: SellerAdjustment[] }) {
  if (adjustments.length === 0) return null;
  return (
    <section>
      <h3 className="section-title mb-2">Adjustments</h3>
      <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] text-sm">
        {adjustments.map((a) => (
          <li key={a.id} className="flex justify-between gap-3 px-3 py-2">
            <span>
              {a.note} <span className="text-xs text-[var(--color-muted)]">· {formatDate(a.createdAt)}</span>
            </span>
            <span className={a.amount < 0 ? "font-semibold text-[var(--color-danger)]" : "font-semibold text-[var(--color-success)]"}>
              {formatCurrency(a.amount)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Closed payout periods (kept for 3 months), each expandable to the payments it covered. */
export function PayoutHistory({ history, view }: { history: SellerPayout[]; view: "admin" | "seller" }) {
  const [open, setOpen] = useState<string | null>(null);
  if (history.length === 0) return <p className="text-sm text-[var(--color-muted)]">No payouts in the last 3 months.</p>;
  return (
    <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)]">
      {history.map((p) => (
        <li key={p.id}>
          <button type="button" onClick={() => setOpen(open === p.id ? null : p.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50">
            {open === p.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span className="flex-1">
              <span className="font-semibold text-slate-900">{p.kind === "settlement" ? "Negative balance settled" : "Payout"}</span>
              <span className="ml-2 text-[var(--color-muted)]">{formatDate(p.paidAt)}</span>
            </span>
            <span className="font-semibold">{formatCurrency(Math.abs(p.amount))}</span>
            <span className={p.receivedAt ? "text-xs font-semibold text-[var(--color-success)]" : "text-xs font-semibold text-amber-600"}>
              {p.kind === "settlement" ? "Settled" : p.receivedAt ? "Received" : "Paid - awaiting confirmation"}
            </span>
          </button>
          {p.kind === "payout" && p.receivedAt && view === "admin" && (
            <p className="px-4 pb-3 pl-11 text-sm text-[var(--color-success)]">
              The seller has received the payment and confirmed its receipt. ({formatDate(p.receivedAt)})
            </p>
          )}
          {open === p.id && (
            <div className="space-y-6 border-t border-[var(--color-border)] p-4">
              <PaymentTables transactions={p.transactions} view={view} />
              <AdjustmentsList adjustments={p.adjustments} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
