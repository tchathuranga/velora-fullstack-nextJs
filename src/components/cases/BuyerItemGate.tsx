"use client";

import Link from "next/link";
import { skipToken } from "@reduxjs/toolkit/query";
import { useAuth } from "@/context/AuthContext";
import { useGetOrderQuery } from "@/Redux/api";
import { PageLoader } from "@/components/ui/PageLoader";
import type { Order, OrderItem } from "@/types";

/** Loads the buyer's order line for the cancel / return / refund pages, or explains why it can't be shown. */
export function BuyerItemGate({
  orderId,
  itemId,
  children,
}: {
  orderId: string;
  itemId: string;
  children: (order: Order, item: OrderItem, username: string) => React.ReactNode;
}) {
  const { role, hydrated, username } = useAuth();
  const { data: order, isLoading, error } = useGetOrderQuery(role === "buyer" ? orderId : skipToken);
  if (!hydrated || isLoading) return <PageLoader />;
  const item = order?.items.find((i) => i.id === itemId);
  if (role !== "buyer" || error || !order || !item) {
    return (
      <div className="container-page py-16 text-center text-slate-600">
        <p>{role !== "buyer" ? "Log in as a buyer to manage your orders." : "We couldn't find that order."}</p>
        <Link href="/account" className="link-blue mt-3 inline-block font-medium">
          Back to my account
        </Link>
      </div>
    );
  }
  return <>{children(order, item, username ?? order.buyerUsername)}</>;
}
