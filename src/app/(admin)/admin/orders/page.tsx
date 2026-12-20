"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { FilterPicker } from "@/components/admin/FilterPicker";
import { OrderStatusBadge } from "@/components/admin/OrderStatusBadge";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PageLoader } from "@/components/ui/PageLoader";
import { Select } from "@/components/ui/Select";
import { addDays, todayInColombo } from "@/lib/shipping";
import { formatCurrency, formatDateTime, statusLabel } from "@/lib/utils";
import { getErrorMessage, useGetAdminBuyersQuery, useGetAdminOrdersQuery, useGetAdminStoresQuery } from "@/Redux/api";
import type { OrderStatus } from "@/types";

const PAGE_SIZE = 25;
const STATUSES: OrderStatus[] = ["processing", "shipped", "delivered", "cancelled"];

type Period = "month" | "last_month" | "all" | "custom";
const PERIODS: { key: Period; label: string }[] = [
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "all", label: "All dates" },
  { key: "custom", label: "Choose dates" },
];

const firstOfMonth = (date: string) => `${date.slice(0, 7)}-01`;

/** The first and last day of the period, in Sri Lanka time. */
function periodDates(period: Period): { from: string; to: string } {
  const thisMonth = firstOfMonth(todayInColombo());
  if (period === "month") return { from: thisMonth, to: addDays(firstOfMonth(addDays(thisMonth, 31)), -1) };
  if (period === "last_month") {
    const end = addDays(thisMonth, -1);
    return { from: firstOfMonth(end), to: end };
  }
  return { from: "", to: "" };
}

/**
 * Every order. The filters live in the address, so going back from an order keeps them. It opens on the current month; a
 * search looks at all dates unless a period was chosen, so an older order is found by its id.
 */
