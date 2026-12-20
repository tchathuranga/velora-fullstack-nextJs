"use client";

import { Suspense, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { MessageCircle, PackageCheck, PackageX, RotateCcw, Flag } from "lucide-react";
import { BuyerItemGate } from "@/components/cases/BuyerItemGate";
import { DetailRows } from "@/components/cases/CaseBits";
import { EvidencePhotos } from "@/components/cases/EvidencePhotos";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { RETURN_REASONS, RETURN_REQUIREMENTS, RETURN_WINDOW_DAYS, ReturnRequirement, returnUsed } from "@/lib/cases";
import { addDays, todayInColombo } from "@/lib/shipping";
import { formatCurrency, formatDate } from "@/lib/utils";
import {
  getErrorMessage,
  useConfirmItemReceivedMutation,
  useOpenCaseMutation,
  useReportPurchaseMutation,
  useStartEnquiryMutation,
} from "@/Redux/api";
import type { Order, OrderItem } from "@/types";

type Mode = "choose" | "return" | "not_received" | "apply_refund" | "report";

function Option({
  icon,
  title,
  note,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  note?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const className = clsx(
    "flex w-full items-start gap-3 rounded-xl border border-[var(--color-border)] p-4 text-left",
    disabled ? "cursor-not-allowed opacity-60" : "hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-light)]",
  );
  const body = (
    <>
      <span className="mt-0.5 text-[var(--color-primary)]">{icon}</span>
      <span>
        <span className="block font-semibold text-slate-900">{title}</span>
        {note && <span className="mt-0.5 block text-sm text-[var(--color-muted)]">{note}</span>}
      </span>
    </>
  );
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={className}>
      {body}
    </button>
  );
}

function ItemFacts({ order, item }: { order: Order; item: OrderItem }) {
  return (
    <DetailRows
      rows={[
        ["Order ID", order.id],
        ["Product", `${item.title}${item.quantity > 1 ? ` × ${item.quantity}` : ""}`],
        ["Item cost", formatCurrency(item.price * item.quantity)],
        ["Shipping cost", formatCurrency(item.shippingCost)],
        ["Total", formatCurrency(item.price * item.quantity + item.shippingCost)],
        ["Tracking number", item.trackingNumber ?? "Not available"],
        ["Courier", item.courierName ?? "Not available"],
        ["Estimated delivery", item.estimatedDelivery ? formatDate(item.estimatedDelivery) : "Not available"],
      ]}
    />
  );
}

function ReturnForm({ item, onDone }: { item: OrderItem; onDone: (id: string) => void }) {
  const [reason, setReason] = useState("");
  const [reasonOther, setReasonOther] = useState("");
  const [details, setDetails] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [requirement, setRequirement] = useState<ReturnRequirement | "">("");
  const [error, setError] = useState("");
  const [openCase, { isLoading }] = useOpenCaseMutation();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!reason) return setError("Choose a reason for the return.");
    if (images.length === 0) return setError("Add at least one photo as evidence.");
    if (!requirement) return setError("Choose what you need.");
    try {
      const { id } = await openCase({
        kind: "return",
        orderItemId: item.id,
        reason,
        reasonOther: reason === "Other" ? reasonOther : "",
        details,
        images,
        buyerRequirement: requirement,
      }).unwrap();
      onDone(id);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="section-title">Return request</h2>
      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
        Please make sure to provide an accurate reason and correct information. Providing false or inaccurate details may result in your
        refund request being rejected or your eligibility for a refund being affected.
      </p>
      <Select label="Reason for the return" required value={reason} onChange={(e) => setReason(e.target.value)}>
        <option value="">Choose a reason</option>
        {RETURN_REASONS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </Select>
      {reason === "Other" && (
        <Textarea label="Tell us your reason" required value={reasonOther} onChange={(e) => setReasonOther(e.target.value)} maxLength={1000} />
      )}
      <EvidencePhotos images={images} onChange={setImages} max={5} label="Evidence photos" required hint="Up to 5 photos showing the problem." />
      <Textarea label="Explain the issue" required value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} />
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-slate-700">
          Your requirement<span className="text-[var(--color-danger)]"> *</span>
        </legend>
        {(Object.keys(RETURN_REQUIREMENTS) as ReturnRequirement[]).map((key) => (
          <label key={key} className="flex items-center gap-2 py-0.5 text-sm text-slate-800">
            <input type="radio" name="requirement" checked={requirement === key} onChange={() => setRequirement(key)} />
            {RETURN_REQUIREMENTS[key]}
          </label>
        ))}
      </fieldset>
      <DetailRows
        rows={[
          ["Product", item.title],
          ["Item cost", formatCurrency(item.price * item.quantity)],
          ["Shipping cost", formatCurrency(item.shippingCost)],
          ["Total", formatCurrency(item.price * item.quantity + item.shippingCost)],
        ]}
      />
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <Button type="submit" disabled={isLoading}>
        {isLoading ? "Submitting…" : "Submit"}
      </Button>
    </form>
  );
}

