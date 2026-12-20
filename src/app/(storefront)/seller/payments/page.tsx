"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import { PaymentTables } from "@/components/payments/PaymentTables";
import { AdjustmentsList, PayoutHistory } from "@/components/payments/PayoutHistory";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getErrorMessage, useConfirmPayoutReceivedMutation, useGetSellerPaymentsQuery } from "@/Redux/api";

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">
      <p className="text-xs uppercase tracking-wide text-[var(--color-muted)]">{label}</p>
      <p className={clsx("mt-1 text-xl font-bold text-slate-900", tone)}>{value}</p>
    </div>
  );
}

export default function SellerPaymentsPage() {
  const { role, hydrated } = useAuth();
  const { data, isLoading } = useGetSellerPaymentsQuery(role === "seller" ? undefined : skipToken);
  const [confirm, { isLoading: confirming }] = useConfirmPayoutReceivedMutation();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const historyRef = useRef<HTMLElement>(null);

  if (!hydrated || isLoading) return <PageLoader />;
  if (role !== "seller" || !data) return <div className="container-page py-16 text-center text-slate-600">Only approved sellers have a Payment Overview.</div>;

  const { balance } = data;
  const negative = balance.available < 0;

  return (
    <div className="container-page space-y-6 py-8">
      <div>
        <h1 className="text-3xl font-bold text-slate-900">Payment Overview</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Bank-transfer sales are paid out to you on the payout date. Cash-on-delivery sales are paid to you by the buyer, and the Won fee
          on them is deducted from your available funds.
        </p>
      </div>

      {data.sellingLimited && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-[var(--color-danger)]">
          Your selling is limited: your listings are hidden until your negative balance is settled.
        </p>
      )}

      <section className="card grid gap-4 p-6 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Available fund" value={formatCurrency(balance.available)} tone={negative ? "text-[var(--color-danger)]" : undefined} />
        <Stat label="Next payout date" value={formatDate(data.nextPayoutDate)} />
        <Stat label="On-hold amount" value={formatCurrency(balance.onHold)} tone={balance.onHold > 0 ? "text-[var(--color-danger)]" : undefined} />
        <Stat label="Awaiting buyer payment" value={formatCurrency(balance.awaitingPayment)} />
        <div className="sm:col-span-2 lg:col-span-4">
          <Button variant="outline" onClick={() => historyRef.current?.scrollIntoView({ behavior: "smooth" })}>
            Payment history
          </Button>
        </div>
      </section>

      {data.pendingReceipts.map((payout) => (
        <section key={payout.id} className="card flex flex-wrap items-center justify-between gap-4 border-2 border-[var(--color-primary)] p-6">
          <div>
            <h2 className="section-title">Mark as received</h2>
            <p className="mt-1 text-sm text-slate-700">
              Won.lk paid {formatCurrency(payout.amount)} to your bank account on {formatDate(payout.paidAt)}. Once it
              reaches you, please confirm it.
            </p>
          </div>
          <Button
            disabled={confirming}
            onClick={async () => {
              setError("");
              try {
                const r = await confirm(payout.id).unwrap();
                setMessage(`You have received ${formatCurrency(r.amount)} in your available funds. Your next payout date is ${r.nextPayoutDate.replace(/-/g, "/")}.`);
              } catch (err) {
                setError(getErrorMessage(err));
              }
            }}
          >
            Mark as received
          </Button>
          <div className="w-full">
            <PayoutHistory history={[payout]} view="seller" />
          </div>
        </section>
      ))}
      {message && <p className="rounded-lg bg-green-50 p-4 text-sm font-medium text-[var(--color-success)]">{message}</p>}
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}

      {negative && (
        <section className="card space-y-4 border-2 border-[var(--color-danger)] p-6">
          <h2 className="section-title text-[var(--color-danger)]">Settle Negative Balance</h2>
          <p className="text-sm text-slate-700">
            Your available funds are {formatCurrency(balance.available)} because the Won fees on your cash-on-delivery sales are more than your
            bank-transfer earnings. Please pay {formatCurrency(-balance.available)} to one of the Won.lk bank accounts below
            {balance.settleBy ? (
              <>
                {" "}
                by <strong>{formatDate(balance.settleBy)}</strong>
              </>
            ) : null}{" "}
            (within 7 days), then send the payment receipt with Message to Won. If it is not settled in time, your selling may be limited.
            Your balance is cleared once the Won.lk team confirms your payment.
          </p>
          {data.adminBankAccounts.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.adminBankAccounts.map((b) => (
                <div key={`${b.bankName}-${b.accountNumber}`} className="rounded-lg bg-slate-50 p-4 text-sm">
                  {b.label && <p className="font-semibold text-slate-900">{b.label}</p>}
                  <p>Bank: {b.bankName}</p>
                  <p>Account name: {b.accountName}</p>
                  <p>Account number: {b.accountNumber}</p>
                  <p>Branch: {b.branch}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">Ask the Won.lk team for the bank account details through Message to Won.</p>
          )}
          <Link href="/seller/messages?support=1">
            <Button>Message to Won</Button>
          </Link>
        </section>
      )}

      <section className="card space-y-6 p-6">
        <h2 className="section-title">Current period</h2>
        <PaymentTables transactions={data.transactions} view="seller" />
        <AdjustmentsList adjustments={data.adjustments} />
        <div className="flex flex-wrap justify-end gap-6 border-t border-[var(--color-border)] pt-4 text-sm">
          <span>
            Net sale from bank transfer: <strong>{formatCurrency(balance.bankNet)}</strong>
          </span>
          <span>
            Won fee from COD: <strong className="text-[var(--color-danger)]">−{formatCurrency(balance.codFees)}</strong>
          </span>
          {balance.adjustments !== 0 && (
            <span>
              Adjustments: <strong>{formatCurrency(balance.adjustments)}</strong>
            </span>
          )}
          <span>
            Available fund: <strong className={negative ? "text-[var(--color-danger)]" : undefined}>{formatCurrency(balance.available)}</strong>
          </span>
        </div>
      </section>

      <section ref={historyRef} className="card space-y-4 p-6">
        <h2 className="section-title">Payment history</h2>
        <p className="text-sm text-[var(--color-muted)]">Completed payout periods from the last 3 months.</p>
        <PayoutHistory history={data.history} view="seller" />
      </section>
    </div>
  );
}
