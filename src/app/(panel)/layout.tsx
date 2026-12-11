import type { ReactNode } from "react";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { logoutAction } from "../ingresar/actions";
import { btn } from "@/components/ui";
import { PanelNav } from "./nav";
import { COMPANY_INITIALS, COMPANY_NAME } from "@/lib/brand";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const owner = await requireOwner();
  const pending = await db.approval.count({ where: { status: "PENDIENTE" } });
  return (
    <div className="min-h-dvh md:flex">
      <aside className="border-b border-line bg-canvas/80 px-3 py-3 md:sticky md:top-0 md:flex md:h-dvh md:w-60 md:flex-col md:border-r md:border-b-0 md:px-4 md:py-5">
        <div className="mb-3 flex items-center justify-between gap-2 px-1 md:mb-6">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-xl bg-brand text-xs font-bold text-white">{COMPANY_INITIALS}</span>
            <span className="flex flex-col leading-tight">
              <span className="text-sm font-bold">{COMPANY_NAME}</span>
              <span className="text-xs text-muted">Admin central</span>
            </span>
          </div>
          <form action={logoutAction} className="md:hidden">
            <button className={btn.ghost} type="submit">Salir</button>
          </form>
        </div>
        <PanelNav pending={pending} />
        <div className="mt-auto hidden md:block">
          <p className="truncate px-1 text-xs text-muted">{owner.email}</p>
          <form action={logoutAction}>
            <button className={btn.ghost + " mt-1 w-full justify-start"} type="submit">Salir</button>
          </form>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 md:py-8">{children}</main>
    </div>
  );
}
