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
        <div className="my-2 border-t border-dashed border-[var(--color-border)]" />
        <div className="flex gap-4 text-sm">
          <button type="button" onClick={() => setTrackingOpen(true)} className="link-blue font-medium">
            View tracking
          </button>
          <button type="button" onClick={() => setFeedbackOpen(true)} className="link-blue font-medium">
            Leave feedback
          </button>
          {order.paymentMethod === "bank_transfer" && (
            <Link href={`/account/messages?support=1&order=${encodeURIComponent(order.id)}`} className="link-blue font-medium">
              Send payment details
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
