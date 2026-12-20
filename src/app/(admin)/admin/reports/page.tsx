"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useGetPurchaseReportsQuery } from "@/Redux/api";
import { PurchaseReportCard } from "@/components/admin/PurchaseReportCard";
import { PageLoader } from "@/components/ui/PageLoader";

/** Purchases cash-on-delivery buyers reported as not delivered, grouped by seller (most reported first). */
export default function ReportedPurchasesPage() {
  const { data: groups = [], isLoading } = useGetPurchaseReportsQuery();
  const [open, setOpen] = useState<string | null>(null);
  if (isLoading) return <PageLoader />;

  return (
    <div className="container-page space-y-6 py-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Reported Purchases</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">Cash-on-delivery purchases that did not arrive by the estimated delivery date.</p>
      </div>
      {groups.length === 0 ? (
        <p className="card p-6 text-sm text-[var(--color-muted)]">No purchases have been reported.</p>
      ) : (
        <ul className="card divide-y divide-[var(--color-border)]">
          {groups.map((g) => (
            <li key={g.storeId}>
              <button
                type="button"
                onClick={() => setOpen(open === g.storeId ? null : g.storeId)}
                className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-slate-50"
              >
                {open === g.storeId ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span className="flex-1 font-semibold text-slate-900">{g.storeName}</span>
                {g.toReview > 0 && <span className="text-xs font-semibold text-[var(--color-danger)]">{g.toReview} to review</span>}
                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-[var(--color-danger)]">
                  {g.count} {g.count === 1 ? "report" : "reports"}
                </span>
              </button>
              {open === g.storeId && (
                <div className="space-y-3 border-t border-[var(--color-border)] px-5 py-4">
                  {g.reports.map((r) => (
                    <PurchaseReportCard key={r.id} r={r} />
                  ))}
                  <div className="flex flex-wrap gap-4">
                    <Link href={`/admin/messages?store=${g.storeId}`} className="link-blue text-sm font-medium">
                      Message the seller
                    </Link>
                    <Link href="/admin/sellers" className="link-blue text-sm font-medium">
                      Manage sellers
                    </Link>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
