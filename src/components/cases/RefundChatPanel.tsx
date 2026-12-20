"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { getErrorMessage, useCaseActionMutation, useConfirmItemReceivedMutation, useGetCasesQuery, useGetOrdersQuery } from "@/Redux/api";
import type { Order, OrderCase, OrderItem } from "@/types";

const POLL_MS = 15_000;
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** One missing package: where it stands, "I received the package" (asked twice, as it can't be undone) and the other option. */
function Row({ text, onReceived, children }: { text: React.ReactNode; onReceived: () => Promise<unknown>; children?: React.ReactNode }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const received = async () => {
    setError("");
    setBusy(true);
    try {
      await onReceived();
      setConfirming(false);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
      <p>{text}</p>
      <div className="flex flex-wrap gap-2">
        {children}
        <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
          I received the package
        </Button>
      </div>
      <Modal open={confirming} onClose={() => setConfirming(false)} title="I received the package">
        <p className="text-sm text-slate-700">This closes the matter: no refund can be requested for this item afterwards.</p>
        {error && <p className="mt-2 text-sm text-[var(--color-danger)]">{error}</p>}
        <div className="mt-4 flex gap-2">
          <Button disabled={busy} onClick={received}>
            Yes, I received it
          </Button>
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Go back
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CaseRow({ c }: { c: OrderCase }) {
  const [act, { isLoading }] = useCaseActionMutation();
  const [error, setError] = useState("");
  const carryOn = () => {
    setError("");
    act({ id: c.id, action: "continue" })
      .unwrap()
      .catch((err) => setError(getErrorMessage(err)));
  };

  return (
    <Row
      onReceived={() => act({ id: c.id, action: "received" }).unwrap()}
      text={
        <>
          <strong>
            Refund request {c.id} · {c.productTitle}.
          </strong>{" "}
          {c.status === "awaiting_buyer"
            ? `Please reply to the seller or choose an option${c.buyerDeadline ? ` by ${when(c.buyerDeadline)}` : ""}. If you don't, we will consider the package received.`
            : "Waiting for the seller."}
          {error && <span className="block text-[var(--color-danger)]">{error}</span>}
        </>
      }
    >
      {c.sellerMessaged && !c.buyerContinued && (
        <Button size="sm" disabled={isLoading} onClick={carryOn}>
          Continue the refund process
        </Button>
      )}
    </Row>
  );
}

function EnquiryRow({ order, item }: { order: Order; item: OrderItem }) {
  const router = useRouter();
  const [confirmReceived] = useConfirmItemReceivedMutation();
  const replyBy = item.enquiry?.replyBy;
  return (
    <Row
      onReceived={() => confirmReceived({ orderId: order.id, itemId: item.id }).unwrap()}
      text={
        <>
          <strong>
            Package not received: order {order.id} · {item.title}.
          </strong>{" "}
          {replyBy
            ? `The seller has answered. Please reply or choose an option by ${when(replyBy)}. If you don't, we will consider the package received.`
            : "If the seller can't solve this, you can still apply for a refund."}
        </>
      }
    >
      <Button size="sm" onClick={() => router.push(`/account/orders/${encodeURIComponent(order.id)}/items/${item.id}/return-refund?mode=apply`)}>
        Apply for a refund
      </Button>
    </Row>
  );
}

/** In the buyer's chat with a store: the options for each package from it that the buyer hasn't received. */
export function RefundChatPanel({ storeId }: { storeId: string }) {
  const { data: cases = [] } = useGetCasesQuery({ kind: "refund" }, { pollingInterval: POLL_MS });
  const { data: orders = [] } = useGetOrdersQuery(undefined, { pollingInterval: POLL_MS });
  const open = cases.filter((c) => c.storeId === storeId && (c.status === "open" || c.status === "awaiting_buyer"));
  const enquiries = orders.flatMap((order) =>
    order.items.filter((i) => i.storeId === storeId && i.enquiry && !i.cancelledAt && !i.receivedConfirmedAt).map((item) => ({ order, item })),
  );
  if (open.length === 0 && enquiries.length === 0) return null;
  return (
    <div className="max-h-48 shrink-0 overflow-y-auto">
      {open.map((c) => (
        <CaseRow key={c.id} c={c} />
      ))}
      {enquiries.map(({ order, item }) => (
        <EnquiryRow key={item.id} order={order} item={item} />
      ))}
    </div>
  );
}
