import Link from "next/link";
import { Package } from "lucide-react";
import { DetailRows } from "@/components/cases/CaseBits";
import { Badge } from "@/components/ui/Badge";
import { formatCurrency, formatDate, formatDateTime, variationLabel } from "@/lib/utils";
import type { AdminOrderLine, OrderItem } from "@/types";

type Rows = [string, React.ReactNode][];

function paymentStatus(p: NonNullable<AdminOrderLine["payment"]>): string {
  if (p.status === "refunded") return "Refunded to the buyer";
  if (p.status === "cancelled") return "Cancelled, no payment due";
  if (p.paymentMethod === "cod") return "Cash, paid to the seller on delivery";
  if (p.confirmed) return "Received by won.lk";
  return `Not received yet${p.overdue ? " (more than 2 days)" : ""}`;
}

function shipmentRows(item: OrderItem, line?: AdminOrderLine): Rows {
  const rows: Rows = [["Shipped", line?.shippedAt ? formatDateTime(line.shippedAt) : "Not shipped"]];
  if (item.shipBy) rows.push(["Ship by", formatDate(item.shipBy)]);
  if (item.courierName) rows.push(["Courier", item.courierName]);
  if (item.trackingNumber) rows.push(["Tracking number", <span key="t" className="break-all">{item.trackingNumber}</span>]);
  // Saved together with the shipment, so only a later change is worth showing.
  if (line?.shippedAt && line.trackingUpdatedAt && Date.parse(line.trackingUpdatedAt) - Date.parse(line.shippedAt) > 1000) {
    rows.push(["Tracking changed", formatDateTime(line.trackingUpdatedAt)]);
  }
  if (item.estimatedDelivery) rows.push(["Estimated delivery", formatDate(item.estimatedDelivery)]);
  if (item.receivedConfirmedAt) rows.push(["Received", formatDateTime(item.receivedConfirmedAt)]);
  if (item.cancelledAt) rows.push(["Cancelled", formatDateTime(item.cancelledAt)]);
  if (line?.enquiryAt) rows.push(["Missing package", `Buyer asked the seller on ${formatDateTime(line.enquiryAt)}`]);
  if (item.enquiry?.replyBy) rows.push(["Buyer must reply by", formatDateTime(item.enquiry.replyBy)]);
  return rows;
}

function paymentRows(p: NonNullable<AdminOrderLine["payment"]>): Rows {
  const rows: Rows = [
    ["Transaction", p.id],
    ["Amount", formatCurrency(p.amount)],
    ["Won fee", `${formatCurrency(p.feeAmount)} (${Math.round(p.feeRate * 10000) / 100}%)`],
    ["Payment", paymentStatus(p)],
  ];
  if (p.confirmedAt) rows.push(["Received on", formatDateTime(p.confirmedAt)]);
  if (p.paymentMethod === "bank_transfer" && !p.confirmed && p.status === "active") {
    rows.push(["Receipt photo", p.receiptSent ? "Sent (see Messages)" : "Not sent"]);
  }
  if (p.onHold) rows.push(["On hold", `Because of ${p.caseId ?? "an open request"}`]);
  if (p.closedAt) rows.push(["Closed on", formatDateTime(p.closedAt)]);
  if (p.payout?.kind === "payout") {
    rows.push(["Payout to seller", formatDateTime(p.payout.paidAt)]);
    rows.push(["Seller confirmed", p.payout.receivedAt ? formatDateTime(p.payout.receivedAt) : "Not yet"]);
  } else if (p.payout) {
    rows.push(["Settled by seller", formatDateTime(p.payout.paidAt)]);
  }
  return rows;
}

/** One order line for admins: the purchase, its shipment, the money, and any report or review. */
export function OrderItemCard({ item, line, storeName }: { item: OrderItem; line?: AdminOrderLine; storeName: string }) {
  const report = line?.report;
  const feedback = line?.feedback;

  return (
    <div className="space-y-4 rounded-lg border border-[var(--color-border)] p-4">
      <div className="flex flex-wrap items-start gap-3">
        {line?.productImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={line.productImage} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
            <Package size={22} />
          </span>
        )}
        <div className="min-w-0 flex-1 text-sm">
          {line?.productSlug ? (
            <Link href={`/product/${line.productSlug}`} className="link-blue font-semibold">
              {item.title}
            </Link>
          ) : (
            <p className="font-semibold text-slate-900">{item.title} (listing removed)</p>
          )}
          {item.variation && Object.keys(item.variation).length > 0 && <p className="text-[var(--color-muted)]">{variationLabel(item.variation)}</p>}
          <p className="text-slate-700">
            {item.quantity} × {formatCurrency(item.price)} = {formatCurrency(item.quantity * item.price)} · Shipping{" "}
            {item.shippingCost > 0 ? formatCurrency(item.shippingCost) : "free"}
          </p>
          <p className="text-[var(--color-muted)]">Sold by {storeName}</p>
        </div>
        {item.cancelledAt && <Badge tone="danger">Cancelled</Badge>}
        {report && <Badge tone="danger">Reported</Badge>}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Shipment</h3>
          <DetailRows rows={shipmentRows(item, line)} />
        </div>
        {line?.payment && (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Payment</h3>
            <DetailRows rows={paymentRows(line.payment)} />
          </div>
        )}
      </div>

      {report && (
        <div className="space-y-1 rounded-lg bg-[var(--color-danger-light)] p-3 text-sm text-slate-800">
          <p className="font-semibold text-slate-900">The buyer reported this purchase on {formatDateTime(report.createdAt)}</p>
          <p className="whitespace-pre-wrap">{report.issue}</p>
          <p>
            {report.reviewedAt ? `Reviewed ${formatDateTime(report.reviewedAt)}${report.reviewNote ? `: ${report.reviewNote}` : "."}` : "Not reviewed yet."}{" "}
            <Link href="/admin/reports" className="link-blue font-medium">
              Reported Purchases
            </Link>
          </p>
        </div>
      )}

      {feedback && (
        <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
          <p className="font-semibold text-slate-900">
            The buyer reviewed this product: {feedback.rating} out of 5 ({formatDateTime(feedback.createdAt)})
          </p>
          {feedback.comment && <p className="whitespace-pre-wrap">{feedback.comment}</p>}
        </div>
      )}
    </div>
  );
}
