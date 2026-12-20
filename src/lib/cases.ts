/** Rules and wording for order cancellation, refund and return cases, shared by the browser and the server. */
import type { CaseKind, CaseStatus, CaseSummary, OrderItem, PaymentMethod } from "@/types";
import { todayInColombo } from "./shipping";

export const CANCEL_REASONS = [
  "I ordered by mistake",
  "I found a better price elsewhere",
  "I no longer need this product",
  "I want to change my order",
  "I selected the wrong product",
  "I selected the wrong size or colour",
  "Incorrect delivery address",
  "Delivery is taking too long",
  "Seller is taking too long to process my order",
  "I want to change the payment method",
  "Duplicate order",
  "I changed my mind",
  "Seller is not replying to my messages",
  "Other",
] as const;

export const RETURN_REASONS = [
  "Items are missing",
  "Wrong item was sent",
  "Product received with damages",
  "Description does not match the item",
  "Changed my mind",
  "Poor quality",
  "Other",
] as const;

/** What a buyer asks for when returning an item. */
export const RETURN_REQUIREMENTS = {
  refund: "I need to return the package and get a full refund",
  rearrange: "I need the package to be re-arranged (sent again)",
} as const;
export type ReturnRequirement = keyof typeof RETURN_REQUIREMENTS;

export const CASE_PREFIX: Record<CaseKind, string> = { cancel: "CNL", refund: "REF", return: "RET" };

export const CASE_KIND_LABEL: Record<CaseKind, string> = {
  cancel: "Order cancellation",
  refund: "Refund (item not received)",
  return: "Return",
};

/** The refund's own number: cancellation CNL-123 is refunded as REF-123 (all requests share one number series, so it is unique). */
export const refundId = (c: Pick<CaseSummary, "id" | "kind">) => (c.kind === "cancel" ? c.id.replace(/^CNL-/, "REF-") : c.id);

/** A case in one of these states holds the payment back ("On hold"). */
export const ACTIVE_CASE_STATUSES: readonly CaseStatus[] = [
  "open",
  "awaiting_buyer",
  "awaiting_return_shipment",
  "awaiting_bank_details",
  "awaiting_admin_refund",
  "rearranging",
];

export const isActiveCase = (c: Pick<CaseSummary, "status">) => ACTIVE_CASE_STATUSES.includes(c.status);

/** A return can be requested once per item: a finished one (cancelled or re-arranged) can't be opened again. */
export const returnUsed = (item: Pick<OrderItem, "cases">) => (item.cases ?? []).some((c) => c.kind === "return");

/** Whether the Return/Refund page still has something to offer. Before a return it always does (it says when each option opens). */
export function hasReturnOrRefundOption(item: OrderItem, paymentMethod: PaymentMethod): boolean {
  if (!returnUsed(item)) return true;
  if (!item.estimatedDelivery || todayInColombo() <= item.estimatedDelivery) return false;
  return paymentMethod === "bank_transfer"
    ? !item.receivedConfirmedAt && !(item.cases ?? []).some((c) => c.kind === "refund")
    : !item.reported;
}

/** How long the seller has to answer before won.lk can step in. */
export const SELLER_RESPONSE_HOURS: Record<CaseKind, number> = { cancel: 48, refund: 72, return: 72 };
/** A buyer who does not answer the seller's message about a missing package within this time is taken to have received it. */
export const BUYER_REPLY_HOURS = 48;
/** Returns are accepted until this many days after the estimated delivery date. */
export const RETURN_WINDOW_DAYS = 14;
/** Bank-transfer orders that won.lk has not received payment for within this time are cancelled. */
export const BANK_PAYMENT_HOURS = 48;
/** A negative balance must be settled within this many days. */
export const NEGATIVE_SETTLE_DAYS = 7;

/** The buyer-facing status of a case. */
export function caseStatusLabel(c: Pick<CaseSummary, "kind" | "status" | "resolution">): string {
  switch (c.status) {
    case "open":
      return "Waiting for the seller";
    case "awaiting_buyer":
      return "Waiting for the buyer's reply";
    case "awaiting_return_shipment":
      return "Return accepted - send the package back";
    case "awaiting_bank_details":
      return "Refund approved - bank details needed";
    case "awaiting_admin_refund":
      return "Refund in progress";
    case "rearranging":
      return "Re-arranging the package";
    case "completed":
      if (c.resolution === "refunded") return "Refund Completed";
      if (c.resolution === "rearranged") return "Completed - package re-arranged";
      if (c.kind === "cancel") return "Completed - order cancelled";
      return "Completed";
    case "declined":
      if (c.resolution === "declined_admin") return "Completed - declined by Won.lk";
      return c.resolution === "declined_shipped" ? "Completed - declined (already shipped)" : "Completed - declined";
    case "closed":
      return c.resolution === "auto_closed" ? "Closed - no reply from the buyer" : "Closed - package received";
    case "cancelled":
      return "Cancelled";
  }
}

/** Tailwind text colour for a status badge. */
export function caseStatusTone(status: CaseStatus): string {
  if (status === "completed") return "text-[var(--color-success)]";
  if (status === "declined" || status === "closed" || status === "cancelled") return "text-slate-500";
  return "text-amber-600";
}

/** YYYY-MM-DD → YYYY/MM/DD (the format used in won.lk's messages). */
export const slashDate = (date: string) => date.slice(0, 10).replace(/-/g, "/");