function AdminOrdersInner() {
  const params = useSearchParams();
  const router = useRouter();
  const q = params.get("q") ?? "";
  const buyerId = params.get("buyer") ?? "";
  const storeId = params.get("seller") ?? "";
  const status = STATUSES.find((s) => s === params.get("status"));
  const period = PERIODS.find((p) => p.key === params.get("period"))?.key ?? (q ? "all" : "month");
  const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1);
  const { from, to } = period === "custom" ? { from: params.get("from") ?? "", to: params.get("to") ?? "" } : periodDates(period);

  // `data` keeps the previous rows (dimmed) while other filters load.
  const { data, isFetching, error } = useGetAdminOrdersQuery(
    { q, from, to, buyerId, storeId, status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    { refetchOnMountOrArgChange: true },
  );
  const { data: stores = [] } = useGetAdminStoresQuery();
  const { data: buyers = [] } = useGetAdminBuyersQuery();

  const go = (next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params);
    sp.delete("page");
    for (const [k, v] of Object.entries(next)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    router.replace(`/admin/orders?${sp}`, { scroll: false });
  };

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const orderHref = (id: string) => `/admin/orders/${encodeURIComponent(id)}${params.size ? `?${params}` : ""}`;

  return (
    <div className="container-page space-y-6 py-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Orders</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Find an order and open it to see everything connected to it. Dates are in Sri Lanka time.
        </p>
      </div>

      <section className="card space-y-4 p-5">
        <form
          role="search"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
          }}
        >
          <div className="min-w-60 flex-1">
            <Input
              key={q}
              name="q"
              type="search"
              label="Search"
              maxLength={100}
              defaultValue={q}
              placeholder="Order ID, buyer, seller, product, phone, email, tracking number or request ID"
            />
          </div>
          <Button type="submit">Search</Button>
          {params.size > 0 && (
            <Button type="button" variant="outline" onClick={() => router.replace("/admin/orders", { scroll: false })}>
              Clear all
            </Button>
          )}
        </form>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            name="period"
            label="Dates"
            value={period}
            onChange={(e) => {
              const next = e.target.value as Period;
              // Choosing dates starts from the ones being shown.
              go({ period: next, from: next === "custom" ? from : null, to: next === "custom" ? to : null });
            }}
          >
            {PERIODS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </Select>
          <FilterPicker
            id="seller-filter"
            label="Seller"
            placeholder="All sellers"
            options={stores.map((s) => ({ id: s.id, name: s.storeName, hint: `${s.fullName} · ${s.email}` }))}
            value={storeId}
            onChange={(id) => go({ seller: id })}
          />
          <FilterPicker
            id="buyer-filter"
            label="Buyer"
            placeholder="All buyers"
            options={buyers.map((b) => ({ id: b.id, name: b.username, hint: `${b.name} · ${b.email}` }))}
            value={buyerId}
            onChange={(id) => go({ buyer: id })}
          />
          <Select name="status" label="Status" value={status ?? ""} onChange={(e) => go({ status: e.target.value })}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </Select>
          {period === "custom" && (
            <>
              <Input name="from" type="date" label="From" value={from} max={to || undefined} onChange={(e) => go({ from: e.target.value })} />
              <Input name="to" type="date" label="To" value={to} min={from || undefined} onChange={(e) => go({ to: e.target.value })} />
            </>
          )}
        </div>
      </section>

      {error ? (
        <p className="rounded-lg bg-[var(--color-danger-light)] p-3 text-sm text-[var(--color-danger)]">{getErrorMessage(error)}</p>
      ) : !data ? (
        <PageLoader />
      ) : data.total === 0 ? (
        <div className="card space-y-3 p-6 text-sm text-[var(--color-muted)]">
          <p>{isFetching ? "Loading orders…" : period === "all" ? "No orders match." : "No orders match in these dates."}</p>
          {!isFetching && period !== "all" && (
            <Button size="sm" variant="outline" onClick={() => go({ period: "all", from: null, to: null })}>
              Look at all dates
            </Button>
          )}
        </div>
      ) : (
        <div className={clsx("space-y-3 transition-opacity", isFetching && "opacity-60")}>
          <p className="text-sm text-[var(--color-muted)]" aria-live="polite">
            {data.total.toLocaleString("en-US")} {data.total === 1 ? "order" : "orders"}
          </p>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                <tr>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Buyer</th>
                  <th className="px-4 py-3">Seller</th>
                  <th className="px-4 py-3">Items</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.items.map((o) => (
                  <tr key={o.id} onClick={() => router.push(orderHref(o.id))} className="cursor-pointer align-top hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link href={orderHref(o.id)} onClick={(e) => e.stopPropagation()} className="link-blue font-semibold">
                        {o.id}
                      </Link>
                      <span className="block text-xs text-[var(--color-muted)]">{formatDateTime(o.createdAt)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-800">{o.buyerUsername}</span>
                      <span className="block text-xs text-[var(--color-muted)]">{o.buyerName}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-800">{o.stores.map((s) => s.name).join(", ")}</td>
                    <td className="max-w-72 px-4 py-3 text-slate-800">
                      <span className="line-clamp-2">{o.items.map((i) => `${i.title}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`).join(", ")}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <span className="font-medium text-slate-900">{formatCurrency(o.total)}</span>
                      <span className="block text-xs text-[var(--color-muted)]">{o.paymentMethod === "cod" ? "Cash on delivery" : "Bank transfer"}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="flex flex-wrap gap-1">
                        <OrderStatusBadge status={o.status} />
                        {o.awaitingPayment && <Badge tone="warning">Awaiting payment</Badge>}
                        {o.openCases > 0 && <Badge tone="danger">Open request</Badge>}
                        {o.reported && <Badge tone="danger">Reported</Badge>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(pages > 1 || page > 1) && (
            <div className="flex items-center justify-end gap-3 text-sm text-[var(--color-muted)]">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => go({ page: String(Math.min(page - 1, pages)) })}>
                Previous
              </Button>
              <span>
                Page {page} of {pages}
              </span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => go({ page: String(page + 1) })}>
                Next
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminOrdersPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <AdminOrdersInner />
    </Suspense>
  );
}
