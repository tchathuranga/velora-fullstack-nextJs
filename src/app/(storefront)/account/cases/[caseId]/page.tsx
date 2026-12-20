"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import { BankDetailsForm } from "@/components/cases/BankDetailsForm";
import { CaseDetails, CaseStatusBadge, DetailRows } from "@/components/cases/CaseBits";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { PageLoader } from "@/components/ui/PageLoader";
import { CASE_KIND_LABEL, isActiveCase } from "@/lib/cases";
import { formatDays } from "@/lib/shipping";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getErrorMessage, useCaseActionMutation, useGetCaseQuery } from "@/Redux/api";
import type { OrderCase } from "@/types";

const SIGNATURE = "Best regards,\nWon.lk Customer Support Team";

const SUBMITTED: Record<OrderCase["kind"], string> = {
  cancel: "Your order cancellation request has been sent to the seller, who has 2 days (48 hours) to respond.",
  refund: [
    "Dear Buyer,",
    "Thank you for submitting the required details.",
    "Your refund request will be reviewed by the seller within 3 days, and the issue is expected to be resolved within the same period.",
    "Thank you for your patience and understanding.",
    SIGNATURE,
  ].join("\n\n"),
  return: "Your return request has been submitted. It will be reviewed by the seller within 3 days.",
};

function ReturnShipmentForm({ c }: { c: OrderCase }) {
  const [trackingNumber, setTrackingNumber] = useState("");
  const [courierName, setCourierName] = useState("");
  const [returnCost, setReturnCost] = useState("");
  const [error, setError] = useState("");
  const [act, { isLoading }] = useCaseActionMutation();

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        const cost = Number(returnCost);
        if (returnCost === "" || !Number.isFinite(cost) || cost < 0) return setError("Enter the package return cost.");
        try {
          await act({ id: c.id, action: "return_shipment", trackingNumber, courierName, returnCost: cost }).unwrap();
        } catch (err) {
          setError(getErrorMessage(err));
        }
      }}
    >
      <h3 className="section-title">Apply return refund</h3>
      <div className="space-y-2 text-sm text-slate-700">
        <p className="font-semibold">Dear Buyer,</p>
        <p>
          {c.approvedBy === "admin" ? "The Won.lk team has" : "The seller has"} accepted your return request and agreed to issue a full refund.
          First, you need to return the package to the seller using the return details provided below.
        </p>
      </div>
      {c.returnAddress && (
        <div className="rounded-lg bg-slate-50 p-4">
          <p className="mb-2 text-sm font-semibold text-slate-900">Seller&apos;s return details</p>
          <DetailRows
            rows={[
              ["Seller's full name", c.returnAddress.fullName],
              ["Business name", c.returnAddress.businessName],
              ["Seller's address", c.returnAddress.address],
              ...(c.returnAddress.city ? ([["Seller's city", c.returnAddress.city]] as [string, string][]) : []),
              ["Seller's phone number", c.returnAddress.telephone],
            ]}
          />
        </div>
      )}
      <div className="space-y-2 text-sm text-slate-700">
        <h4 className="font-semibold text-slate-900">Important return instructions</h4>
        <p>Please make sure that:</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>The product is returned in its original condition.</li>
          <li>All original package contents, accessories, and parts are included.</li>
          <li>Nothing is missing from the original package.</li>
          <li>The package is securely packed before returning it.</li>
        </ol>
        <p>
          <strong>Please note:</strong> Missing parts, incomplete packages, or product damage may result in a deduction from your refund amount.
        </p>
        <p>Thank you for your cooperation.</p>
        <p className="font-semibold">Won.lk Customer Support Team</p>
      </div>
      <h4 className="text-sm font-semibold text-slate-900">Return shipment details</h4>
      <p className="text-sm text-slate-700">Enter these details after handing the package over to the courier. You will then be asked for your bank details.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Input label="Return tracking number" required value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} />
        <Input label="Return courier name" required value={courierName} onChange={(e) => setCourierName(e.target.value)} />
        <Input label="Package return cost (Rs.)" required type="number" min={0} step="0.01" value={returnCost} onChange={(e) => setReturnCost(e.target.value)} />
      </div>
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <Button type="submit" disabled={isLoading}>
        {isLoading ? "Submitting…" : "Submit"}
      </Button>
    </form>
  );
}

