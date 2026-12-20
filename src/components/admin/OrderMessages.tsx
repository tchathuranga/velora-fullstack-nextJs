import Link from "next/link";
import clsx from "clsx";
import { MessageBubble } from "@/components/messages/MessageBubble";
import { formatDateTime } from "@/lib/utils";
import type { AdminOrderThread } from "@/types";

/** The chats about an order, one after the other: buyer and seller, and each of them with won.lk. */
export function OrderMessages({ threads, buyerName, buyerId }: { threads: AdminOrderThread[]; buyerName: string; buyerId?: string }) {
  if (threads.length === 0) return <p className="text-sm text-[var(--color-muted)]">There are no messages about this order.</p>;

  return (
    <div className="space-y-6">
      {threads.map((t) => {
        const seller = t.storeName ?? "Seller";
        const senderName = { buyer: buyerName, seller, admin: "Won.lk" };
        const title =
          t.kind === "store" ? `${buyerName} (buyer) and ${seller} (seller)` : t.kind === "support" ? `Won.lk and ${buyerName} (buyer)` : `Won.lk and ${seller} (seller)`;
        const fullChat = t.kind === "support" && buyerId ? `?buyer=${buyerId}` : t.kind === "seller_support" ? `?store=${t.storeId}` : null;
        return (
          <div key={t.id}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
              {fullChat ? (
                <Link href={`/admin/messages${fullChat}`} className="link-blue text-sm font-medium">
                  Open the full chat
                </Link>
              ) : (
                <span className="text-xs text-[var(--color-muted)]">Since the order was placed</span>
              )}
            </div>
            <div className="max-h-96 space-y-3 overflow-y-auto rounded-lg border border-[var(--color-border)] p-4">
              {t.messages.map((m) => {
                const own = m.sender === (t.kind === "store" ? "buyer" : "admin");
                return (
                  <div key={m.id}>
                    <p className={clsx("mb-0.5 text-xs text-[var(--color-muted)]", own && "text-right")}>
                      {senderName[m.sender]} · {formatDateTime(m.timestamp)}
                      {m.caseId && ` · ${m.caseId}`}
                    </p>
                    <MessageBubble message={m} own={own} viewerRole="admin" />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
