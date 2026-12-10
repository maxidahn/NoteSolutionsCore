import Link from "next/link";
import type { ReactNode } from "react";
import type { ApprovalStatus, InvoiceStatus, SubscriptionStatus, TicketStatus } from "@prisma/client";

export function cn(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export const btn = {
  primary:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50",
  secondary:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 text-sm font-semibold hover:bg-canvas",
  ghost: "inline-flex h-9 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium text-muted hover:bg-white hover:text-ink",
  danger:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-bad/30 bg-bad-soft px-4 text-sm font-semibold text-bad hover:opacity-90",
};

export const input =
  "h-10 w-full rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5", className)}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-canvas px-3 py-4 text-center text-sm text-muted">{children}</p>;
}

export function Flash({ msg, error }: { msg?: string; error?: string }) {
  if (!msg && !error) return null;
  return (
    <div role="status" className={cn("mb-4 rounded-xl px-4 py-3 text-sm", error ? "bg-bad-soft text-bad" : "bg-ok-soft text-ink")}>
      {error ?? msg}
    </div>
  );
}

type Tone = "ok" | "warn" | "bad" | "info" | "muted";
const TONE: Record<Tone, string> = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-[oklch(0.5_0.12_70)]",
  bad: "bg-bad-soft text-bad",
  info: "bg-brand-soft text-brand",
  muted: "bg-canvas text-muted",
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap", TONE[tone])}>{children}</span>;
}

export const SUB_LABEL: Record<SubscriptionStatus, [string, Tone]> = {
  PRUEBA: ["Prueba", "info"],
  ACTIVA: ["Activa", "ok"],
  GRACIA: ["En gracia", "warn"],
  SUSPENDIDA: ["Solo lectura", "bad"],
  BLOQUEADA: ["Bloqueada", "bad"],
  CANCELADA: ["Cancelada", "muted"],
};
export const INV_LABEL: Record<InvoiceStatus, [string, Tone]> = {
  PENDIENTE: ["Pendiente", "info"],
  PAGADA: ["Pagada", "ok"],
  VENCIDA: ["Vencida", "bad"],
  ANULADA: ["Anulada", "muted"],
};
export const APPROVAL_LABEL: Record<ApprovalStatus, [string, Tone]> = {
  PENDIENTE: ["Pendiente", "warn"],
  APROBADA: ["Aprobada", "info"],
  RECHAZADA: ["Rechazada", "muted"],
  VENCIDA: ["Vencida", "muted"],
  EJECUTADA: ["Ejecutada", "ok"],
};
export const SHOPIFY_EVENT_LABEL: Record<"RECIBIDO" | "PROCESADO" | "IGNORADO" | "ERROR", [string, Tone]> = {
  RECIBIDO: ["Recibido", "info"],
  PROCESADO: ["Procesado", "ok"],
  IGNORADO: ["Ignorado", "muted"],
  ERROR: ["Con error", "bad"],
};
export const TICKET_LABEL: Record<TicketStatus, [string, Tone]> = {
  ABIERTO: ["Abierto", "warn"],
  EN_CURSO: ["En curso", "info"],
  ESPERANDO_CLIENTE: ["Esperando al cliente", "muted"],
  RESUELTO: ["Resuelto", "ok"],
  CERRADO: ["Cerrado", "muted"],
};

export function StatusBadge<K extends string>({ map, value }: { map: Record<K, [string, Tone]>; value: K }) {
  const [label, tone] = map[value];
  return <Badge tone={tone}>{label}</Badge>;
}

export function NavLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium",
        active ? "bg-brand text-white shadow-sm" : "text-muted hover:bg-white hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("mt-1 text-2xl font-bold tracking-tight", tone === "bad" && "text-bad", tone === "ok" && "text-ok")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Lee ?msg= / ?error= de searchParams. */
export async function flashFrom(sp: Promise<Record<string, string | string[] | undefined>>) {
  const p = await sp;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.slice(0, 300);
  return { msg: one(p.msg), error: one(p.error) };
}
