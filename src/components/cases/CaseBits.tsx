import clsx from "clsx";
import { CASE_KIND_LABEL, caseStatusLabel, caseStatusTone, refundId } from "@/lib/cases";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { OrderCase } from "@/types";

export function CaseStatusBadge({ c }: { c: Pick<OrderCase, "kind" | "status" | "resolution"> }) {
  return <span className={clsx("text-sm font-semibold", caseStatusTone(c.status))}>{caseStatusLabel(c)}</span>;
}

export function DetailRows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-[var(--color-muted)]">{label}</dt>
          <dd className="font-medium text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const method = (m: OrderCase["paymentMethod"]) => (m === "cod" ? "Cash on delivery" : "Bank transfer");

/** How a cancellation was settled, for admins: who accepted it and what it is waiting for. */
function cancelSolution(c: OrderCase): string {
  const who = c.approvedBy === "admin" ? "Won team accepted the order cancel request" : "Seller accepted the order cancel request";
  if (c.resolution === "cancelled") return `${who} (no payment to refund)`;
  return `${who} and issue a full refund${c.status === "awaiting_bank_details" ? " (Awaiting buyer bank details)" : ""}`;
}

/** The facts of a request, as each side needs them (sellers also see the won.lk fee and what they would earn). */
export function CaseDetails({ c, viewer }: { c: OrderCase; viewer: "buyer" | "seller" | "admin" }) {
  const rows: [string, React.ReactNode][] = [
    [c.kind === "cancel" ? "Cancel ID" : c.kind === "refund" ? "Refund ID" : "Return ID", c.id],
    ...(c.kind === "cancel" && c.approvedBy && c.resolution !== "cancelled"
      ? ([["Refund ID", refundId(c)]] as [string, React.ReactNode][])
      : []),
    ["Request", CASE_KIND_LABEL[c.kind]],
    ["Status", <CaseStatusBadge key="s" c={c} />],
    ...(viewer === "admin" && c.kind === "cancel" && c.approvedBy
      ? ([["Solution", cancelSolution(c)]] as [string, React.ReactNode][])
      : []),
    ["Order ID", c.orderId],
    ["Buyer", c.buyerUsername],
    ...(viewer !== "seller" ? ([["Store", c.storeName]] as [string, React.ReactNode][]) : []),
    ["Product", `${c.productTitle}${c.quantity > 1 ? ` × ${c.quantity}` : ""}`],
    ["Item cost", formatCurrency(c.itemAmount)],
    ["Shipping cost", formatCurrency(c.shippingCost)],
    ["Total", formatCurrency(c.itemAmount + c.shippingCost)],
  ];
  if (viewer !== "buyer") {
    rows.push(["Won fee", formatCurrency(c.feeAmount)], ["Seller's actual earning", formatCurrency(c.sellerEarning)]);
  }
  rows.push(["Transaction method", method(c.paymentMethod)]);
  if (c.refundMethod) rows.push(["Refund method", "Bank transfer"]);
  if (c.kind !== "refund") rows.push([c.kind === "cancel" ? "Cancel reason" : "Return reason", c.reason]);
  if (c.trackingNumber) rows.push(["Tracking number", c.trackingNumber]);
  if (c.courierName) rows.push(["Courier", c.courierName]);
  if (c.estimatedDelivery) rows.push(["Estimated delivery", formatDate(c.estimatedDelivery)]);
  if (c.buyerRequirement) rows.push(["Buyer requirement", c.buyerRequirement]);
  if (c.returnTrackingNumber) rows.push(["Return tracking number", c.returnTrackingNumber]);
  if (c.returnCourierName) rows.push(["Return courier", c.returnCourierName]);
  if (c.returnCost !== undefined) rows.push(["Package return cost", formatCurrency(c.returnCost)]);
  if (c.sellerTrackingNumber) rows.push([c.kind === "return" ? "New tracking number" : "Seller's tracking number", c.sellerTrackingNumber]);
  if (c.sellerCourierName) rows.push([c.kind === "return" ? "New courier" : "Seller's courier", c.sellerCourierName]);
  if (c.dispatchBy) rows.push(["Expected dispatch date", formatDate(c.dispatchBy)]);
  if (c.refundAmount !== undefined) rows.push(["Refunded", formatCurrency(c.refundAmount)]);
  rows.push(["Opened", formatDate(c.createdAt)]);

  return (
    <div className="space-y-4">
      <DetailRows rows={rows} />
      {c.details && (
        <div>
          <p className="text-sm text-[var(--color-muted)]">{c.kind === "refund" ? "The issue" : "Details"}</p>
          <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{c.details}</p>
        </div>
      )}
      {c.images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {c.images.map((src) => (
            <a key={src} href={src} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="Evidence" className="h-24 w-24 rounded-lg object-cover" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Respond within …" in red while the seller still has to act. */
export function DeadlineNotice({ c }: { c: OrderCase }) {
  if (c.status !== "open" || !c.sellerDeadline) return null;
  const window = c.kind === "cancel" ? "2 days (48 hours)" : "3 days";
  return (
    <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-[var(--color-danger)]">
      {c.escalated
        ? "The response time has passed. This request has been escalated to the Won.lk Customer Support Team."
        : `Please resolve this request within ${window} (by ${new Date(c.sellerDeadline).toLocaleString("en-US", {
            dateStyle: "medium",
            timeStyle: "short",
          })}). If you don't, the Won.lk team will step in and you must comply with their decision.`}
    </p>
  );
}
