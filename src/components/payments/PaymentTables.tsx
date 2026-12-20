"use client";

import clsx from "clsx";
import { formatCurrency } from "@/lib/utils";
import type { SellerTransaction } from "@/types";

const round = (n: number) => Math.round(n * 100) / 100;

/** Whether a payment counts towards the totals (and the available funds): active, not on hold, and (bank) received. */
export const countsTowardsFunds = (t: SellerTransaction) =>
  t.status === "active" && !t.onHold && (t.paymentMethod === "cod" || t.confirmed);

/** A sale that ended with the buyer's order cancellation request (CNL-). */
const orderCanceled = (t: SellerTransaction) => t.status !== "active" && Boolean(t.caseId?.startsWith("CNL-"));

/** A payment held or refunded because of a refund request or a return goes by that request's own number. */
const refundCaseId = (t: SellerTransaction) => ((t.onHold || t.status === "refunded") && /^(REF|RET)-/.test(t.caseId ?? "") ? t.caseId : null);

function StatusTag({ t }: { t: SellerTransaction }) {
  if (t.status === "refunded") return <span className="font-semibold text-[var(--color-danger)]">Refunded</span>;
  if (t.status === "cancelled") return <span className="font-semibold text-slate-500">Cancelled</span>;
  if (t.onHold) return <span className="font-semibold text-[var(--color-danger)]">On hold{t.payoutId && " (already paid out)"}</span>;
  if (t.paymentMethod === "bank_transfer" && !t.confirmed) return <span className="font-semibold text-amber-600">Awaiting payment</span>;
  return null;
}

function rowClass(t: SellerTransaction) {
  if (t.onHold) return "bg-red-50 text-[var(--color-danger)]";
  if (orderCanceled(t)) return "text-[var(--color-danger)]";
  if (t.status !== "active") return "text-slate-400 line-through decoration-slate-300";
  return "";
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Colombo" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Colombo" });

/**
 * The two payment tables: "Transaction from bank transfer" and "Transaction from cash on delivery".
 * Admins also see the payment method, the total amount and (bank transfer) the "Mark as received" control.
 */
export function PaymentTables({
  transactions,
  view,
  onConfirm,
  onNotReceived,
  busyIds,
}: {
  transactions: SellerTransaction[];
  view: "admin" | "seller";
  onConfirm?: (t: SellerTransaction) => void;
  /** Admin: cancel an overdue bank transfer whose money never arrived. */
  onNotReceived?: (t: SellerTransaction) => void;
  busyIds?: string[];
}) {
  const bank = transactions.filter((t) => t.paymentMethod === "bank_transfer");
  const cod = transactions.filter((t) => t.paymentMethod === "cod");
  return (
    <div className="space-y-8">
      <Table title="Transaction from bank transfer" rows={bank} view={view} method="bank_transfer" onConfirm={onConfirm} onNotReceived={onNotReceived} busyIds={busyIds} />
      <Table title="Transaction from cash on delivery" rows={cod} view={view} method="cod" />
    </div>
  );
}

