"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, BellOff, Store as StoreIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { getErrorMessage, useGetFollowedStoresQuery, useSetFollowMutation } from "@/Redux/api";
import type { FollowedStore } from "@/types";

/** Every store the buyer follows, with its new-listing notifications switch and "Unfollow" in one place. */
export function FollowedStoresCard() {
  const { data: stores = [], isLoading, error } = useGetFollowedStoresQuery(undefined, { refetchOnMountOrArgChange: true });

  return (
    <section className="card p-5">
      <h2 className="section-title mb-2">Followed stores</h2>
      {isLoading ? (
        <p className="py-4 text-sm text-[var(--color-muted)]">Loading…</p>
      ) : error ? (
        <p className="py-4 text-sm text-[var(--color-danger)]">{getErrorMessage(error)}</p>
      ) : stores.length === 0 ? (
        <p className="py-4 text-sm text-[var(--color-muted)]">
          You don&apos;t follow any stores yet. Press Follow on a store&apos;s page to hear about its new products.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)]">
          {stores.map((store) => (
            <FollowedStoreRow key={store.storeId} store={store} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FollowedStoreRow({ store }: { store: FollowedStore }) {
  const [setFollow, { isLoading }] = useSetFollowMutation();
  const [actionError, setActionError] = useState("");

  const change = (update: { follow?: boolean; notify?: boolean }) => {
    setActionError("");
    setFollow({ slug: store.slug, ...update })
      .unwrap()
      .catch((err) => setActionError(getErrorMessage(err)));
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-slate-400">
        {store.profileImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={store.profileImage} alt="" className="h-full w-full object-cover" />
        ) : (
          <StoreIcon size={18} />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <Link href={`/store/${store.slug}`} className="block truncate text-sm font-medium text-slate-800 hover:text-[var(--color-primary)]">
          {store.storeName}
        </Link>
        {store.vacationMode && <p className="text-xs font-medium text-amber-700">This seller is currently on vacation.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          role="switch"
          aria-checked={store.notify}
          aria-label={`Notifications from ${store.storeName}`}
          disabled={isLoading}
          onClick={() => change({ notify: !store.notify })}
        >
          {store.notify ? <Bell size={16} /> : <BellOff size={16} />}
          {store.notify ? "Notifications on" : "Notifications off"}
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Unfollow ${store.storeName}`} disabled={isLoading} onClick={() => change({ follow: false })}>
          Unfollow
        </Button>
      </div>
      {actionError && <p className="w-full text-xs text-[var(--color-danger)]">{actionError}</p>}
    </li>
  );
}
