"use client";

import { use } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Mail, Phone, MessageCircle } from "lucide-react";
import { useGetOrderQuery, useGetSiteQuery } from "@/Redux/api";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";

export default function OrderConfirmationPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = use(params);
  const searchParams = useSearchParams();
  const { data: order, isLoading: orderLoading } = useGetOrderQuery(orderId);
  const { data: site, isLoading: siteLoading } = useGetSiteQuery();

  const method = order?.paymentMethod ?? searchParams.get("method") ?? "cod";

  if (orderLoading || siteLoading) return <PageLoader />;

  if (!order || !site) {
    return (
      <div className="container-page flex min-h-[50vh] flex-col items-center justify-center gap-4 py-16 text-center">
        <p className="text-slate-600">We couldn&apos;t find that order.</p>
        <Link href="/">
          <Button>Back to home</Button>
        </Link>
      </div>
    );
  }

  const { siteContact, adminBankAccounts } = site;

  return (
    <div className="container-page max-w-2xl py-12">
      <div className="card p-8 text-center">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-success-light)] text-[var(--color-success)]">
          <CheckCircle2 size={28} />
        </span>
        <h1 className="text-2xl font-bold text-slate-900">Your Order Has Been Successfully Received!</h1>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          Thank you for your order! Order ID: <span className="font-semibold text-slate-700">{order.id}</span>
        </p>

        {method === "cod" ? (
          <div className="mt-6 space-y-3 text-left">
            <p className="text-sm text-slate-600">
              We will prepare your order and hand it over to the delivery service as soon as possible.
            </p>
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <strong>Payment Method:</strong> Cash on Delivery
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-4 text-left text-sm text-slate-700">
            <h2 className="text-base font-semibold text-slate-900">Bank Transfer Instructions</h2>
            <p className="font-semibold text-slate-900">Dear Buyer,</p>
            <p>Thank you for placing your order with Won.lk!</p>
            <p>Please find our bank account details below:</p>
            {adminBankAccounts.length === 0 && (
              <p className="rounded-lg bg-slate-50 p-3 text-slate-600">
                Our bank details will be shared with you by our support team shortly.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {adminBankAccounts.map((bank) => (
                <div key={bank.label} className="rounded-lg border border-[var(--color-border)] p-4">
                  <p>
                    <strong>Account Name:</strong> {bank.accountName}
                  </p>
                  <p>
                    <strong>Account Number:</strong> {bank.accountNumber}
                  </p>
                  <p>
                    <strong>Bank Name:</strong> {bank.bankName}
                  </p>
                  <p>
                    <strong>Branch Name:</strong> {bank.branch}
                  </p>
                </div>
              ))}
            </div>
            <p>
              Please transfer the payment to the above bank account and use your <strong>Order ID ({order.id}) as the payment reference</strong>.
            </p>
            <p>
              After completing the payment, please click the <strong>&quot;Send Payment Details&quot;</strong> option and submit your payment receipt through
              our Admin Message Center.
            </p>
            <Link href={`/account/messages?support=1&order=${encodeURIComponent(order.id)}`} className="block">
              <Button fullWidth>Send Payment Details</Button>
            </Link>
            <p>Please note that if you do not complete the payment within 2 days, your order will be automatically cancelled.</p>
            <p>Thank you for shopping with Won.lk!</p>
            <p className="font-semibold text-slate-900">Won.lk Customer Support Team</p>
          </div>
        )}

        {(siteContact.email || siteContact.phone || siteContact.whatsapp) && (
          <div className="mt-6 space-y-2 rounded-lg bg-slate-50 p-4 text-left text-sm">
            {siteContact.email && (
              <p className="flex items-center gap-2 text-slate-700">
                <Mail size={16} className="text-[var(--color-muted)]" /> {siteContact.email}
              </p>
            )}
            {siteContact.phone && (
              <p className="flex items-center gap-2 text-slate-700">
                <Phone size={16} className="text-[var(--color-muted)]" /> {siteContact.phone}
              </p>
            )}
            {siteContact.whatsapp && (
              <p className="flex items-center gap-2 text-slate-700">
                <MessageCircle size={16} className="text-[var(--color-muted)]" /> {siteContact.whatsapp}
              </p>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-between rounded-lg border border-[var(--color-border)] p-4 text-sm">
          <span className="text-[var(--color-muted)]">Order total</span>
          <span className="font-bold text-slate-900">{formatCurrency(order.total)}</span>
        </div>

        <p className="mt-6 text-sm text-slate-600">Thank you for choosing won.lk!</p>

        <div className="mt-6 flex justify-center gap-3">
          <Link href="/account">
            <Button variant="outline">View my orders</Button>
          </Link>
          <Link href="/">
            <Button>Continue shopping</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
