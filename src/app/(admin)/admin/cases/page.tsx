"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { CaseDetails, CaseStatusBadge, DeadlineNotice, DetailRows } from "@/components/cases/CaseBits";
import { MessageBubble } from "@/components/messages/MessageBubble";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { PageLoader } from "@/components/ui/PageLoader";
import { Textarea } from "@/components/ui/Textarea";
import { formatCurrency } from "@/lib/utils";
import { getErrorMessage, useCaseActionMutation, useGetCaseQuery, useGetCasesQuery } from "@/Redux/api";
import type { CaseKind, OrderCase } from "@/types";

const TABS: { key: "all" | CaseKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "cancel", label: "Cancellations" },
  { key: "return", label: "Returns" },
  { key: "refund", label: "Refunds" },
];

/** The buyer sent a receipt for a cancelled order, but nobody has checked yet that the money arrived. */
const paymentUnchecked = (c: OrderCase) =>
  c.kind === "cancel" && !c.paymentReceived && (c.status === "awaiting_bank_details" || c.status === "awaiting_admin_refund");

/** Needs won.lk: a refund to pay, a payment to check, or a request the seller left unanswered past their deadline. */
const needsAdmin = (c: OrderCase) => c.status === "awaiting_admin_refund" || c.escalated || paymentUnchecked(c);

