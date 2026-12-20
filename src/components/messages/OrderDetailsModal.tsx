"use client";

import { Modal } from "@/components/ui/Modal";
import { useGetOrderQuery } from "@/Redux/api";
import { formatCurrency, formatDate, statusLabel, variationLabel } from "@/lib/utils";

/** The full order as the buyer (or an admin) sees it: delivery details, products, prices, shipping and totals. */
export function OrderDetailsModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { data: order, isLoading, isError } = useGetOrderQuery(orderId);

  return (
    <Modal open onClose={onClose} title={`Order ${orderId}`}>
      {isLoading ? (
        <p className="py-6 text-center text-sm text-[var(--color-muted)]">Loading order…</p>
      ) : isError || !order ? (
        <p className="py-6 text-center text-sm text-[var(--color-muted)]">This order couldn&apos;t be loaded.</p>
      ) : (
        <div className="max-h-[70vh] space-y-5 overflow-y-auto text-sm">
          <div className="flex flex-wrap justify-between gap-2 text-slate-600">
            <span>Placed {formatDate(order.createdAt)}</span>
            <span className="font-medium text-slate-800">{statusLabel(order.status)}</span>
          </div>

          <section>
            <h3 className="mb-1.5 font-semibold text-slate-900">Shipping details</h3>
            <dl className="space-y-0.5 text-slate-700">
              <div>{order.billing.fullName}</div>
              <div>{[order.billing.street, order.billing.city, order.billing.province, order.billing.zipCode].filter(Boolean).join(", ")}</div>
              <div>{[order.billing.phone1, order.billing.phone2].filter(Boolean).join(" / ")}</div>
              {order.billing.email && <div>{order.billing.email}</div>}
            </dl>
            <p className="mt-1.5 text-slate-600">
              Payment: <span className="font-medium text-slate-800">{order.paymentMethod === "cod" ? "Cash on delivery" : "Bank transfer"}</span>
            </p>
            {order.orderNote && <p className="mt-1 text-slate-600">Note: {order.orderNote}</p>}
          </section>

          <section>
            <h3 className="mb-1.5 font-semibold text-slate-900">Products</h3>
            <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)]">
              {order.items.map((item) => (
                <li key={item.id} className="space-y-0.5 p-3">
                  <p className="font-medium text-slate-900">{item.title}</p>
                  {item.variation && Object.keys(item.variation).length > 0 && (
                    <p className="text-xs text-[var(--color-muted)]">{variationLabel(item.variation)}</p>
                  )}
                  <p className="text-slate-600">
                    {item.quantity} × {formatCurrency(item.price)} = {formatCurrency(item.quantity * item.price)}
                  </p>
                  <p className="text-slate-600">Shipping: {item.shippingCost > 0 ? formatCurrency(item.shippingCost) : "Free"}</p>
                  {(item.courierName || item.trackingNumber) && (
                    <p className="text-xs text-[var(--color-muted)]">
                      {item.courierName && <>Courier: {item.courierName} </>}
                      {item.trackingNumber && <>· Tracking: {item.trackingNumber}</>}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-1 border-t border-[var(--color-border)] pt-3 text-slate-700">
            <div className="flex justify-between">
              <span>Product price</span>
              <span>{formatCurrency(order.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span>Shipping cost</span>
              <span>{order.deliveryCost > 0 ? formatCurrency(order.deliveryCost) : "Free"}</span>
            </div>
            <div className="flex justify-between text-base font-bold text-slate-900">
              <span>Total</span>
              <span>{formatCurrency(order.total)}</span>
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
