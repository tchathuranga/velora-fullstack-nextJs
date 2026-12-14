"use client";

import { useState } from "react";
import Link from "next/link";
import { useGetSupportConversationsQuery, useSendSupportMessageMutation } from "@/Redux/api";
import { ChatWindow } from "@/components/messages/ChatWindow";
import { ConversationList } from "@/components/messages/ConversationList";
import { OrderDetailsModal } from "@/components/messages/OrderDetailsModal";
import { Button } from "@/components/ui/Button";
import { PageLoader } from "@/components/ui/PageLoader";

const POLL_MS = 15_000;

const lastPreview = (m: { text: string; images: string[] } | undefined) =>
  m ? m.text || (m.images.length ? "📷 Photo" : "") : "";

/** The admin message center: buyers' messages to the won.lk team, e.g. bank-transfer payment receipts. */
export default function AdminMessagesPage() {
  const { data: conversations = [], isLoading } = useGetSupportConversationsQuery(undefined, { pollingInterval: POLL_MS });
  const [sendMessage] = useSendSupportMessageMutation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  const active = conversations.find((c) => c.id === selectedId) ?? conversations[0] ?? null;
  // The orders this buyer has referred to in the thread, newest first, so payments can be checked against them.
  const orderIds = active ? [...new Set(active.messages.flatMap((m) => (m.order ? [m.order.id] : [])).reverse())] : [];

  if (isLoading) return <PageLoader />;

  return (
    <div className="container-page py-8">
      <h1 className="text-2xl font-bold text-slate-900">Message center</h1>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        Messages from buyers — such as bank-transfer payment receipts. Open the order to check it, then confirm the payment under Payments.
      </p>

      <div className="card mt-6 grid grid-cols-1 sm:grid-cols-[16rem_1fr]">
        <ConversationList
          conversations={conversations.map((c) => ({ id: c.id, name: c.buyerName, preview: lastPreview(c.messages.at(-1)) }))}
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
              title={active.buyerName}
              subtitle="Buyer"
              messages={active.messages}
              viewerRole="admin"
              inputPlaceholder="Reply to buyer (Write a message)"
              onSend={async ({ text, images }) => {
                await sendMessage({ conversationId: active.id, text, images }).unwrap();
              }}
            />
            {orderIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] px-5 py-3 text-sm">
                <span className="text-[var(--color-muted)]">Orders in this chat:</span>
                {orderIds.map((id) => (
                  <Button key={id} size="sm" variant="outline" onClick={() => setOrderId(id)}>
                    {id}
                  </Button>
                ))}
                <Link href="/admin/sellers/payments" className="ml-auto font-medium text-[var(--color-primary)] hover:underline">
                  Go to Payments
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-[32rem] items-center justify-center text-sm text-[var(--color-muted)]">No messages from buyers yet.</div>
        )}
      </div>

      {orderId && <OrderDetailsModal orderId={orderId} onClose={() => setOrderId(null)} />}
    </div>
  );
}
