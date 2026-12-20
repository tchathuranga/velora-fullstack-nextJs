"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { useAdminOpenThreadMutation, useGetSupportConversationsQuery, useSendSupportMessageMutation } from "@/Redux/api";
import { ChatWindow } from "@/components/messages/ChatWindow";
import { ConversationList } from "@/components/messages/ConversationList";
import { OrderDetailsModal } from "@/components/messages/OrderDetailsModal";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";
import type { Conversation } from "@/types";

const POLL_MS = 15_000;

const lastPreview = (m: { text: string; images: string[] } | undefined) =>
  m ? m.text || (m.images.length ? "📷 Photo" : "") : "";

/**
 * The admin message center, in two tabs:
 *  - Buyer messages (by username): e.g. bank-transfer payment receipts, refund questions;
 *  - Seller messages (by store name): "Message to Won", e.g. receipts for settling a negative balance.
 * ?buyer=<userId> / ?store=<storeId> opens (or starts) the thread with that buyer / store.
 */
function AdminMessagesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const buyerParam = params.get("buyer");
  const storeParam = params.get("store");
  const tab: "buyer" | "seller" = params.get("tab") === "seller" || storeParam ? "seller" : "buyer";
  const { data: all = [], isLoading } = useGetSupportConversationsQuery(undefined, { pollingInterval: POLL_MS });
  const [sendMessage] = useSendSupportMessageMutation();
  const [openThread] = useAdminOpenThreadMutation();
  const [opened, setOpened] = useState<Conversation | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(params.get("c"));
  const [orderId, setOrderId] = useState<string | null>(null);
  // A notification opened while this page is already showing only changes the address, so follow it to its thread.
  const threadParam = params.get("c");
  const [followedParam, setFollowedParam] = useState(threadParam);
  if (threadParam !== followedParam) {
    setFollowedParam(threadParam);
    if (threadParam) setSelectedId(threadParam);
  }
  const requested = useRef<string | null>(null);

  useEffect(() => {
    const key = buyerParam ? `b:${buyerParam}` : storeParam ? `s:${storeParam}` : null;
    if (!key || requested.current === key) return;
    requested.current = key;
    openThread(buyerParam ? { buyerId: buyerParam } : { storeId: storeParam! })
      .unwrap()
      .then((c) => {
        setOpened(c);
        setSelectedId(c.id);
      })
      .catch(() => {});
  }, [buyerParam, storeParam, openThread]);

  // A thread just opened by the admin has no messages yet, so the list doesn't include it until the first one is sent.
  const merged = opened && !all.some((c) => c.id === opened.id) ? [opened, ...all] : all;
  const conversations = merged.filter((c) => (c.party ?? "buyer") === tab);
  const active = conversations.find((c) => c.id === selectedId) ?? conversations[0] ?? null;
  // The orders referred to in the thread, newest first, so payments can be checked against them.
  const orderIds = active ? [...new Set(active.messages.flatMap((m) => (m.order ? [m.order.id] : [])).reverse())] : [];
  const nameOf = (c: Conversation) => (c.party === "seller" ? (c.sellerStoreName ?? c.buyerName) : c.buyerName);

  if (isLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-2xl font-bold text-slate-900">Message center</h1>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Messages from buyers (such as bank-transfer payment receipts) and from sellers (Message to Won). Won.lk&apos;s automatic messages appear
        here too.
      </p>

      <div className="mt-4 flex gap-2">
        {(["buyer", "seller"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setSelectedId(null);
              router.replace(`/admin/messages?tab=${t}`);
            }}
            className={clsx(
              "rounded-full px-4 py-1.5 text-sm font-medium",
              tab === t ? "bg-[var(--color-primary)] text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200",
            )}
          >
            {t === "buyer" ? "Buyer messages" : "Seller messages"}
          </button>
        ))}
      </div>

      <div className="card mt-4 grid grid-cols-1 sm:grid-cols-[16rem_1fr]">
        <ConversationList
          conversations={conversations.map((c) => ({ id: c.id, name: nameOf(c), preview: lastPreview(c.messages.at(-1)) }))}
          activeId={active?.id ?? null}
          onSelect={(id) => {
            setSelectedId(id);
            setOrderId(null);
          }}
        />
        {active ? (
          <div>
            <ChatWindow
              key={active.id}
              title={nameOf(active)}
              subtitle={tab === "seller" ? `Seller · ${active.buyerName}` : "Buyer"}
              messages={active.messages}
              viewerRole="admin"
              inputPlaceholder={tab === "seller" ? "Write a message to seller" : "Write a message to buyer"}
              onSend={async ({ text, images }) => {
                await sendMessage({ conversationId: active.id, text, images }).unwrap();
              }}
            />
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] px-5 py-3 text-sm">
              {orderIds.length > 0 && <span className="text-[var(--color-muted)]">Orders in this chat:</span>}
              {orderIds.map((id) => (
                <Button key={id} size="sm" variant="outline" onClick={() => setOrderId(id)}>
                  {id}
                </Button>
              ))}
              <Link href="/admin/sellers/payments" className="ml-auto font-medium text-[var(--color-primary)] hover:underline">
                Go to Payments
              </Link>
            </div>
          </div>
        ) : (
          <div className="flex h-[32rem] items-center justify-center text-sm text-[var(--color-muted)]">
            {tab === "seller" ? "No messages from sellers yet." : "No messages from buyers yet."}
          </div>
        )}
      </div>

      {orderId && <OrderDetailsModal orderId={orderId} onClose={() => setOrderId(null)} />}
    </div>
  );
}

export default function AdminMessagesPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <AdminMessagesInner />
    </Suspense>
  );
}