function AdminCaseDetail({ id }: { id: string }) {
  const { data: c, isLoading } = useGetCaseQuery(id);
  const [act, { isLoading: busy }] = useCaseActionMutation();
  const [error, setError] = useState("");
  const [confirmNotReceived, setConfirmNotReceived] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  if (isLoading || !c) return <PageLoader />;

  const run = (input: { action: "approve" | "refund_issued" | "payment_not_received" } | { action: "reject"; reason: string }) =>
    act({ id: c.id, ...input })
      .unwrap()
      .then(() => setError(""))
      .catch((err) => setError(getErrorMessage(err)));
  const refundTotal = c.itemAmount + c.shippingCost + (c.kind === "return" ? (c.returnCost ?? 0) : 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-bold text-slate-900">{c.id}</h2>
        <CaseStatusBadge c={c} />
      </div>
      <DeadlineNotice c={c} />
      {paymentUnchecked(c) && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          This payment is not marked as received. Check the bank account and the buyer&apos;s receipt first: issue the refund only if the money
          arrived, otherwise choose Payment not received to close the request without a refund.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {c.status === "awaiting_admin_refund" && (
          <Button disabled={busy} onClick={() => run({ action: "refund_issued" })}>
            Issue refund ({formatCurrency(refundTotal)})
          </Button>
        )}
        {paymentUnchecked(c) && (
          <Button variant="danger" disabled={busy} onClick={() => setConfirmNotReceived(true)}>
            Payment not received
          </Button>
        )}
        {c.escalated && (
          <Button disabled={busy} onClick={() => run({ action: "approve" })}>
            {c.kind === "return" ? "Accept return (seller did not respond)" : "Issue refund (seller did not respond)"}
          </Button>
        )}
        {c.escalated && c.kind === "cancel" && (
          <Button variant="danger" disabled={busy} onClick={() => setRejecting(true)}>
            Reject cancellation
          </Button>
        )}
        <Link href={`/admin/messages?buyer=${c.buyerId}`}>
          <Button variant="outline">Message to buyer</Button>
        </Link>
        <Link href={`/admin/messages?store=${c.storeId}`}>
          <Button variant="outline">Message to seller</Button>
        </Link>
      </div>
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}

      {c.bankDetails && (
        <div className="rounded-lg border border-[var(--color-border)] p-4">
          <h3 className="section-title mb-2">Buyer&apos;s bank details</h3>
          <DetailRows
            rows={[
              ["Account holder", c.bankDetails.accountHolder],
              ["Account number", c.bankDetails.accountNumber],
              ["Bank", c.bankDetails.bankName],
              ["Branch", c.bankDetails.branchName],
              ["Telephone", c.bankDetails.telephone],
              ["Amount to refund", formatCurrency(refundTotal)],
            ]}
          />
        </div>
      )}

      {c.bankDetailsUnreadable && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-[var(--color-danger)]">
          Bank details can&apos;t be read. The server&apos;s bank details key (BANK_DETAILS_KEY) may have changed since the buyer sent them.
          {c.status === "awaiting_admin_refund" && " Restore the key, or ask the buyer for their details with Message to buyer, before paying this refund."}
        </p>
      )}

      <CaseDetails c={c} viewer="admin" />

      <div>
        <h3 className="section-title mb-2">Buyer and seller conversation</h3>
        {c.conversation && c.conversation.length > 0 ? (
          <div className="max-h-96 space-y-3 overflow-y-auto rounded-lg border border-[var(--color-border)] p-4">
            {c.conversation.map((m) => (
              <div key={m.id}>
                <p className={clsx("mb-0.5 text-[10px] uppercase tracking-wide text-[var(--color-muted)]", m.sender === "buyer" ? "text-right" : "")}>
                  {m.sender === "buyer" ? c.buyerUsername : c.storeName}
                </p>
                <MessageBubble message={m} own={m.sender === "buyer"} viewerRole="admin" />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--color-muted)]">No messages between the buyer and the seller since this request was opened.</p>
        )}
      </div>

      <Modal open={rejecting} onClose={() => setRejecting(false)} title="Reject this cancellation?">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setRejecting(false);
            run({ action: "reject", reason: rejectReason });
          }}
        >
          <p className="text-sm text-slate-700">
            The order continues as normal, and the request is closed. The buyer can&apos;t ask to cancel this item again. The buyer and the seller both
            receive your reason.
          </p>
          <Textarea
            label="Reason"
            required
            maxLength={1000}
            placeholder="e.g. The seller has already sent your package."
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" variant="danger" disabled={busy || !rejectReason.trim()}>
              Reject request
            </Button>
            <Button type="button" variant="outline" onClick={() => setRejecting(false)}>
              Go back
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={confirmNotReceived} onClose={() => setConfirmNotReceived(false)} title="Close without a refund?">
        <p className="text-sm text-slate-700">
          Only do this if the buyer&apos;s money never arrived. The request is completed without a refund, and the buyer and seller are told. This
          can&apos;t be undone.
        </p>
        <div className="mt-4 flex gap-2">
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              setConfirmNotReceived(false);
              run({ action: "payment_not_received" });
            }}
          >
            Close without refund
          </Button>
          <Button variant="outline" onClick={() => setConfirmNotReceived(false)}>
            Go back
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function AdminCasesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = (params.get("kind") as CaseKind | null) ?? "all";
  const onlyAction = params.get("filter") === "action";
  const { data: cases = [], isLoading, error } = useGetCasesQuery(
    { as: "admin", ...(tab !== "all" ? { kind: tab } : {}) },
    { pollingInterval: 30_000 },
  );
  const shown = onlyAction ? cases.filter(needsAdmin) : cases;
  const selectedId = params.get("id") ?? shown[0]?.id;
  const go = (next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) sp.delete(k);
      else sp.set(k, v);
    }
    router.replace(`/admin/cases?${sp}`);
  };

  if (isLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-2xl font-bold text-slate-900">Manage return and refund and make payment</h1>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Order cancellations, refunds for items not received and returns. Pay refunds once the buyer has sent their bank details, and step in
        when a seller does not respond in time.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => go({ kind: t.key === "all" ? null : t.key, id: null })}
            className={clsx(
              "rounded-full px-4 py-1.5 text-sm font-medium",
              tab === t.key ? "bg-[var(--color-primary)] text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
            )}
          >
            {t.label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyAction} onChange={(e) => go({ filter: e.target.checked ? "action" : null, id: null })} />
          Needs action only
        </label>
      </div>

      <div className="card mt-4 grid grid-cols-1 md:grid-cols-[18rem_1fr]">
        <ul className="max-h-[48rem] divide-y divide-[var(--color-border)] overflow-y-auto border-b border-[var(--color-border)] md:border-b-0 md:border-r">
          {error && <li className="p-4 text-sm text-[var(--color-danger)]">The requests couldn&apos;t be loaded. {getErrorMessage(error)}</li>}
          {!error && shown.length === 0 && <li className="p-4 text-sm text-[var(--color-muted)]">{onlyAction ? "Nothing needs your action." : "No requests."}</li>}
          {shown.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => go({ id: c.id })}
                className={clsx("block w-full px-4 py-3 text-left hover:bg-slate-50", selectedId === c.id && "bg-[var(--color-primary-light)]")}
              >
                <span className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-900">{c.id}</span>
                  {needsAdmin(c) && <span className="text-xs font-semibold text-[var(--color-danger)]">Action</span>}
                </span>
                <span className="block truncate text-xs text-[var(--color-muted)]">
                  {c.storeName} · {c.buyerUsername}
                </span>
                <span className="text-xs">
                  <CaseStatusBadge c={c} />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="p-6">{selectedId ? <AdminCaseDetail key={selectedId} id={selectedId} /> : <p className="text-sm text-[var(--color-muted)]">Select a request.</p>}</div>
      </div>
    </div>
  );
}

export default function AdminCasesPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <AdminCasesInner />
    </Suspense>
  );
}
