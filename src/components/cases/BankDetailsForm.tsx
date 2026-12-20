"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { refundId } from "@/lib/cases";
import { getErrorMessage, useCaseActionMutation } from "@/Redux/api";
import type { OrderCase, RefundBankDetails } from "@/types";

const EMPTY: RefundBankDetails = { accountHolder: "", accountNumber: "", bankName: "", branchName: "", telephone: "" };

/** The buyer gives the account their refund is paid into (all fields required). */
export function BankDetailsForm({ c }: { c: OrderCase }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [act, { isLoading }] = useCaseActionMutation();
  const set = (key: keyof RefundBankDetails) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  const solution =
    c.approvedBy === "admin"
      ? c.kind === "cancel"
        ? "Won.lk Customer Support has approved your order cancellation request, and a full refund will be issued."
        : c.kind === "refund"
          ? "Solution: Won team has issued your refund."
          : "Solution: Won.lk accepted the return and full refund."
      : c.kind === "return"
        ? "Solution: The seller accepted the return and full refund."
        : c.kind === "cancel"
          ? "The seller has accepted your order cancellation request and agreed to issue a full refund."
          : "Solution: Seller has issued your refund.";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      await act({ id: c.id, action: "bank_details", bankDetails: form }).unwrap();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <h3 className="section-title">Bank details for your refund</h3>
      {c.kind === "return" && (
        <div className="space-y-2 rounded-lg bg-green-50 p-4 text-sm text-slate-700">
          <p className="font-semibold">Dear Buyer,</p>
          <p className="font-semibold text-[var(--color-success)]">You have successfully submitted your return shipment details.</p>
          <p>
            Your return is now being processed. You can expect to receive your refund within 2–5 business days after the returned package has been
            received and verified by the seller.
          </p>
          <p>Please complete the return refund application below with correct and accurate information.</p>
          <p>
            <strong>Important:</strong> Make sure all the details you provide are correct before submitting the application. Providing incorrect or
            incomplete information may cause delays or issues with processing your refund and could result in your refund being unsuccessful.
            Please double-check all the information before submitting.
          </p>
          <p>Thank you for your cooperation.</p>
          <p className="font-semibold">Won.lk Customer Support Team</p>
        </div>
      )}
      {c.kind === "refund" && (
        <div className="space-y-2 text-sm text-slate-700">
          <p className="font-semibold">Dear Buyer,</p>
          <p>
            {c.approvedBy === "admin"
              ? "The Won.lk team has reviewed your refund request and approved a full refund."
              : "The seller has accepted your refund request and agreed to issue a full refund."}{" "}
            Therefore, please complete the refund details below to receive your refund.
          </p>
        </div>
      )}
      <p className="rounded-lg bg-[var(--color-primary-light)] px-3 py-2 text-sm text-[var(--color-primary)]">{solution}</p>
      {c.kind === "cancel" && (
        <p className="text-sm text-slate-700">
          To receive your refund, please complete the refund details below and submit your bank account information.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label={c.kind === "return" ? "Return ID" : "Refund ID"} value={refundId(c)} readOnly />
        <Input label="Order ID" value={c.orderId} readOnly />
        <Input label="Account holder name" required value={form.accountHolder} onChange={set("accountHolder")} />
        <Input label="Account number" required value={form.accountNumber} onChange={set("accountNumber")} />
        <Input label="Bank name" required value={form.bankName} onChange={set("bankName")} />
        <Input label="Branch name" required value={form.branchName} onChange={set("branchName")} />
        <Input label="Telephone number" required value={form.telephone} onChange={set("telephone")} />
      </div>
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <Button type="submit" disabled={isLoading}>
        {isLoading ? "Submitting…" : "Submit bank details"}
      </Button>
    </form>
  );
}
