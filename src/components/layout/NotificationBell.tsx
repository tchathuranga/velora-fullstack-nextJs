"use client";

import Link from "next/link";
import clsx from "clsx";
import { Bell } from "lucide-react";
import { skipToken } from "@reduxjs/toolkit/query";
import { Dropdown } from "@/components/ui/Dropdown";
import { useAuth } from "@/context/AuthContext";
import { formatDate } from "@/lib/utils";
import { useGetNotificationsQuery, useMarkNotificationsReadMutation } from "@/Redux/api";

export function CountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-accent)] px-1 text-[10px] font-semibold text-white">
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** The bell with the signed-in account's notifications (buyers, sellers and admins). */
export function NotificationBell({ className = "text-slate-600 hover:bg-slate-100" }: { className?: string }) {
  const { role } = useAuth();
  const { data: bell } = useGetNotificationsQuery(role === "guest" ? skipToken : undefined, { pollingInterval: 15_000 });
  const [markRead] = useMarkNotificationsReadMutation();
  const notifications = bell?.notifications ?? [];
  const unreadCount = bell?.unreadCount ?? 0;

  return (
    <Dropdown
      panelClassName="max-sm:fixed max-sm:inset-x-3 max-sm:mt-0 max-sm:min-w-0"
      trigger={() => (
        <span className={clsx("relative flex h-9 w-9 items-center justify-center rounded-lg", className)}>
          <Bell size={20} aria-label="Notifications" />
          <CountBadge count={unreadCount} />
        </span>
      )}
    >
      {(close) =>
        role === "guest" ? (
          <div className="w-64 px-4 py-3 text-sm text-slate-500">Log in to see your notifications.</div>
        ) : notifications.length === 0 ? (
          <div className="px-4 py-3 text-sm text-slate-500">No notifications yet.</div>
        ) : (
          <div className="w-full sm:w-80">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markRead()}
                className="block w-full border-b border-[var(--color-border)] px-4 py-2 text-right text-xs font-medium text-[var(--color-primary)] hover:bg-slate-50"
              >
                Mark all as read
              </button>
            )}
            <ul className="max-h-96 divide-y divide-[var(--color-border)] overflow-y-auto">
              {notifications.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.link || "#"}
                    onClick={() => {
                      if (!n.read) markRead([n.id]);
                      close();
                    }}
                    className={clsx("block px-4 py-2 text-sm hover:bg-slate-50", !n.read && "bg-[var(--color-primary-light)]")}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={clsx("min-w-0 flex-1 text-slate-800", n.read ? "font-medium" : "font-semibold")}>{n.title}</span>
                      <span className="shrink-0 text-xs text-slate-400">{formatDate(n.createdAt)}</span>
                    </span>
                    {n.body && <span className="block truncate text-slate-500">{n.body}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )
      }
    </Dropdown>
  );
}
