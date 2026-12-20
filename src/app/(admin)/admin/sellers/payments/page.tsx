"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Search, Wallet } from "lucide-react";
import { skipToken } from "@reduxjs/toolkit/query";
import {
  getErrorMessage,
  useCancelNotReceivedMutation,
  useConfirmTransactionMutation,
  useGetPaymentsQuery,
  useGetStorePaymentsQuery,
  usePayOutStoreMutation,
} from "@/Redux/api";
import { PaymentTables } from "@/components/payments/PaymentTables";
import { AdjustmentsList, PayoutHistory } from "@/components/payments/PayoutHistory";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { SellerTransaction } from "@/types";

/**
 * Seller payments. Bank-transfer payments are received by won.lk ("Mark as received"); cash-on-delivery payments go to the
 * seller, who owes won.lk the fee. Available fund = net sale from bank transfer − transaction fee from COD (it can be
 * negative). "Paid" pays it out; the seller then confirms receipt and the period moves to the payment history.
 */
export default function AdminSellerPaymentsPage() {
  const { data: stores = [], isLoading } = useGetPaymentsQuery();
  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [storeQuery, setStoreQuery] = useState("");
  const [error, setError] = useState("");
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [confirmTransaction] = useConfirmTransactionMutation();
  const [cancelNotReceived] = useCancelNotReceivedMutation();
  // Undoing "Paid" and cancelling as "Not received" affect the buyer and the seller, so they are asked about first.
  const [asking, setAsking] = useState<{ action: "undo" | "not_received"; t: SellerTransaction } | null>(null);
  const [payOutStore, { isLoading: payingOut }] = usePayOutStoreMutation();

  const filtered = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    return q ? stores.filter((s) => s.storeName.toLowerCase().includes(q)) : stores;
  }, [stores, storeQuery]);
  const storeId = filtered.some((s) => s.storeId === selectedStoreId) ? selectedStoreId : (filtered[0]?.storeId ?? "");
  const { data: overview, isFetching } = useGetStorePaymentsQuery(storeId || skipToken);

  const save = async (t: SellerTransaction, change: () => Promise<unknown>) => {
    setAsking(null);
    setError("");
    setBusyIds((ids) => [...ids, t.id]);
    try {
      await change();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyIds((ids) => ids.filter((id) => id !== t.id));
    }
  };

  const setConfirmed = (t: SellerTransaction, confirmed: boolean) =>
    save(t, () => confirmTransaction({ id: t.id, storeId: t.storeId, confirmed }).unwrap());

  if (isLoading) return <PageLoader />;
  const balance = overview?.balance;

  return (
    <div className="container-page space-y-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Seller payments</h1>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            Mark bank-transfer payments as received, then pay out each seller&apos;s available funds every other Monday.
          </p>
        </div>
        <Link href="/admin/sellers/negative-balances" className="link-blue text-sm font-medium">
          Negative Available Funds List →
        </Link>
      </div>

      {error && <p className="rounded-lg bg-[var(--color-danger-light)] p-3 text-sm text-[var(--color-danger)]">{error}</p>}

      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <div className="relative">
          <Input
            label="Search stores"
            type="search"
            placeholder="Search by store name"
            value={storeQuery}
            onChange={(e) => setStoreQuery(e.target.value)}
            className="pl-9"
          />
          <Search size={16} className="pointer-events-none absolute bottom-3 left-3 text-[var(--color-muted)]" />
        </div>
        <Select label="Store" value={storeId} onChange={(e) => setSelectedStoreId(e.target.value)}>
          {filtered.length === 0 && <option value="">No stores found</option>}
          {filtered.map((s) => (
            <option key={s.storeId} value={s.storeId}>
              {s.storeName} · {formatCurrency(s.balance.available)}
              {s.awaitingReceipt ? " · awaiting receipt" : ""}
            </option>
          ))}
        </Select>
      </div>

      {!overview ? (
        isFetching ? <PageLoader /> : <p className="card p-6 text-sm text-[var(--color-muted)]">Choose a store.</p>
      ) : (
        <>
          <div className="card flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-primary-light)] text-[var(--color-primary)]">
                <Wallet size={20} />
              </span>
              <div>
                <p className="text-sm text-[var(--color-muted)]">Available Funds · {overview.storeName}</p>
                <p className={clsx("text-2xl font-bold", balance!.available < 0 ? "text-[var(--color-danger)]" : "text-slate-900")}>
                  {formatCurrency(balance!.available)}
                </p>
                <p className="text-xs text-[var(--color-muted)]">
                  Net sale from bank transfer {formatCurrency(balance!.bankNet)} − transaction fee from COD {formatCurrency(balance!.codFees)}
                  {balance!.adjustments !== 0 && <> + adjustments {formatCurrency(balance!.adjustments)}</>} · On hold{" "}
                  {formatCurrency(balance!.onHold)} · Next payout date: {formatDate(overview.nextPayoutDate)}
                </p>
                {overview.pendingReceipts.map((p) => (
                  <p key={p.id} className="mt-1 text-xs font-medium text-amber-600">
                    Paid {formatCurrency(p.amount)} on {formatDate(p.paidAt)} - waiting for the seller to confirm receipt.
                  </p>
                ))}
              </div>
            </div>
            <Button
              variant="danger"
              disabled={balance!.available <= 0 || payingOut}
              onClick={() =>
                payOutStore(overview.storeId)
                  .unwrap()
                  .then(() => setError(""))
                  .catch((err) => setError(getErrorMessage(err)))
              }
            >
              Paid
            </Button>
          </div>

          <section className="card space-y-6 p-6">
            <PaymentTables
              transactions={overview.transactions}
              view="admin"
              onConfirm={(t) => (t.confirmed ? setAsking({ action: "undo", t }) : setConfirmed(t, true))}
              onNotReceived={(t) => setAsking({ action: "not_received", t })}
              busyIds={busyIds}
            />
            <AdjustmentsList adjustments={overview.adjustments} />
          </section>

          {overview.pendingReceipts.length > 0 && (
            <section className="card space-y-3 p-6">
              <h2 className="section-title">Waiting for the seller to confirm</h2>
              <PayoutHistory history={overview.pendingReceipts} view="admin" />
            </section>
          )}

          <section className="card space-y-3 p-6">
            <h2 className="section-title">Payment history</h2>
            <PayoutHistory history={overview.history} view="admin" />
          </section>
        </>
      )}

      {asking && (
        <Modal open onClose={() => setAsking(null)} title={asking.action === "undo" ? "Undo this payment?" : "Cancel this order?"}>
          <p className="text-sm text-slate-700">
            {asking.t.orderId} · {asking.t.productTitle} · {formatCurrency(asking.t.amount)}
          </p>
          <p className="mt-2 text-sm text-slate-700">
            {asking.action === "undo"
              ? "The payment will no longer count as received, and the seller won't be able to see the delivery address or ship until you mark it as received again."
              : "Only do this if the buyer's money never arrived. The item is cancelled, its stock is put back, and the buyer and seller are told. This can't be undone."}
          </p>
          <div className="mt-5 flex justify-end gap-3">
            <Button variant="outline" onClick={() => setAsking(null)}>
              {asking.action === "undo" ? "Keep as Paid" : "Keep order"}
            </Button>
            <Button
              variant="danger"
              onClick={() =>
                asking.action === "undo" ? setConfirmed(asking.t, false) : save(asking.t, () => cancelNotReceived(asking.t.id).unwrap())
              }
            >
              {asking.action === "undo" ? "Undo payment" : "Cancel order"}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
