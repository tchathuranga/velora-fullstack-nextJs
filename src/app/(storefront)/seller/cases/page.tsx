"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import { CaseConversation, CaseDetails, CaseStatusBadge, DeadlineNotice } from "@/components/cases/CaseBits";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatDate } from "@/lib/utils";
import { getErrorMessage, useCaseActionMutation, useGetCaseQuery, useGetCasesQuery } from "@/Redux/api";
import type { CaseKind, OrderCase } from "@/types";

function ShipmentForm({ submitLabel, onSubmit, busy }: { submitLabel: string; busy: boolean; onSubmit: (v: { trackingNumber: string; courierName: string }) => void }) {
  const [trackingNumber, setTrackingNumber] = useState("");
  const [courierName, setCourierName] = useState("");
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ trackingNumber, courierName });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Tracking number" required value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} />
        <Input label="Courier company" required value={courierName} onChange={(e) => setCourierName(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}

/** The messages are only loaded for the request that is open on the page. */
function SellerConversation({ id }: { id: string }) {
  const { data } = useGetCaseQuery(id, { pollingInterval: 30_000 });
  return data ? <CaseConversation c={data} viewer="seller" /> : null;
}

function SellerCaseActions({ c }: { c: OrderCase }) {
  const router = useRouter();
  const [act, { isLoading }] = useCaseActionMutation();
  const [error, setError] = useState("");
  const [declining, setDeclining] = useState<null | "choose" | "tracking">(null);

  const run = async (input: Parameters<typeof act>[0]) => {
    setError("");
    try {
      const result = await act(input).unwrap();
      if (result.conversationId) router.push(`/seller/messages?c=${result.conversationId}`);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  let body: React.ReactNode = null;
  if (c.kind === "cancel" && c.status === "open") {
    body = (
      <div className="space-y-3">
        <div className="space-y-1 text-sm text-slate-700">
          <p>Dear Seller,</p>
          <p>
            The buyer ({c.buyerUsername}) has requested to cancel this order.
            {!c.escalated && " Please select one of the following options to manage the cancellation request:"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={isLoading} onClick={() => run({ id: c.id, action: "accept" })}>
            Accept and Issue Full Refund
          </Button>
          {!c.escalated && (
            <Button variant="danger" disabled={isLoading} onClick={() => setDeclining(declining ? null : "choose")}>
              Decline and Send Message
            </Button>
          )}
        </div>
        {c.escalated && <p className="text-sm text-slate-700">You can still accept the cancellation, but it can no longer be declined.</p>}
        {declining && !c.escalated && (
          <div className="space-y-3 rounded-lg border border-[var(--color-border)] p-4">
            <p className="text-sm text-slate-700">Declining closes the request as completed. Choose how to tell the buyer:</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={declining === "tracking" ? "primary" : "outline"}
                size="sm"
                disabled={!c.paymentReceived}
                onClick={() => setDeclining("tracking")}
              >
                Upload Tracking Details
              </Button>
              <Button variant="outline" size="sm" disabled={isLoading} onClick={() => run({ id: c.id, action: "decline_message" })}>
                Message the Buyer
              </Button>
            </div>
            {!c.paymentReceived && (
              <p className="text-sm text-amber-700">Won.lk has not received the buyer&apos;s payment yet, so this order can&apos;t be shipped.</p>
            )}
            {declining === "tracking" && c.paymentReceived && (
              <ShipmentForm
                busy={isLoading}
                submitLabel="Decline - already shipped"
                onSubmit={(v) => run({ id: c.id, action: "decline_shipped", ...v })}
              />
            )}
          </div>
        )}
      </div>
    );
  } else if (c.kind === "refund" && c.status === "open") {
    body = (
      <div className="flex flex-wrap gap-2">
        {!c.buyerContinued && !c.escalated && (
          <Button variant="outline" disabled={isLoading || !c.trackingNumber} onClick={() => run({ id: c.id, action: "message_buyer" })}>
            Message to buyer
          </Button>
        )}
        <Button disabled={isLoading} onClick={() => run({ id: c.id, action: "accept" })}>
          Issue refund
        </Button>
        {!c.buyerContinued && !c.escalated && !c.trackingNumber && (
          <p className="w-full text-sm text-amber-700">
            This order has not been shipped. Add the tracking details to the order before messaging the buyer about this request, or issue the
            refund.
          </p>
        )}
        {c.buyerContinued && <p className="w-full text-sm text-[var(--color-muted)]">The buyer chose to continue the refund process.</p>}
      </div>
    );
  } else if (c.kind === "refund" && c.status === "awaiting_buyer") {
    body = (
      <p className="text-sm text-slate-700">
        Waiting for the buyer to continue the refund process or confirm they received the package
        {c.buyerDeadline ? ` (until ${new Date(c.buyerDeadline).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })})` : ""}.
      </p>
    );
  } else if (c.kind === "return" && c.status === "open") {
    body = (
      <div className="flex flex-wrap gap-2">
        <Button disabled={isLoading} onClick={() => run({ id: c.id, action: "accept" })}>
          Accept the return and full refund the buyer
        </Button>
        {c.escalated ? (
          <p className="w-full text-sm text-slate-700">You can still accept the return, but the package can no longer be re-arranged.</p>
        ) : (
          <Button variant="outline" disabled={isLoading} onClick={() => run({ id: c.id, action: "rearrange" })}>
            Re-arrange the package again
          </Button>
        )}
      </div>
    );
  } else if (c.kind === "return" && c.status === "rearranging") {
    body = (
      <div className="space-y-3">
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-[var(--color-danger)]">
          Dispatch the package again by {c.dispatchBy ? formatDate(c.dispatchBy) : "-"} and upload the new tracking details.
        </p>
        <ShipmentForm busy={isLoading} submitLabel="Upload new tracking details" onSubmit={(v) => run({ id: c.id, action: "rearranged", ...v })} />
      </div>
    );
  } else if (c.resolution === "rearranged") {
    body = (
      <div className="space-y-2 rounded-lg bg-green-50 p-4 text-sm text-[var(--color-success)]">
        <p>Dear Seller,</p>
        <p>Thank you for re-arranging the package and successfully handing it over to the courier.</p>
        <p>Your new tracking details have been successfully submitted. The buyer can now view the updated shipment information.</p>
        <p>Thank you for your cooperation.</p>
        <p className="font-semibold">Won.lk Customer Support Team</p>
      </div>
    );
  } else if (c.status === "awaiting_return_shipment") {
    body = <p className="text-sm text-slate-700">The buyer has been asked to send the package back to you.</p>;
  } else if (c.status === "awaiting_bank_details" || c.status === "awaiting_admin_refund") {
    body = <p className="text-sm text-slate-700">The refund is being handled by won.lk. The amount stays on hold until it is completed.</p>;
  }

  return (
    <div className="space-y-3">
      <DeadlineNotice c={c} viewer="seller" />
      {body}
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
    </div>
  );
}

function SellerCasesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const kindParam = (params.get("kind") as CaseKind | null) ?? "cancel";
  const cancelPage = kindParam === "cancel";
  const tab: CaseKind = cancelPage ? "cancel" : kindParam === "refund" ? "refund" : "return";
  const { role, hydrated } = useAuth();
  const { data: cases = [], isLoading } = useGetCasesQuery(role === "seller" ? { as: "seller", kind: tab } : skipToken, { pollingInterval: 30_000 });
  const selected = cases.find((c) => c.id === params.get("id")) ?? cases[0];

  if (!hydrated || isLoading) return <PageLoader />;
  if (role !== "seller") return <div className="container-page py-16 text-center text-slate-600">Only approved sellers can manage requests.</div>;

  const go = (kind: CaseKind, id?: string) => router.replace(`/seller/cases?kind=${kind}${id ? `&id=${id}` : ""}`);

  return (
    <div className="container-page py-8">
      <h1 className="text-3xl font-bold text-slate-900">{cancelPage ? "Manage Cancel Requests" : "Manage Return and Refund"}</h1>
      {!cancelPage && (
        <div className="mt-4 flex gap-2">
          {(["return", "refund"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => go(k)}
              className={clsx(
                "rounded-full px-4 py-1.5 text-sm font-medium",
                tab === k ? "bg-[var(--color-primary)] text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
              )}
            >
              {k === "return" ? "Return" : "Refund"}
            </button>
          ))}
        </div>
      )}

      <div className="card mt-6 grid grid-cols-1 md:grid-cols-[16rem_1fr]">
        <ul className="max-h-[40rem] divide-y divide-[var(--color-border)] overflow-y-auto border-b border-[var(--color-border)] md:border-b-0 md:border-r">
          {cases.length === 0 && <li className="p-4 text-sm text-[var(--color-muted)]">No requests yet.</li>}
          {cases.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => go(tab, c.id)}
                className={clsx("block w-full px-4 py-3 text-left hover:bg-slate-50", selected?.id === c.id && "bg-[var(--color-primary-light)]")}
              >
                <span className="block font-semibold text-slate-900">{c.id}</span>
                <span className="block truncate text-xs text-[var(--color-muted)]">
                  {c.buyerUsername} · {c.productTitle}
                </span>
                <span className="text-xs">
                  <CaseStatusBadge c={c} />
                </span>
                {c.status === "open" && <span className="ml-1 text-xs font-semibold text-[var(--color-danger)]">· action needed</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="space-y-6 p-6">
          {selected ? (
            <>
              <SellerCaseActions key={selected.id} c={selected} />
              <CaseDetails c={selected} viewer="seller" />
              {selected.kind === "refund" && <SellerConversation id={selected.id} />}
              <div className="flex gap-4 border-t border-[var(--color-border)] pt-4 text-sm">
                <Link href={`/seller/orders/${selected.orderId}`} className="link-blue font-medium">
                  Open order
                </Link>
                <Link href={`/seller/messages?order=${encodeURIComponent(selected.orderId)}`} className="link-blue font-medium">
                  Message the buyer
                </Link>
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">Select a request to see its details.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SellerCasesPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <SellerCasesInner />
    </Suspense>
  );
}
