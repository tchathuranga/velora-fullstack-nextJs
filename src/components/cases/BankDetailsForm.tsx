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
        : "The Won.lk team has reviewed your request and approved a full refund."
      : c.kind === "return"
        ? "The seller accepted your return and agreed to a full refund."
        : c.kind === "cancel"
          ? "The seller has accepted your order cancellation request and agreed to issue a full refund."
          : "The seller has issued your refund.";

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
      <p className="rounded-lg bg-[var(--color-primary-light)] px-3 py-2 text-sm text-[var(--color-primary)]">{solution}</p>
      {c.kind === "cancel" && (
        <p className="text-sm text-slate-700">
          To receive your refund, please complete the refund details below and submit your bank account information.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Refund ID" value={refundId(c)} readOnly />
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
