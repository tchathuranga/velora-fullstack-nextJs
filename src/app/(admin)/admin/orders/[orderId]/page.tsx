"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrderItemCard } from "@/components/admin/OrderItemCard";
import { OrderMessages } from "@/components/admin/OrderMessages";
import { OrderStatusBadge } from "@/components/admin/OrderStatusBadge";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { TrackingSteps } from "@/components/account/TrackingSteps";
import { CaseDetails, DeadlineNotice, DetailRows } from "@/components/cases/CaseBits";
import { Badge } from "@/components/ui/Badge";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { getErrorMessage, useGetAdminOrderQuery } from "@/Redux/api";

type Rows = [string, React.ReactNode][];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <h2 className="section-title mb-3">{title}</h2>
      {children}
    </section>
  );
}

/** Everything connected to one order, for investigating it. The list's filters stay in the address for the way back. */
function AdminOrderInner() {
  const { orderId } = useParams<{ orderId: string }>();
  const filters = useSearchParams();
  const { data, isLoading, error } = useGetAdminOrderQuery(decodeURIComponent(orderId), { refetchOnMountOrArgChange: true });

  const back = (
    <Link href={`/admin/orders${filters.size ? `?${filters}` : ""}`} className="link-blue inline-flex items-center gap-1.5 text-sm font-medium">
      <ArrowLeft size={14} /> Back to orders
    </Link>
  );
  if (isLoading) return <PageLoader />;
  if (!data) {
    return (
      <div className="container-page space-y-4 py-8">
        {back}
        <p className="card p-6 text-sm text-[var(--color-muted)]">{getErrorMessage(error, "This order couldn't be loaded.")}</p>
      </div>
    );
  }

  const { order, buyer, stores, lines, cases, adjustments, threads, history } = data;
  const storeName = (id: string) => stores.find((s) => s.id === id)?.storeName ?? "Store";
  const { billing } = order;

  return (
    <div className="container-page space-y-6 py-8">
      {back}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-900">{order.id}</h1>
        <OrderStatusBadge status={order.status} />
        <span className="text-sm text-[var(--color-muted)]">Placed {formatDateTime(order.createdAt)}</span>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Order total">
          <DetailRows
            rows={[
              ["Payment method", order.paymentMethod === "cod" ? "Cash on delivery" : "Bank transfer"],
              ["Products", formatCurrency(order.subtotal)],
              ["Shipping", order.deliveryCost > 0 ? formatCurrency(order.deliveryCost) : "Free"],
              ["Total", formatCurrency(order.total)],
            ]}
          />
        </Section>
        <Section title="Buyer">
          {buyer ? (
            <>
              <DetailRows
                rows={[
                  ["Username", buyer.username],
                  ["Name", buyer.name],
                  ["Email", <span key="e" className="break-all">{buyer.email}</span>],
                  [
                    "Account",
                    <Badge key="s" tone={buyer.status === "active" ? "success" : "danger"}>
                      {buyer.status === "active" ? "Active" : "Limited"}
                    </Badge>,
                  ],
                  ["Joined", formatDateTime(buyer.joinedAt)],
                ]}
              />
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
                <Link href={`/admin/orders?buyer=${buyer.id}&period=all`} className="link-blue">
                  All their orders ({buyer.orderCount})
                </Link>
                <Link href={`/admin/messages?buyer=${buyer.id}`} className="link-blue">
                  Message the buyer
                </Link>
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">This order has no buyer account.</p>
          )}
        </Section>
        <Section title="Delivery address">
          <DetailRows
            rows={[
              ["Name", billing.fullName],
              ["Address", [billing.street, billing.city, billing.province, billing.zipCode].filter(Boolean).join(", ")],
              ["Phone", [billing.phone1, billing.phone2].filter(Boolean).join(" / ")],
              ...(billing.email ? ([["Email", <span key="e" className="break-all">{billing.email}</span>]] as Rows) : []),
              ...(order.orderNote ? ([["Order note", <span key="n" className="whitespace-pre-wrap">{order.orderNote}</span>]] as Rows) : []),
            ]}
          />
        </Section>
      </div>

      <Section title={order.items.length === 1 ? "Item" : `Items (${order.items.length})`}>
        <div className="space-y-4">
          {order.items.map((item) => (
            <OrderItemCard key={item.id} item={item} line={lines.find((l) => l.itemId === item.id)} storeName={storeName(item.storeId)} />
          ))}
        </div>
      </Section>

      <Section title={stores.length === 1 ? "Seller" : `Sellers (${stores.length})`}>
        <div className="grid gap-6 md:grid-cols-2">
          {stores.map((s) => (
            <div key={s.id}>
              <DetailRows
                rows={[
                  ["Store", <Link key="l" href={`/store/${s.slug}`} className="link-blue">{s.storeName}</Link>],
                  ["Status", <StatusBadge key="s" status={s.status} />],
                  ["Seller", s.sellerName],
                  ["Business", s.businessName],
                  ["Telephone", s.telephone],
                  ["Email", <span key="e" className="break-all">{s.email}</span>],
                  ["Address", [s.address, s.city].filter(Boolean).join(", ")],
                ]}
              />
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium">
                <Link href={`/admin/orders?seller=${s.id}&period=all`} className="link-blue">
                  All their orders
                </Link>
                <Link href={`/admin/messages?store=${s.id}`} className="link-blue">
                  Message the seller
                </Link>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Cancellations, refunds and returns">
        {cases.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">No requests were made for this order.</p>
        ) : (
          <div className="space-y-4">
            {cases.map((c) => (
              <div key={c.id} className="space-y-3 rounded-lg border border-[var(--color-border)] p-4">
                <DeadlineNotice c={c} viewer="admin" />
                <CaseDetails c={c} viewer="admin" />
                <Link href={`/admin/cases?kind=${c.kind}&id=${c.id}`} className="link-blue inline-block text-sm font-medium">
                  Open {c.id}
                  {c.hasBankDetails && " (with the buyer's bank details)"}
                </Link>
              </div>
            ))}
          </div>
        )}
        {adjustments.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold text-slate-900">Seller balance corrections</h3>
            <ul className="space-y-1 text-sm text-slate-700">
              {adjustments.map((a) => (
                <li key={a.id}>
                  <span className="font-medium text-slate-900">{formatCurrency(a.amount)}</span> · {storeName(a.storeId)} · {a.caseId}
                  {a.note && ` · ${a.note}`} · {formatDateTime(a.createdAt)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title="Messages">
        <OrderMessages threads={threads} buyerName={order.buyerUsername} buyerId={buyer?.id} />
      </Section>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Section title="Delivery">
          <TrackingSteps order={order} />
        </Section>
        <div className="lg:col-span-2">
          <Section title="History">
            <ol className="divide-y divide-[var(--color-border)] text-sm">
              {history.map((h, i) => (
                <li key={i} className="grid gap-x-4 py-2 sm:grid-cols-[11rem_1fr]">
                  <span className="text-[var(--color-muted)]">{formatDateTime(h.at)}</span>
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-slate-900">{h.label}</span>
                    {h.by && <span className="text-[var(--color-muted)]"> by {h.by}</span>}
                    {h.detail && <span className="block text-slate-600">{h.detail}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </Section>
        </div>
      </div>
    </div>
  );
}

export default function AdminOrderPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <AdminOrderInner />
    </Suspense>
  );
}
