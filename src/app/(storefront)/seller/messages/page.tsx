"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useUnreadMessages } from "@/lib/useUnreadMessages";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import {
  useGetConversationsQuery,
  useGetSupportConversationsQuery,
  useOpenSupportConversationMutation,
  useSendMessageMutation,
  useSendSupportMessageMutation,
  useStartConversationMutation,
} from "@/Redux/api";
import { ConversationList } from "@/components/messages/ConversationList";
import { ChatWindow } from "@/components/messages/ChatWindow";
import { PageLoader } from "@/components/ui/PageLoader";

const POLL_MS = 15_000;

const lastPreview = (m: { text: string; images: string[] } | undefined) =>
  m ? m.text || (m.images.length ? "📷 Photo" : "") : "";

function SellerMessages() {
  const searchParams = useSearchParams();
  const conversationParam = searchParams.get("c");
  // "Contact buyer" on an order: open the conversation with that order's buyer and attach the order to the next message.
  const orderParam = searchParams.get("order");
  // "Message to Won": the store's thread with the won.lk team (payment receipts, questions); also where won.lk writes.
  const supportParam = searchParams.get("support") === "1";
  const [startConversation] = useStartConversationMutation();
  const [openSupport] = useOpenSupportConversationMutation();
  const [orderConversationId, setOrderConversationId] = useState<string | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const requestedOrder = useRef<string | null>(null);
  const requestedSupport = useRef(false);
  const [startError, setStartError] = useState("");
  const { role, hydrated } = useAuth();
  const seller = role === "seller";
  const { data, isLoading } = useGetConversationsQuery(seller ? "seller" : skipToken, { pollingInterval: POLL_MS });
  const { data: support = [], isLoading: supportLoading } = useGetSupportConversationsQuery(seller ? "seller" : skipToken, {
    pollingInterval: POLL_MS,
  });
  const [sendMessage] = useSendMessageMutation();
  const [sendSupportMessage] = useSendSupportMessageMutation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { markSeen } = useUnreadMessages();

  useEffect(() => {
    if (!orderParam || supportParam || !seller || requestedOrder.current === orderParam) return;
    requestedOrder.current = orderParam;
    startConversation({ orderId: orderParam })
      .unwrap()
      .then((created) => {
        setOrderConversationId(created.id);
        setSelectedId(created.id);
      })
      .catch((err) => setStartError(err?.data?.error ?? "Couldn't open a conversation for this order."));
  }, [orderParam, supportParam, seller, startConversation]);

  useEffect(() => {
    if (!supportParam || !seller || supportLoading || requestedSupport.current) return;
    requestedSupport.current = true;
    if (support.length > 0) return;
    openSupport("seller")
      .unwrap()
      .then((created) => setSelectedId(created.id))
      .catch(() => {});
  }, [supportParam, seller, supportLoading, support, openSupport]);

  // A buyer who opened the chat but hasn't written yet isn't worth showing (unless the seller just opened it from an order).
  const conversations = useMemo(
    () => [...support, ...(data ?? []).filter((c) => c.messages.length > 0 || c.id === orderConversationId)],
    [support, data, orderConversationId],
  );
  const active =
    conversations.find((c) => c.id === selectedId) ??
    conversations.find((c) => c.id === conversationParam) ??
    (supportParam ? conversations.find((c) => c.support) : undefined) ??
    conversations.find((c) => c.id === orderConversationId) ??
    conversations[0] ??
    null;
  const showContext = Boolean(orderParam) && !contextDismissed && (active?.support ? supportParam : active?.id === orderConversationId);
  const activeId = active?.id;
  const latest = active?.messages.at(-1)?.timestamp;

  useEffect(() => {
    if (activeId && latest) markSeen(activeId, latest);
  }, [activeId, latest, markSeen]);

  if (!hydrated || isLoading || supportLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-3xl font-bold text-slate-900">Message center</h1>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Buyers can start a conversation with your store — you can reply here. Use Won.lk Support to message the won.lk team.
      </p>
      <div className="card mt-6 grid grid-cols-1 sm:grid-cols-[16rem_1fr]">
        <ConversationList
          conversations={[
            ...(support.length === 0 ? [{ id: "__support", name: "Won.lk Support", preview: "Message to Won" }] : []),
            ...conversations.map((c) => ({
              id: c.id,
              name: c.support ? "Won.lk Support" : c.buyerName,
              preview: lastPreview(c.messages.at(-1)) || (c.support ? "Message to Won" : ""),
            })),
          ]}
          activeId={active?.id ?? null}
          onSelect={(id) => {
            if (id !== "__support") return setSelectedId(id);
            openSupport("seller")
              .unwrap()
              .then((created) => setSelectedId(created.id))
              .catch(() => {});
          }}
        />
        {active ? (
          <ChatWindow
            key={active.id}
            title={active.support ? "Won.lk Support" : active.buyerName}
            subtitle={active.support ? "Message to Won: send payment receipts or questions to the won.lk team." : undefined}
            messages={active.messages}
            viewerRole="seller"
            onSend={async ({ text, images }) => {
              const order = showContext ? { orderId: orderParam ?? undefined } : {};
              if (active.support) {
                await sendSupportMessage({ conversationId: active.id, text, images, ...order }).unwrap();
                return;
              }
              await sendMessage({ conversationId: active.id, text, images, ...order }).unwrap();
            }}
            context={showContext ? { label: `Order ${orderParam}` } : undefined}
            onContextSent={() => setContextDismissed(true)}
            inputPlaceholder={active.support ? "Write a message to Won.lk" : undefined}
            emptyHint={active.support ? "Write to the won.lk team, e.g. attach the receipt for settling a negative balance." : "Write to the buyer about this order."}
          />
        ) : (
          <div className="flex h-[32rem] items-center justify-center text-sm text-[var(--color-muted)]">
            {startError || "No conversations yet — buyers who message your store will appear here."}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SellerMessagesPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <SellerMessages />
    </Suspense>
  );
}
