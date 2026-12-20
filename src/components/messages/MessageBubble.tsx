import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Package } from "lucide-react";
import { Message } from "@/types";
import { OrderDetailsModal } from "@/components/messages/OrderDetailsModal";

export function MessageBubble({ message, own, viewerRole }: { message: Message; own: boolean; viewerRole: "buyer" | "seller" | "admin" }) {
  const [orderOpen, setOrderOpen] = useState(false);
  const time = new Date(message.timestamp).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const { product, order, images } = message;

  return (
    <div className={clsx("flex", own ? "justify-end" : "justify-start")}>
      <div className={clsx("max-w-[75%] rounded-2xl px-4 py-2 text-sm", own ? "bg-[var(--color-primary)] text-white" : "bg-slate-100 text-slate-800")}>
        {(product || order) && (
          <div className="mb-2 space-y-1.5">
            {product && (
              <Link
                href={`/product/${product.slug}`}
                className="flex items-center gap-2 rounded-lg bg-white p-2 text-slate-800 shadow-sm hover:bg-slate-50"
              >
                {product.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.image} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-400">
                    <Package size={16} />
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block text-[10px] uppercase tracking-wide text-slate-400">Listing</span>
                  <span className="block truncate text-xs font-medium">{product.title}</span>
                </span>
              </Link>
            )}
            {order && (
              <div className="flex items-center justify-between gap-3 rounded-lg bg-white px-2 py-1.5 text-xs font-medium text-slate-800 shadow-sm">
                <span>
                  <span className="text-[10px] uppercase tracking-wide text-slate-400">Order</span> {order.id}
                </span>
                {viewerRole === "seller" ? (
                  <Link href={`/seller/orders/${order.id}`} className="font-semibold text-[var(--color-primary)] hover:underline">
                    See order details
                  </Link>
                ) : (
                  <button type="button" onClick={() => setOrderOpen(true)} className="font-semibold text-[var(--color-primary)] hover:underline">
                    See order details
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {images.length > 0 && (
          <div className={clsx("mb-1 grid gap-1.5", images.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
            {images.map((src) => (
              <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt="Shared photo" className="max-h-56 w-full rounded-lg object-cover" />
              </a>
            ))}
          </div>
        )}

        {message.sender === "admin" && viewerRole !== "admin" && (
          <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-primary)]">From Won.lk</p>
        )}
        {message.text && <p className="whitespace-pre-wrap break-words">{message.text}</p>}
        {message.action && (
          <Link
            href={message.action.href}
            className={clsx(
              "mt-2 inline-block rounded-lg px-3 py-1.5 text-xs font-semibold",
              own ? "bg-white text-[var(--color-primary)]" : "bg-[var(--color-primary)] text-white hover:opacity-90",
            )}
          >
            {message.action.label}
          </Link>
        )}
        <p className={clsx("mt-1 text-[10px]", own ? "text-white/70" : "text-slate-400")}>{time}</p>
      </div>
      {order && orderOpen && <OrderDetailsModal orderId={order.id} onClose={() => setOrderOpen(false)} />}
    </div>
  );
}
