"use client";

import { useState } from "react";
import Link from "next/link";
import { OrderDetailsModal } from "@/components/messages/OrderDetailsModal";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Textarea";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getErrorMessage, useReviewPurchaseReportMutation } from "@/Redux/api";
import type { PurchaseReport } from "@/types";

/** One reported purchase: what the buyer wrote, the order, and what an admin did about it. */
export function PurchaseReportCard({ r }: { r: PurchaseReport }) {
  const [review, { isLoading }] = useReviewPurchaseReportMutation();
  const [orderOpen, setOrderOpen] = useState(false);
  const [note, setNote] = useState(r.reviewNote ?? "");
  const [error, setError] = useState("");
  const save = (reviewed: boolean) => {
    setError("");
    review({ id: r.id, reviewed, note })
      .unwrap()
      .catch((err) => setError(getErrorMessage(err)));
  };

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <span className="font-semibold">
          {r.orderId} · {r.productTitle}
        </span>
        <span className="text-xs text-[var(--color-muted)]">
          {r.reviewedAt ? (
            <span className="font-semibold text-[var(--color-success)]">Reviewed {formatDate(r.reviewedAt)}</span>
          ) : (
            <span className="font-semibold text-[var(--color-danger)]">To review</span>
          )}{" "}
          · Reported {formatDate(r.createdAt)}
        </span>
      </div>
      <p className="text-[var(--color-muted)]">
        Buyer {r.buyerUsername} · Price {formatCurrency(r.price)} · Shipping {formatCurrency(r.shippingCost)} · Tracking {r.trackingNumber ?? "-"} (
        {r.courierName ?? "-"}) · Estimated delivery {r.estimatedDelivery ? formatDate(r.estimatedDelivery) : "-"}
      </p>
      <p className="whitespace-pre-wrap text-slate-800">{r.issue}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <button type="button" onClick={() => setOrderOpen(true)} className="link-blue font-medium">
          See order details
        </button>
        <Link href={`/admin/messages?buyer=${r.buyerId}`} className="link-blue font-medium">
          Message the buyer
        </Link>
      </div>
      {r.reviewedAt ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="whitespace-pre-wrap text-slate-700">{r.reviewNote ? `Action taken: ${r.reviewNote}` : "No note was added."}</p>
          <Button size="sm" variant="outline" disabled={isLoading} onClick={() => save(false)}>
            Reopen
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Textarea label="Action taken (optional, only admins see this)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
          <Button size="sm" disabled={isLoading} onClick={() => save(true)}>
            Mark as reviewed
          </Button>
        </div>
      )}
      {error && <p className="text-[var(--color-danger)]">{error}</p>}
      {orderOpen && <OrderDetailsModal orderId={r.orderId} onClose={() => setOrderOpen(false)} />}
    </div>
  );
}