function RefundForm({ item, onDone }: { item: OrderItem; onDone: (id: string) => void }) {
  const [details, setDetails] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [openCase, { isLoading }] = useOpenCaseMutation();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const { id } = await openCase({ kind: "refund", orderItemId: item.id, details, images }).unwrap();
      onDone(id);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="section-title">Apply for refund</h2>
      <Textarea label="Explain the issue" required value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} />
      <EvidencePhotos images={images} onChange={setImages} max={5} label="Upload image (optional)" />
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <Button type="submit" disabled={isLoading}>
        {isLoading ? "Submitting…" : "Apply for refund"}
      </Button>
    </form>
  );
}

function ReportForm({ order, item, username }: { order: Order; item: OrderItem; username: string }) {
  const [issue, setIssue] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [report, { isLoading }] = useReportPurchaseMutation();

  if (sent) {
    return (
      <p className="rounded-lg bg-[var(--color-primary-light)] p-4 text-sm text-[var(--color-primary)]">
        Thank you. Your report has been sent to the Won.lk team, who will look into it and contact you through the message center.
      </p>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          await report({ orderItemId: item.id, issue }).unwrap();
          setSent(true);
        } catch (err) {
          setError(getErrorMessage(err));
        }
      }}
      className="space-y-4"
    >
      <h2 className="section-title">Report purchase</h2>
      <DetailRows
        rows={[
          ["Buyer", username],
          ["Order ID", order.id],
          ["Tracking number", item.trackingNumber ?? "Not available"],
          ["Courier", item.courierName ?? "Not available"],
          ["Product", item.title],
          ["Price", formatCurrency(item.price * item.quantity)],
          ["Shipping cost", formatCurrency(item.shippingCost)],
        ]}
      />
      <Textarea label="Write the issue" required value={issue} onChange={(e) => setIssue(e.target.value)} maxLength={4000} />
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <Button type="submit" variant="danger" disabled={isLoading}>
        {isLoading ? "Sending…" : "Report purchase"}
      </Button>
    </form>
  );
}