function BuyerCase({ c, isNew }: { c: OrderCase; isNew: boolean }) {
  const [act, { isLoading }] = useCaseActionMutation();
  const [error, setError] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const run = async (action: "continue" | "received" | "cancel_request") => {
    setError("");
    try {
      await act({ id: c.id, action }).unwrap();
      setConfirmCancel(false);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };
  const chatLink = `/account/messages?store=${c.storeId}&order=${encodeURIComponent(c.orderId)}`;

  return (
    <div className="container-page max-w-3xl py-8">
      <Link href="/account" className="link-blue text-sm">
        ← Back to my account
      </Link>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-3xl font-bold text-slate-900">
          {CASE_KIND_LABEL[c.kind]} {c.id}
        </h1>
        <CaseStatusBadge c={c} />
      </div>

      {isNew && c.status === "open" && (
        <p className="mt-4 whitespace-pre-line rounded-lg bg-[var(--color-primary-light)] p-4 text-sm text-[var(--color-primary)]">{SUBMITTED[c.kind]}</p>
      )}

      <div className="card mt-6 space-y-6 p-6">
        {c.kind === "refund" && c.status === "awaiting_buyer" && (
          <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm text-amber-900">
              The seller has sent you a message about this request.{" "}
              <Link href={chatLink} className="link-blue font-medium">
                Read the message
              </Link>
              . Please reply to the seller or choose one of the options below
              {c.buyerDeadline ? ` by ${new Date(c.buyerDeadline).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}` : ""}. If you
              don&apos;t answer in time, we will consider the package received and close the request.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={isLoading} onClick={() => run("continue")}>
                Continue the refund process
              </Button>
              <Button variant="outline" disabled={isLoading} onClick={() => run("received")}>
                I received the package
              </Button>
            </div>
          </div>
        )}
        {c.kind === "refund" && c.status === "open" && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link href={chatLink} className="link-blue font-medium">
              Message to seller
            </Link>
            {c.sellerMessaged && !c.buyerContinued && (
              <Button size="sm" disabled={isLoading} onClick={() => run("continue")}>
                Continue the refund process
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={isLoading} onClick={() => run("received")}>
              I received the package
            </Button>
          </div>
        )}

        {c.status === "awaiting_return_shipment" && <ReturnShipmentForm c={c} />}
        {c.status === "awaiting_bank_details" && <BankDetailsForm c={c} />}
        {c.status === "awaiting_admin_refund" && (
          <p className="whitespace-pre-line rounded-lg bg-green-50 p-4 text-sm text-[var(--color-success)]">
            {[
              "Dear Buyer,",
              c.kind === "return" ? "Thank you for submitting your return and refund request." : "Thank you for submitting your refund request and bank details.",
              "Our admin team will review your case and process your refund within 48 hours. You will be notified in the message center when it is done.",
              "Thank you for your patience and cooperation.",
              SIGNATURE,
            ].join("\n\n")}
          </p>
        )}
        {c.status === "completed" && c.resolution === "refunded" && (
          <p className="rounded-lg bg-green-50 p-4 text-sm font-medium text-[var(--color-success)]">
            Refund Completed: {formatCurrency(c.refundAmount ?? 0)} was sent to your bank account.
          </p>
        )}
        {(c.status === "rearranging" || c.resolution === "rearranged") && (
          <div className="rounded-lg bg-slate-50 p-4">
            <h3 className="section-title mb-2">Re-arrange return</h3>
            <DetailRows
              rows={[
                [
                  "Return status",
                  c.status === "rearranging"
                    ? "Package Re-arrangement in Progress"
                    : "Your re-arranged package has been handed over to the courier.",
                ],
                ...(c.handlingDays ? ([["Seller handling time", formatDays(c.handlingDays.min, c.handlingDays.max)]] as [string, string][]) : []),
                ["Expected dispatch date", c.dispatchBy ? formatDate(c.dispatchBy) : "-"],
                ...(c.sellerTrackingNumber
                  ? ([
                      ["Tracking number", c.sellerTrackingNumber],
                      ["Courier company", c.sellerCourierName ?? "-"],
                    ] as [string, string][])
                  : ([["Tracking details", "To be updated by the seller once the package is handed over to the courier."]] as [string, string][])),
              ]}
            />
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              {c.status === "rearranging" && c.dispatchBy && (
                <p>
                  Dear Buyer, the seller will re-arrange your package and hand it over to the courier by {formatDate(c.dispatchBy)}. This date is
                  calculated from the seller&apos;s handling time.
                </p>
              )}
              <p>
                If you have any questions or experience any issues regarding the product re-arrangement, please feel free to contact us. We are
                always happy to assist you.
              </p>
            </div>
            <Link href="/account/messages?support=1" className="link-blue mt-3 inline-block text-sm font-medium">
              Contact us
            </Link>
          </div>
        )}

        <CaseDetails c={c} viewer="buyer" />

        {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        <div className="flex flex-wrap gap-3 border-t border-[var(--color-border)] pt-4 text-sm">
          <Link href={chatLink} className="link-blue font-medium">
            Message seller
          </Link>
          <Link href={`/account/messages?support=1&order=${encodeURIComponent(c.orderId)}`} className="link-blue font-medium">
            Contact Won.lk
          </Link>
          {c.kind === "return" && isActiveCase(c) && (
            <button type="button" onClick={() => setConfirmCancel(true)} className="font-medium text-[var(--color-danger)] hover:underline">
              Cancel Return Request
            </button>
          )}
        </div>
      </div>

      <Modal open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel return request">
        <p className="text-sm text-slate-700">
          Are you sure you want to cancel this return request? Once cancelled, the return case will be closed and no further action will be
          taken.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="danger" disabled={isLoading} onClick={() => run("cancel_request")}>
            Confirm Cancellation
          </Button>
          <Button variant="outline" onClick={() => setConfirmCancel(false)}>
            Go Back
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CasePageInner() {
  const { caseId } = useParams<{ caseId: string }>();
  const isNew = useSearchParams().get("new") === "1";
  const { role, hydrated } = useAuth();
  const { data, isLoading, error } = useGetCaseQuery(role === "buyer" ? caseId : skipToken);
  if (!hydrated || isLoading) return <PageLoader />;
  if (role !== "buyer" || error || !data) {
    return (
      <div className="container-page py-16 text-center text-slate-600">
        <p>{role !== "buyer" ? "Log in as a buyer to see your requests." : "We couldn't find that request."}</p>
        <Link href="/account" className="link-blue mt-3 inline-block font-medium">
          Back to my account
        </Link>
      </div>
    );
  }
  return <BuyerCase c={data} isNew={isNew} />;
}

export default function BuyerCasePage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <CasePageInner />
    </Suspense>
  );
}
