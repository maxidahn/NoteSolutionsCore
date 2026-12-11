"use client";

import { usePathname } from "next/navigation";
import { CheckCheck, Bot, Home, Package, ScrollText, ShoppingBag, Users, Workflow } from "lucide-react";
import { NavLink } from "@/components/ui";

const ITEMS = [
  { href: "/", label: "Inicio", icon: Home, exact: true },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/productos", label: "Productos", icon: Package },
  { href: "/aprobaciones", label: "Aprobaciones", icon: CheckCheck },
  { href: "/shopify", label: "Shopify", icon: ShoppingBag },
  { href: "/bitacora", label: "Bitácora", icon: ScrollText },
  { href: "/equipo", label: "Equipo", icon: Workflow },
  { href: "/agentes", label: "Agentes", icon: Bot },
];

export function PanelNav({ pending }: { pending: number }) {
  const path = usePathname();
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 md:flex-col md:overflow-visible">
      {ITEMS.map(({ href, label, icon: Icon, exact }) => (
        <NavLink key={href} href={href} active={exact ? path === href : path.startsWith(href)}>
          <Icon className="size-4" />
          <span>{label}</span>
          {href === "/aprobaciones" && pending > 0 && (
            <span className="ml-auto rounded-full bg-bad px-1.5 text-[11px] font-bold text-white">{pending}</span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