function ReturnRefundInner() {
  const { orderId, itemId } = useParams<{ orderId: string; itemId: string }>();
  const router = useRouter();
  // "Apply for a refund" in the message center comes straight to the form.
  const [wantedMode, setMode] = useState<Mode>(useSearchParams().get("mode") === "apply" ? "apply_refund" : "choose");
  const [error, setError] = useState("");
  const [confirmReceived, { isLoading: confirming }] = useConfirmItemReceivedMutation();
  const [startEnquiry, { isLoading: opening }] = useStartEnquiryMutation();
  const done = (id: string) => router.push(`/account/cases/${id}?new=1`);

  return (
    <BuyerItemGate orderId={decodeURIComponent(orderId)} itemId={itemId}>
      {(order, item, username) => {
        const today = todayInColombo();
        const estimate = item.estimatedDelivery;
        const pastEstimate = Boolean(estimate && today > estimate);
        const returnUntil = estimate ? addDays(estimate, RETURN_WINDOW_DAYS) : null;
        const shipped = Boolean(item.trackingNumber);
        const alreadyReturned = returnUsed(item);
        const canReturn = shipped && !alreadyReturned && (!returnUntil || today <= returnUntil);
        const bank = order.paymentMethod === "bank_transfer";
        const received = Boolean(item.receivedConfirmedAt);
        const canRefund = bank && pastEstimate && !received;
        const mode = wantedMode === "apply_refund" && !canRefund ? "choose" : wantedMode;
        const messageSeller = async () => {
          setError("");
          try {
            await startEnquiry({ orderId: order.id, itemId: item.id }).unwrap();
            const product = item.productId ? `&product=${item.productId}` : "";
            router.push(`/account/messages?store=${item.storeId}&order=${encodeURIComponent(order.id)}${product}`);
          } catch (err) {
            setError(getErrorMessage(err));
          }
        };

        return (
          <div className="container-page max-w-2xl py-8">
            <button type="button" onClick={() => (mode === "choose" ? router.push("/account") : setMode("choose"))} className="link-blue text-sm">
              ← {mode === "choose" ? "Back to my account" : "Back"}
            </button>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">Return / Refund</h1>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {item.title} · Order {order.id}
            </p>

            <div className="card mt-6 space-y-4 p-6">
              {mode === "choose" && (
                <>
                  <Option
                    icon={<RotateCcw size={20} />}
                    title="I received the package, but I want to return it"
                    note={
                      alreadyReturned
                        ? "You have already requested a return for this item."
                        : !shipped
                          ? "Available once the seller has shipped your order."
                          : canReturn
                            ? `Returns are accepted until ${returnUntil ? formatDate(returnUntil) : `${RETURN_WINDOW_DAYS} days after delivery`}.`
                            : `The return period ended on ${formatDate(returnUntil!)}.`
                    }
                    disabled={!canReturn}
                    onClick={() => setMode("return")}
                  />
                  {bank ? (
                    <Option
                      icon={<PackageX size={20} />}
                      title="I haven't received the package yet"
                      note={
                        received
                          ? "You confirmed you received this package."
                          : pastEstimate
                            ? "Your estimated delivery date has passed."
                            : `Available after the estimated delivery date${estimate ? ` (${formatDate(estimate)})` : ""}.`
                      }
                      disabled={!canRefund}
                      onClick={() => setMode("not_received")}
                    />
                  ) : (
                    <Option
                      icon={<Flag size={20} />}
                      title="Report Purchase"
                      note={
                        item.reported
                          ? "You have already reported this purchase."
                          : pastEstimate
                            ? "Your package hasn't arrived by the estimated delivery date? Let the Won.lk team know."
                            : `Available after the estimated delivery date${estimate ? ` (${formatDate(estimate)})` : ""}.`
                      }
                      disabled={!pastEstimate || item.reported}
                      onClick={() => setMode("report")}
                    />
                  )}
                </>
              )}

              {mode === "return" && <ReturnForm item={item} onDone={done} />}

              {mode === "not_received" && (
                <>
                  <div className="space-y-2 text-sm text-slate-700">
                    <h2 className="section-title">Refund</h2>
                    <p className="font-semibold">Dear Buyer,</p>
                    <p>We are truly sorry that you have not received your parcel yet.</p>
                    <p>However, please don&apos;t worry. You are now eligible to submit a refund request.</p>
                    <p>You have the following 2 options to help resolve this issue.</p>
                  </div>
                  <ItemFacts order={order} item={item} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Option
                      icon={<MessageCircle size={20} />}
                      title="Message to seller"
                      note="Ask the seller about your delivery. You can still apply for a refund from the chat."
                      disabled={opening}
                      onClick={messageSeller}
                    />
                    <Option icon={<PackageX size={20} />} title="Apply for refund" note="Ask for your money back." onClick={() => setMode("apply_refund")} />
                  </div>
                  <div className="border-t border-[var(--color-border)] pt-4">
                    <p className="text-sm text-[var(--color-muted)]">Has the package arrived after all?</p>
                    <Button
                      variant="outline"
                      className="mt-2"
                      disabled={confirming}
                      onClick={async () => {
                        setError("");
                        try {
                          await confirmReceived({ orderId: order.id, itemId: item.id }).unwrap();
                          router.push("/account");
                        } catch (err) {
                          setError(getErrorMessage(err));
                        }
                      }}
                    >
                      <PackageCheck size={16} className="mr-1.5 inline" />I received the package
                    </Button>
                    <p className="mt-1 text-xs text-[var(--color-muted)]">This closes the matter: no refund can be requested for this item afterwards.</p>
                    {error && <p className="mt-2 text-sm text-[var(--color-danger)]">{error}</p>}
                  </div>
                </>
              )}

              {mode === "apply_refund" && <RefundForm item={item} onDone={done} />}

              {mode === "report" && <ReportForm order={order} item={item} username={username} />}
            </div>
          </div>
        );
      }}
    </BuyerItemGate>
  );
}

export default function ReturnRefundPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <ReturnRefundInner />
    </Suspense>
  );
}
