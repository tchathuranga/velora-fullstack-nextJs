"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { getErrorMessage, useBalanceActionMutation, useGetNegativeBalancesQuery } from "@/Redux/api";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatCurrency, formatDate } from "@/lib/utils";

/**
 * Sellers whose available funds are negative (COD fees and refunds above their bank-transfer earnings). They have 7 days to
 * pay; after that an admin can limit their selling. "Received Negative Balance" clears it once the payment has arrived, and
 * only then can limited selling be reactivated.
 */
export default function NegativeBalancesPage() {
  const { data, isLoading } = useGetNegativeBalancesQuery();
  const [act, { isLoading: busy }] = useBalanceActionMutation();
  const [error, setError] = useState("");
  // Clearing a balance can't be undone, so the admin confirms that the money arrived.
  const [settlingId, setSettlingId] = useState<string | null>(null);

  const run = (storeId: string, action: "settled" | "limit" | "reactivate") =>
    act({ storeId, action })
      .unwrap()
      .then(() => setError(""))
      .catch((err) => setError(getErrorMessage(err)));

  if (isLoading || !data) return <PageLoader />;
  const settling = data.outstanding.find((r) => r.storeId === settlingId && r.amount < 0);

  return (
    <div className="container-page space-y-6 py-8">
      <div>
        <Link href="/admin/sellers/payments" className="link-blue text-sm">
          ← Seller payments
        </Link>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Negative Available Funds List</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Sellers must settle a negative balance within 7 days. Check the receipt they send in the message center before confirming.
        </p>
      </div>
      {error && <p className="rounded-lg bg-[var(--color-danger-light)] p-3 text-sm text-[var(--color-danger)]">{error}</p>}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-[var(--color-muted)]">
            <tr>
              <th className="px-3 py-2">Store</th>
              <th className="px-3 py-2">Seller</th>
              <th className="px-3 py-2 text-right">Negative amount</th>
              <th className="px-3 py-2">Settlement deadline</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {data.outstanding.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-[var(--color-muted)]">
                  No seller has a negative balance.
                </td>
              </tr>
            )}
            {data.outstanding.map((r) => (
              <tr key={r.storeId}>
                <td className="px-3 py-2 font-medium">
                  <Link href={`/store/${r.storeSlug}`} className="hover:text-[var(--color-primary)]">
                    {r.storeName}
                  </Link>
                  {r.sellingLimited && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-[var(--color-danger)]">Selling limited</span>}
                </td>
                <td className="px-3 py-2">
                  {r.sellerName}
                  <span className="block text-xs text-[var(--color-muted)]">
                    {r.telephone} · {r.email}
                  </span>
                </td>
                <td className="px-3 py-2 text-right font-semibold text-[var(--color-danger)]">{formatCurrency(r.amount)}</td>
                <td className={clsx("px-3 py-2", r.overdue && "font-semibold text-[var(--color-danger)]")}>
                  {r.settleBy ? formatDate(r.settleBy) : "-"}
                  {r.overdue && " (overdue)"}
                </td>
                <td className="px-3 py-2">{r.status === "outstanding" ? "Outstanding" : "Settled"}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-2">
                    {r.amount < 0 && (
                      <Button size="sm" disabled={busy} onClick={() => setSettlingId(r.storeId)}>
                        Received Negative Balance
                      </Button>
                    )}
                    {r.sellingLimited ? (
                      <Button size="sm" variant="outline" disabled={busy || r.amount < 0} title={r.amount < 0 ? "Available once the negative balance is settled" : undefined} onClick={() => run(r.storeId, "reactivate")}>
                        Reactivate Selling
                      </Button>
                    ) : (
                      <Button size="sm" variant="danger" disabled={busy || !r.overdue} title={r.overdue ? undefined : "Available after the 7-day deadline"} onClick={() => run(r.storeId, "limit")}>
                        Limit Selling
                      </Button>
                    )}
                    <Link href={`/admin/messages?store=${r.storeId}`} className="link-blue self-center text-xs font-medium">
                      Message seller
                    </Link>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="card p-6">
        <h2 className="section-title mb-3">Settled (last 3 months)</h2>
        {data.settled.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">Nothing settled recently.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-border)] text-sm">
            {data.settled.map((s, i) => (
              <li key={`${s.storeId}-${i}`} className="flex justify-between py-2">
                <span>{s.storeName}</span>
                <span>
                  {formatCurrency(s.amount)} · {formatDate(s.settledAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {settling && (
        <Modal open onClose={() => setSettlingId(null)} title="Received Negative Balance">
          <p className="text-sm text-slate-700">
            {settling.storeName} · {settling.sellerName} · <strong>{formatCurrency(-settling.amount)}</strong>
          </p>
          <p className="mt-2 text-sm text-slate-700">
            Only confirm this after checking that the payment has reached won.lk&apos;s bank account. The seller&apos;s balance becomes {formatCurrency(0)} and is
            marked as settled. This can&apos;t be undone.
          </p>
          <div className="mt-5 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setSettlingId(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setSettlingId(null);
                run(settling.storeId, "settled");
              }}
            >
              Payment received
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
