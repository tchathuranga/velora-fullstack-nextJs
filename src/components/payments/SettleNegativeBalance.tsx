"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { AdminBankAccount, StoreBalance } from "@/types";

/**
 * Shown to a seller whose available funds are below zero: what they owe, by when, and "Settle Negative Balance", which
 * opens won.lk's bank account details. After paying, they send the receipt with "Message to Won".
 */
export function SettleNegativeBalance({ balance, bankAccounts }: { balance: StoreBalance; bankAccounts: AdminBankAccount[] }) {
  const [open, setOpen] = useState(false);
  if (balance.available >= 0) return null;

  const owed = formatCurrency(-balance.available);
  const deadline = balance.settleBy ? <strong>{formatDate(balance.settleBy)}</strong> : <>7 days from now</>;
  const messageToWon = (
    <Link href="/seller/messages?support=1">
      <Button variant="outline">Message to Won</Button>
    </Link>
  );

  return (
    <section className="card space-y-4 border-2 border-[var(--color-danger)] p-6">
      <div>
        <h2 className="section-title text-[var(--color-danger)]">Your available funds are {formatCurrency(balance.available)}</h2>
        <p className="mt-1 text-sm text-slate-700">
          {balance.adjustments < 0
            ? "The Won fees on your cash-on-delivery sales and the refunds charged to you are more than your bank-transfer earnings."
            : "The Won fees on your cash-on-delivery sales are more than your bank-transfer earnings."}{" "}
          Please settle {owed} by {deadline}. If it is not settled in time, your selling may be limited.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button variant="danger" onClick={() => setOpen(true)}>
          Settle Negative Balance
        </Button>
        {messageToWon}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Settle Negative Balance">
        <div className="max-h-[70vh] space-y-4 overflow-y-auto text-sm text-slate-700">
          <p>
            1. Transfer <strong>{owed}</strong> to {bankAccounts.length > 1 ? "one of these Won.lk bank accounts" : "the Won.lk bank account"} by {deadline}.
          </p>
          {bankAccounts.length > 0 ? (
            bankAccounts.map((b) => (
              <div key={`${b.bankName}-${b.accountNumber}`} className="rounded-lg bg-slate-50 p-4">
                {b.label && <p className="font-semibold text-slate-900">{b.label}</p>}
                <p>Bank: {b.bankName}</p>
                <p>Account name: {b.accountName}</p>
                <p>Account number: {b.accountNumber}</p>
                <p>Branch: {b.branch}</p>
              </div>
            ))
          ) : (
            <p className="text-[var(--color-muted)]">Ask the Won.lk team for the bank account details through Message to Won.</p>
          )}
          <p>2. Send the payment receipt and transaction details with Message to Won. Your balance is cleared once the Won.lk team confirms your payment.</p>
          {messageToWon}
        </div>
      </Modal>
    </section>
  );
}