function Table({
  title,
  rows,
  view,
  method,
  onConfirm,
  onNotReceived,
  busyIds = [],
}: {
  title: string;
  rows: SellerTransaction[];
  view: "admin" | "seller";
  method: "bank_transfer" | "cod";
  onConfirm?: (t: SellerTransaction) => void;
  /** Admin: cancel an overdue bank transfer whose money never arrived. */
  onNotReceived?: (t: SellerTransaction) => void;
  busyIds?: string[];
}) {
  const counted = rows.filter(countsTowardsFunds);
  const totalNet = round(counted.reduce((s, t) => s + t.amount - t.feeAmount, 0));
  const totalFee = round(counted.reduce((s, t) => s + t.feeAmount, 0));
  const admin = view === "admin";
  const bank = method === "bank_transfer";

  return (
    <section>
      <h3 className="section-title mb-2">{title}</h3>
      <div className="overflow-x-auto rounded-lg border border-[var(--color-border)]">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-[var(--color-muted)]">
            <tr>
              <th className="px-3 py-2">Transaction ID</th>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2">{admin ? "Product title" : "Title"}</th>
              {admin && <th className="px-3 py-2">Payment method</th>}
              {admin && bank && <th className="px-3 py-2">Confirm</th>}
              <th className="px-3 py-2 text-right">Product price</th>
              <th className="px-3 py-2 text-right">Shipping cost</th>
              {admin && <th className="px-3 py-2 text-right">Total amount</th>}
              <th className="px-3 py-2 text-right">{admin ? "Transaction fee" : "Won fee (3%)"}</th>
              <th className="px-3 py-2 text-right">{admin ? "Net sale" : "Net earning"}</th>
              {!admin && <th className="px-3 py-2">Status</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {rows.length === 0 && (
              <tr>
                <td colSpan={12} className="px-3 py-4 text-center text-[var(--color-muted)]">
                  No transactions.
                </td>
              </tr>
            )}
            {rows.map((t) => (
              <tr key={t.id} className={rowClass(t)}>
                <td className="px-3 py-2 font-mono text-xs">
                  {refundCaseId(t) && <span className="block font-semibold">{refundCaseId(t)}</span>}
                  {t.id}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{dateOf(t.createdAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{timeOf(t.createdAt)}</td>
                <td className="px-3 py-2">
                  <span className="block">
                    {t.productTitle}
                    {orderCanceled(t) && " (Order canceled)"}
                  </span>
                  <span className="text-xs text-[var(--color-muted)]">
                    {t.orderId}
                    {t.caseId && !refundCaseId(t) && ` · ${t.caseId}`}
                  </span>
                  {admin && !bank && (
                    <span className="block text-xs">
                      <StatusTag t={t} />
                    </span>
                  )}
                </td>
                {admin && <td className="px-3 py-2 whitespace-nowrap">{bank ? "Bank transfer" : "Cash on delivery"}</td>}
                {admin && bank && (
                  <td className="px-3 py-2 whitespace-nowrap">
                    {t.status !== "active" || t.onHold ? (
                      <StatusTag t={t} />
                    ) : t.confirmed ? (
                      <button
                        type="button"
                        disabled={Boolean(t.payoutId) || busyIds.includes(t.id)}
                        onClick={() => onConfirm?.(t)}
                        title={t.payoutId ? "Already paid out" : "Undo"}
                        className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-[var(--color-success)] disabled:cursor-default"
                      >
                        {busyIds.includes(t.id) ? "Saving…" : "Paid"}
                      </button>
                    ) : (
                      <div className="flex flex-col items-start gap-1">
                        <button
                          type="button"
                          disabled={busyIds.includes(t.id)}
                          onClick={() => onConfirm?.(t)}
                          className="rounded-full bg-[var(--color-primary)] px-2.5 py-0.5 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-default disabled:opacity-60"
                        >
                          {busyIds.includes(t.id) ? "Saving…" : "Mark as received"}
                        </button>
                        {t.receiptSent && <span className="text-xs font-medium text-amber-600">Receipt sent - please check</span>}
                        {t.overdue && (
                          <button
                            type="button"
                            disabled={busyIds.includes(t.id)}
                            onClick={() => onNotReceived?.(t)}
                            className="text-xs font-semibold text-[var(--color-danger)] hover:underline disabled:opacity-60"
                          >
                            Not received
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                )}
                <td className="px-3 py-2 text-right">{formatCurrency(round(t.amount - t.shippingCost))}</td>
                <td className="px-3 py-2 text-right">{formatCurrency(t.shippingCost)}</td>
                {admin && <td className="px-3 py-2 text-right">{formatCurrency(t.amount)}</td>}
                <td className="px-3 py-2 text-right">{formatCurrency(t.feeAmount)}</td>
                <td className="px-3 py-2 text-right font-medium">{formatCurrency(round(t.amount - t.feeAmount))}</td>
                {!admin && (
                  <td className="px-3 py-2 whitespace-nowrap">
                    <StatusTag t={t} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-50 font-semibold">
            <tr>
              <td colSpan={admin ? (bank ? 9 : 8) : 6} className="px-3 py-2 text-right">
                {bank ? (admin ? "Net sale from bank transfer" : "Total net earning") : admin ? "Transaction fee from COD" : "Total Won fee"}
              </td>
              <td className={clsx("px-3 py-2 text-right", !bank && "text-[var(--color-danger)]")} colSpan={2}>
                {formatCurrency(bank ? totalNet : totalFee)}
              </td>
              {!admin && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
