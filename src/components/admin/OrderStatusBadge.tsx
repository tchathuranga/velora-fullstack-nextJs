import { Badge } from "@/components/ui/Badge";
import { statusLabel } from "@/lib/utils";
import type { OrderStatus } from "@/types";

const toneMap: Record<OrderStatus, "success" | "danger" | "warning" | "primary"> = {
  processing: "warning",
  shipped: "primary",
  delivered: "success",
  cancelled: "danger",
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={toneMap[status]}>{statusLabel(status)}</Badge>;
}
