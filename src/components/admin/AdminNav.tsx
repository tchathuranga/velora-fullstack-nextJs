"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

const links = [
  { href: "/admin/users", label: "Users" },
  { href: "/admin/sellers", label: "Sellers" },
  { href: "/admin/buyers", label: "Buyers" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/sellers/payments", label: "Payments" },
  { href: "/admin/sellers/negative-balances", label: "Negative Available Funds List" },
  { href: "/admin/cases", label: "Returns & Refunds" },
  { href: "/admin/reports", label: "Reported Purchases" },
  { href: "/admin/categories", label: "Categories" },
  { href: "/admin/banners", label: "Banners" },
  { href: "/admin/messages", label: "Messages" },
];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav className="border-t border-white/10 bg-slate-900">
      <div className="container-page flex gap-1 overflow-x-auto py-1">
        {links.map((link) => {
          // An order opened from the list still belongs to Orders.
          const active = pathname === link.href || (link.href === "/admin/orders" && pathname.startsWith("/admin/orders/"));
          return (
            <Link
              key={link.href}
              href={link.href}
              className={clsx(
                "shrink-0 rounded-t-md px-4 py-2 text-sm font-medium transition",
                active ? "bg-slate-50 text-slate-900" : "text-white/70 hover:bg-white/10 hover:text-white",
              )}
            >
              {link.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
