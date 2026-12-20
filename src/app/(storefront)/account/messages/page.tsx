"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { LogIn } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useUnreadMessages } from "@/lib/useUnreadMessages";
import {
  useGetConversationsQuery,
  useGetSupportConversationsQuery,
  useOpenSupportConversationMutation,
  useSendMessageMutation,
  useSendSupportMessageMutation,
  useStartConversationMutation,
} from "@/Redux/api";
import { useProducts } from "@/context/ProductsContext";
import { RefundChatPanel } from "@/components/cases/RefundChatPanel";
import { ConversationList } from "@/components/messages/ConversationList";
import { ChatWindow } from "@/components/messages/ChatWindow";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";

const POLL_MS = 15_000;

const lastPreview = (m: { text: string; images: string[] } | undefined) =>
  m ? m.text || (m.images.length ? "📷 Photo" : "") : undefined;

function BuyerMessagesInner() {
  const searchParams = useSearchParams();
  const storeParam = searchParams.get("store");
  const conversationParam = searchParams.get("c");
  const productParam = searchParams.get("product");
  const orderParam = searchParams.get("order");
  // "Send Payment Details" lands here with ?support=1&order=ORD-…: the chat with the won.lk admin team.
  const supportParam = searchParams.get("support") === "1";
  const { products } = useProducts();
  // The listing / order the buyer came from ("Contact seller", "Message seller"): attached to their next message.
  const [contextDismissed, setContextDismissed] = useState(false);
  const { data: storeConversations = [], isLoading } = useGetConversationsQuery("buyer", { pollingInterval: POLL_MS });
  const { data: supportConversations = [], isLoading: supportLoading } = useGetSupportConversationsQuery(undefined, { pollingInterval: POLL_MS });
  const [startConversation] = useStartConversationMutation();
  const [openSupport] = useOpenSupportConversationMutation();
  const [sendMessage] = useSendMessageMutation();
  const [sendSupportMessage] = useSendSupportMessageMutation();
  const { username } = useAuth();
  const requestedSupport = useRef(false);
  // The support thread (if the buyer has one) is pinned above their store conversations.
  const conversations = useMemo(() => [...supportConversations, ...storeConversations], [supportConversations, storeConversations]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const requestedStore = useRef<string | null>(null);
  const { markSeen } = useUnreadMessages();

  // Arriving via "Send Payment Details": make sure the support thread exists and show it.
  useEffect(() => {
    if (!supportParam || supportLoading || requestedSupport.current) return;
    requestedSupport.current = true;
    if (supportConversations.length > 0) return; // already there: `active` below picks it
    openSupport()
      .unwrap()
      .then((created) => setSelectedId(created.id))
      .catch(() => {});
  }, [supportParam, supportLoading, supportConversations, openSupport]);

  // Arriving via "Contact seller": create the conversation with that store if it doesn't exist yet.
  useEffect(() => {
    if (!storeParam || isLoading || requestedStore.current === storeParam) return;
    requestedStore.current = storeParam;
    if (conversations.some((c) => c.storeId === storeParam)) return;
    startConversation({ storeId: storeParam })
      .unwrap()
      .then((created) => setSelectedId(created.id))
      .catch(() => {});
  }, [storeParam, isLoading, conversations, startConversation]);

  const active =
    conversations.find((c) => c.id === selectedId) ??
    conversations.find((c) => c.id === conversationParam) ??
    (supportParam ? conversations.find((c) => c.support) : undefined) ??
    (storeParam ? conversations.find((c) => c.storeId === storeParam) : conversations[0]) ??
    null;
  const contextProduct = productParam ? products.find((p) => p.id === productParam) : undefined;
  const contextLabel = [contextProduct?.title ?? (productParam ? "this listing" : null), orderParam ? `Order ${orderParam}` : null]
    .filter(Boolean)
    .join(" · ");
  const showContext =
    !contextDismissed && Boolean(contextLabel) && (active?.support ? supportParam : Boolean(storeParam) && active?.storeId === storeParam);
  const activeId = active?.id;
  const latest = active?.messages.at(-1)?.timestamp;

  useEffect(() => {
    if (activeId && latest) markSeen(activeId, latest);
  }, [activeId, latest, markSeen]);

  if (isLoading || supportLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-3xl font-bold text-slate-900">Messages</h1>
      <div className="card mt-6 grid grid-cols-1 sm:grid-cols-[16rem_1fr]">
        <ConversationList
          conversations={conversations.map((c) => ({
            id: c.id,
            name: c.support ? "Won.lk Support" : c.storeName,
            preview: lastPreview(c.messages.at(-1)) ?? "Start the conversation",
          }))}
          activeId={active?.id ?? null}
          onSelect={setSelectedId}
        />
        {active ? (
          <ChatWindow
            key={active.id}
            title={active.support ? "Won.lk Support" : active.storeName}
            subtitle={active.support ? "Messages from Won.lk. Send your payment receipt and transaction details to our team here." : undefined}
            notice={!active.support && active.storeOnVacation ? "This seller is currently on vacation." : undefined}
            panel={active.support ? undefined : <RefundChatPanel storeId={active.storeId} />}
            messages={active.messages}
            viewerRole="buyer"
            onSend={async ({ text, images }) => {
              if (active.support) {
                await sendSupportMessage({
                  conversationId: active.id,
                  text,
                  images,
                  ...(showContext ? { orderId: orderParam ?? undefined } : {}),
                }).unwrap();
                return;
              }
              await sendMessage({
                conversationId: active.id,
                text,
                images,
                ...(showContext ? { productId: productParam ?? undefined, orderId: orderParam ?? undefined } : {}),
              }).unwrap();
            }}
            context={showContext ? { label: contextLabel } : undefined}
            onContextSent={() => setContextDismissed(true)}
            initialDraft={active.support && supportParam && orderParam ? `Hi, I'm ${username}. Payment details for order ${orderParam}: ` : ""}
            inputPlaceholder={active.support ? "Write your payment details (reference number, date, amount)" : undefined}
            emptyHint={active.support ? "Attach your payment receipt and send your transaction details here." : "Say hello to get the conversation started."}
          />
        ) : (
          <div className="flex h-[32rem] items-center justify-center text-sm text-[var(--color-muted)]">
            Select a store to view your conversation, or contact a seller from a product page to start
            a new one.
          </div>
        )}
      </div>
    </div>
  );
}

export default function BuyerMessagesPage() {
  const { role, hydrated } = useAuth();

  if (!hydrated) return <PageLoader />;

  if (role !== "buyer") {
    return (
      <div className="container-page flex min-h-[50vh] flex-col items-center justify-center gap-4 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
          <LogIn size={26} />
        </span>
        <p className="text-slate-600">Log in as a buyer to see your messages.</p>
        <Link href="/login">
          <Button>Log in</Button>
        </Link>
      </div>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <BuyerMessagesInner />
    </Suspense>
  );
}
