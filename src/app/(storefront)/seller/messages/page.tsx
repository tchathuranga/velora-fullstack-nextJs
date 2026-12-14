"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useUnreadMessages } from "@/lib/useUnreadMessages";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import { useGetConversationsQuery, useSendMessageMutation, useStartConversationMutation } from "@/Redux/api";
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
  const [startConversation] = useStartConversationMutation();
  const [orderConversationId, setOrderConversationId] = useState<string | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const requestedOrder = useRef<string | null>(null);
  const [startError, setStartError] = useState("");
  const { role, hydrated } = useAuth();
  const { data, isLoading } = useGetConversationsQuery(role === "seller" ? "seller" : skipToken, {
    pollingInterval: POLL_MS,
  });
  const [sendMessage] = useSendMessageMutation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { markSeen } = useUnreadMessages();

  useEffect(() => {
    if (!orderParam || role !== "seller" || requestedOrder.current === orderParam) return;
    requestedOrder.current = orderParam;
    startConversation({ orderId: orderParam })
      .unwrap()
      .then((created) => {
        setOrderConversationId(created.id);
        setSelectedId(created.id);
      })
      .catch((err) => setStartError(err?.data?.error ?? "Couldn't open a conversation for this order."));
  }, [orderParam, role, startConversation]);

  // A buyer who opened the chat but hasn't written yet isn't worth showing (unless the seller just opened it from an order).
  const conversations = (data ?? []).filter((c) => c.messages.length > 0 || c.id === orderConversationId);
  const active =
    conversations.find((c) => c.id === selectedId) ?? conversations.find((c) => c.id === conversationParam) ?? conversations[0] ?? null;
  const showContext = Boolean(orderParam) && !contextDismissed && active?.id === orderConversationId;
  const activeId = active?.id;
  const latest = active?.messages.at(-1)?.timestamp;

  useEffect(() => {
    if (activeId && latest) markSeen(activeId, latest);
  }, [activeId, latest, markSeen]);

  if (!hydrated || isLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-3xl font-bold text-slate-900">Message center</h1>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Buyers can start a conversation with your store — you can reply here.
      </p>
      <div className="card mt-6 grid grid-cols-1 sm:grid-cols-[16rem_1fr]">
        <ConversationList
          conversations={conversations.map((c) => ({
            id: c.id,
            name: c.buyerName,
            preview: lastPreview(c.messages.at(-1)),
          }))}
          activeId={active?.id ?? null}
          onSelect={setSelectedId}
        />
        {active ? (
          <ChatWindow
            title={active.buyerName}
            messages={active.messages}
            viewerRole="seller"
            onSend={async ({ text, images }) => {
              await sendMessage({ conversationId: active.id, text, images, ...(showContext ? { orderId: orderParam ?? undefined } : {}) }).unwrap();
            }}
            context={showContext ? { label: `Order ${orderParam}` } : undefined}
            onContextSent={() => setContextDismissed(true)}
            emptyHint="Write to the buyer about this order."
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
