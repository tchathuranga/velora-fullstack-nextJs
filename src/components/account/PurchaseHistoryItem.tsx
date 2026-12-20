"use client";

import { useState } from "react";
import Link from "next/link";
import { Order, OrderItem, Product } from "@/types";
import { PlaceholderImage } from "@/components/ui/PlaceholderImage";
import { Modal } from "@/components/ui/Modal";
import { FeedbackForm } from "@/components/feedback/FeedbackForm";
import { useSubmitFeedbackMutation } from "@/Redux/api";
import { ContactSellerButton } from "@/components/store/ContactSellerButton";
import { formatCurrency, formatDate, variationLabel } from "@/lib/utils";
import { caseStatusLabel, caseStatusTone, hasReturnOrRefundOption, isActiveCase } from "@/lib/cases";

const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** The buyer-facing link to a cancellation / refund / return request, worded for where it stands. */
function caseLinkLabel(c: NonNullable<OrderItem["cases"]>[number]): string {
  if (c.kind === "cancel") return "See Order Cancellation Details";
  if (c.kind === "refund") return "View Refund Details";
  if (c.status === "rearranging" || c.resolution === "rearranged") return "See Re-arrange Return";
  if (c.status === "awaiting_return_shipment" || c.status === "awaiting_bank_details") return "Apply Return Refund";
  return "View Return Request";
}

export function PurchaseHistoryItem({
  order,
  item,
  product,
}: {
  order: Order;
  item: OrderItem;
  product?: Product;
}) {
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [submitFeedback] = useSubmitFeedbackMutation();

  const cases = item.cases ?? [];
  const latestCase = cases[0];
  const hasActiveCase = cases.some(isActiveCase);
  const cancelled = Boolean(item.cancelledAt);
  const shipped = Boolean(item.trackingNumber);
  const itemPath = `/account/orders/${encodeURIComponent(order.id)}/items/${item.id}`;
  // Cancelling is possible until the seller uploads the tracking details.
  const canCancel = !cancelled && !shipped && !hasActiveCase && !cases.some((c) => c.kind === "cancel");
  const refunded = cases.some((c) => c.resolution === "refunded");
  // Offered as soon as the order is placed (and paid); the page says when each option becomes available.
  const canReturnOrRefund = !cancelled && Boolean(item.paymentReceived) && !hasActiveCase && !refunded && hasReturnOrRefundOption(item, order.paymentMethod);

  return (
    <div className="flex gap-4 py-5">
      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg">
        <PlaceholderImage seed={item.productId} icon={item.icon} image={product?.images?.[0]} className="h-full w-full" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {product ? (
            <Link href={`/product/${product.slug}`} className="font-semibold text-slate-900 hover:text-[var(--color-primary)]">
              {item.title}
            </Link>
          ) : (
            <p className="font-semibold text-slate-900">{item.title}</p>
          )}
          <span className="text-xs text-[var(--color-muted)]">
            Order {order.id} · {formatDate(order.createdAt)}
          </span>
        </div>
        {item.variation && <p className="text-sm text-slate-600">{variationLabel(item.variation)}</p>}
        <p className="text-sm text-[var(--color-muted)]">
          Qty {item.quantity} · {formatCurrency(item.price)} each
          {item.shippingCost > 0 && <> · Shipping {formatCurrency(item.shippingCost)}</>}
        </p>
        {cancelled ? (
          <p className="mt-1 text-sm font-medium text-[var(--color-danger)]">This item was cancelled.</p>
        ) : (
          item.estimatedDelivery &&
          !item.receivedConfirmedAt && <p className="mt-1 text-sm text-slate-700">Your order will be delivered by {longDate(item.estimatedDelivery)}</p>
        )}
        {order.paymentMethod === "bank_transfer" && !item.paymentReceived && !cancelled && (
          <p className="mt-1 text-sm text-amber-700">Waiting for your bank transfer. Please send the payment receipt within 2 days.</p>
        )}
        {latestCase && (
          <p className="mt-1 text-sm">
            <span className="text-[var(--color-muted)]">{latestCase.id}: </span>
            <span className={`font-medium ${caseStatusTone(latestCase.status)}`}>{caseStatusLabel(latestCase)}</span>
          </p>
        )}
        <div className="my-2 border-t border-dashed border-[var(--color-border)]" />
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {!cancelled && (
            <>
              <button type="button" onClick={() => setTrackingOpen(true)} className="link-blue font-medium">
                View tracking
              </button>
              <button type="button" onClick={() => setFeedbackOpen(true)} className="link-blue font-medium">
                Leave feedback
              </button>
            </>
          )}
          {order.paymentMethod === "bank_transfer" && !item.paymentReceived && !cancelled && (
            <Link href={`/account/messages?support=1&order=${encodeURIComponent(order.id)}`} className="link-blue font-medium">
              Send payment details
            </Link>
          )}
          {canCancel && (
            <Link href={`${itemPath}/cancel`} className="font-medium text-[var(--color-danger)] hover:underline">
              Cancel Order
            </Link>
          )}
          {canReturnOrRefund && (
            <Link href={`${itemPath}/return-refund`} className="link-blue font-medium">
              Return/Refund
            </Link>
          )}
          {latestCase && (
            <Link href={`/account/cases/${latestCase.id}`} className="link-blue font-medium">
              {caseLinkLabel(latestCase)}
            </Link>
          )}
          <ContactSellerButton storeId={item.storeId} orderId={order.id} productId={item.productId || undefined} label="Message seller" />
        </div>
      </div>

      <Modal open={trackingOpen} onClose={() => setTrackingOpen(false)} title="Tracking information">
        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
          <p>
            <span className="text-[var(--color-muted)]">Order ID: </span>
            <span className="font-semibold text-slate-900">{order.id}</span>
          </p>
          <p>
            <span className="text-[var(--color-muted)]">Courier company: </span>
            {item.courierName ? (
              <span className="font-semibold text-slate-900">{item.courierName}</span>
            ) : (
              <span className="text-[var(--color-muted)]">Not available yet</span>
            )}
          </p>
          <p>
            <span className="text-[var(--color-muted)]">Tracking number: </span>
            {item.trackingNumber ? (
              <span className="font-semibold text-slate-900">{item.trackingNumber}</span>
            ) : (
              <span className="text-[var(--color-muted)]">Not available yet</span>
            )}
          </p>
          {item.estimatedDelivery && !cancelled && (
            <p className="pt-1 font-medium text-slate-900">Your order will be delivered by {longDate(item.estimatedDelivery)}</p>
          )}
        </div>
      </Modal>

      <Modal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} title="Leave feedback">
        <FeedbackForm
          productTitle={item.title}
          onSubmit={async (rating, comment) => {
            await submitFeedback({ productId: item.productId, rating, comment }).unwrap();
          }}
        />
      </Modal>
    </div>
  );
}
