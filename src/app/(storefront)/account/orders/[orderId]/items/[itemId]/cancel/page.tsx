"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { BuyerItemGate } from "@/components/cases/BuyerItemGate";
import { DetailRows } from "@/components/cases/CaseBits";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { CANCEL_REASONS } from "@/lib/cases";
import { formatCurrency } from "@/lib/utils";
import { getErrorMessage, useOpenCaseMutation } from "@/Redux/api";

export default function CancelOrderPage() {
  const { orderId, itemId } = useParams<{ orderId: string; itemId: string }>();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [reasonOther, setReasonOther] = useState("");
  const [refundMethod, setRefundMethod] = useState(false);
  const [error, setError] = useState("");
  const [openCase, { isLoading }] = useOpenCaseMutation();

  return (
    <BuyerItemGate orderId={decodeURIComponent(orderId)} itemId={itemId}>
      {(order, item, username) => {
        const submit = async (e: React.FormEvent) => {
          e.preventDefault();
          setError("");
          if (!reason) return setError("Choose a reason for cancelling.");
          if (!refundMethod) return setError("Tick the refund method.");
          try {
            const { id } = await openCase({
              kind: "cancel",
              orderItemId: item.id,
              reason,
              reasonOther: reason === "Other" ? reasonOther : "",
              refundMethod: "bank_transfer",
            }).unwrap();
            router.push(`/account/cases/${id}?new=1`);
          } catch (err) {
            setError(getErrorMessage(err));
          }
        };

        return (
          <div className="container-page max-w-2xl py-8">
            <Link href="/account" className="link-blue text-sm">
              ← Back to my account
            </Link>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">Cancel order</h1>
            <form onSubmit={submit} className="card mt-6 space-y-5 p-6">
              <DetailRows
                rows={[
                  ["Order ID", order.id],
                  ["Buyer", username],
                  ["Product", `${item.title}${item.quantity > 1 ? ` × ${item.quantity}` : ""}`],
                  ["Amount", formatCurrency(item.price * item.quantity)],
                  ["Shipping cost", formatCurrency(item.shippingCost)],
                  ["Transaction method", order.paymentMethod === "cod" ? "Cash on delivery" : "Bank transfer"],
                ]}
              />
              <Select label="Reason for cancelling" required value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Choose a reason</option>
                {CANCEL_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
              {reason === "Other" && (
                <Textarea label="Tell us your reason" required value={reasonOther} onChange={(e) => setReasonOther(e.target.value)} maxLength={1000} />
              )}
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-slate-700">
                  Refund method<span className="text-[var(--color-danger)]"> *</span>
                </legend>
                <label className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="radio" name="refund" checked={refundMethod} onChange={() => setRefundMethod(true)} />
                  Bank transfer
                </label>
                {order.paymentMethod === "cod" && (
                  <p className="mt-1 text-xs text-[var(--color-muted)]">For cash on delivery nothing has been paid yet, so no refund is usually needed.</p>
                )}
              </fieldset>
              <p className="text-xs text-[var(--color-muted)]">
                The seller has 2 days (48 hours) to respond. If they have already shipped your package, the request may be declined.
              </p>
              {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
              <Button type="submit" variant="danger" disabled={isLoading}>
                {isLoading ? "Sending…" : "Cancel order"}
              </Button>
            </form>
          </div>
        );
      }}
    </BuyerItemGate>
  );
}
