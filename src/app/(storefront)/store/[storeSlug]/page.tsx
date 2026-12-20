"use client";

import { useState } from "react";
import Link from "next/link";
import { skipToken } from "@reduxjs/toolkit/query";
import { notFound, useParams } from "next/navigation";
import { Ban, CreditCard, MessageCircle, Package, Plus, RotateCcw, Palmtree } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { getStoreBySlug } from "@/lib/data/stores";
import { getProductsByStore } from "@/lib/data/products";
import { StoreHeader } from "@/components/store/StoreHeader";
import { ListingTab, StoreStats } from "@/components/store/StoreStats";
import { ProductGrid } from "@/components/product/ProductGrid";
import { PageLoader } from "@/components/ui/PageLoader";
import { formatDate } from "@/lib/utils";
import { useProducts } from "@/context/ProductsContext";
import { useStores } from "@/context/StoresContext";
import { SettleNegativeBalance } from "@/components/payments/SettleNegativeBalance";
import { getErrorMessage, useGetMyProductsQuery, useGetSellerPaymentsQuery, useSetVacationModeMutation } from "@/Redux/api";

export default function StoreOverviewPage() {
  const { storeSlug } = useParams<{ storeSlug: string }>();
  const { stores, loading: storesLoading } = useStores();
  const { products, loading: productsLoading } = useProducts();
  const { role, storeSlug: ownStoreSlug } = useAuth();
  const [tab, setTab] = useState<ListingTab>("active");
  const [setVacationMode, { isLoading: savingVacation }] = useSetVacationModeMutation();
  const [vacationError, setVacationError] = useState("");
  const isOwnStore = role === "seller" && ownStoreSlug === storeSlug;
  // The owner also sees their ended (Unsold) listings, which the public catalog hides.
  const { data: myProducts, isLoading: myLoading } = useGetMyProductsQuery(isOwnStore ? undefined : skipToken);
  const { data: payments } = useGetSellerPaymentsQuery(isOwnStore ? undefined : skipToken);

  if (storesLoading || productsLoading || (isOwnStore && myLoading)) return <PageLoader />;

  const store = getStoreBySlug(stores, storeSlug);
  if (!store) notFound();

  const isOwner = isOwnStore;
  const storeProducts = isOwner
    ? (myProducts ?? []).filter((p) => (tab === "active" ? p.status === "active" : p.status === "ended"))
    : getProductsByStore(products, store.id);

  return (
    <div className="container-page space-y-8 py-8">
      <StoreHeader store={store} />

      

      <section className="card p-6">
        <h2 className="section-title mb-3">About us</h2>
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-[var(--color-muted)]">Store Name</dt>
            <dd className="mt-1 text-sm text-slate-800">{store.storeName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-[var(--color-muted)]">Created Date</dt>
            <dd className="mt-1 text-sm text-slate-800">{formatDate(store.createdAt)}</dd>
          </div>
          <div className="sm:col-span-3">
            <dt className="text-xs font-medium uppercase tracking-wide text-[var(--color-muted)]">Store Description</dt>
            <dd className="mt-1 text-sm text-slate-800">{store.aboutStore}</dd>
          </div>
        </dl>
      </section>

      {!isOwner && store.vacationMode && (
        <p className="card border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-800">
          This seller is currently on vacation. Their products can&apos;t be bought right now, but you can still send them a message.
        </p>
      )}

      {isOwner && payments && <SettleNegativeBalance balance={payments.balance} bankAccounts={payments.adminBankAccounts} />}

      {isOwner && (
        <div className="card space-y-4 p-4">
          <div className="flex flex-wrap gap-2">
            <Link href="/seller/orders">
              <Button variant="outline">
                <Package size={18} /> Manage orders
              </Button>
            </Link>
            <Link href="/seller/cases?kind=cancel">
              <Button variant="outline">
                <Ban size={18} /> Manage Cancel Requests
              </Button>
            </Link>
            <Link href="/seller/cases?kind=return">
              <Button variant="outline">
                <RotateCcw size={18} /> Manage Return and Refund
              </Button>
            </Link>
            <Link href="/seller/payments">
              <Button variant="outline">
                <CreditCard size={18} /> Payment Overview
              </Button>
            </Link>
            <Link href="/seller/messages?support=1">
              <Button variant="outline">
                <MessageCircle size={18} /> Message to Won
              </Button>
            </Link>
          </div>
          <label className="flex flex-wrap items-center gap-3 border-t border-[var(--color-border)] pt-4">
            <Palmtree size={18} className="text-amber-600" />
            <span className="flex-1">
              <span className="block text-sm font-semibold text-slate-900">Vacation Mode</span>
              <span className="block text-xs text-[var(--color-muted)]">
                Hides your products from listings and search and stops purchases. Buyers can still message you. Your listings are kept.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="h-5 w-9 cursor-pointer accent-amber-600"
              checked={Boolean(store.vacationMode)}
              disabled={savingVacation}
              onChange={(e) => {
                setVacationError("");
                setVacationMode(e.target.checked)
                  .unwrap()
                  .catch((err) => setVacationError(getErrorMessage(err)));
              }}
            />
          </label>
          {store.vacationMode && <p className="text-sm font-medium text-amber-700">Your store is on vacation: buyers can&apos;t see or buy your products.</p>}
          {store.sellingLimited && (
            <p className="text-sm font-medium text-[var(--color-danger)]">
              Your selling is limited until your negative balance is settled. <Link href="/seller/payments" className="underline">Payment Overview</Link>
            </p>
          )}
          {vacationError && <p className="text-sm text-[var(--color-danger)]">{vacationError}</p>}
        </div>
      )}

      {/* The store's numbers (listings, orders, order amount) are for the seller only. */}
      {isOwner && <StoreStats stats={store.stats} selected={tab} onSelect={setTab} ordersHref="/seller/orders" />}

      <section>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="section-title">{isOwner && tab === "unsold" ? "Unsold (ended listings)" : "Products"}</h2>
          {isOwner && (
            <Link href="/seller/products/new">
              <Button variant="accent" size="lg" className="shadow-md hover:shadow-lg">
                <Plus size={20} strokeWidth={2.5} /> List a product
              </Button>
            </Link>
          )}
        </div>
        {isOwner && tab === "unsold" && storeProducts.length === 0 ? (
          <p className="card p-6 text-sm text-[var(--color-muted)]">
            You have no ended listings. Open a product and choose &quot;End Listing&quot; to move it here.
          </p>
        ) : (
          <ProductGrid products={storeProducts} editable={isOwner} />
        )}
      </section>
    </div>
  );
}
