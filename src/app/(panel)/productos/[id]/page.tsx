import Link from "next/link";
import type { Currency } from "@prisma/client";
import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { COUNTRIES, COUNTRY_CURRENCY, COUNTRY_LABEL, CURRENCIES, differsFromList } from "@/lib/pricing";
import { Badge, btn, Card, Empty, Field, Flash, flashFrom, input, PageHeader, StatusBadge, SUB_LABEL } from "@/components/ui";
import { adapterFor } from "@/lib/products";
import { savePriceAction, updateProductAction } from "../actions";

export const metadata = { title: "Producto" };

function describeLog(action: string, meta: unknown): string {
  const m = (meta ?? {}) as Record<string, unknown>;
  if (action.startsWith("product.price")) {
    type P = { amount: string; currency: Currency; active: boolean };
    const from = m.from as P | null;
    const to = m.to as P;
    const fmt = (v: P) => `${formatMoney(v.amount, v.currency)}${v.active ? "" : " (desactivado)"}`;
    return `Precio ${String(m.country ?? "")}: ${from ? `${fmt(from)} → ` : ""}${to ? fmt(to) : ""}`;
  }
  if (action === "product.update") {
    const changes = (m.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
    return Object.entries(changes)
      .map(([k, v]) => `${k}: ${v.from ?? "—"} → ${v.to ?? "—"}`)
      .join(" · ");
  }
  return action;
}

export default async function ProductoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireOwner();
  const { id } = await params;
  const flash = await flashFrom(searchParams);
  const p = await db.product.findUnique({
    where: { id },
    include: {
      prices: true,
      subscriptions: {
        where: { status: { not: "CANCELADA" } },
        include: { customer: { select: { id: true, name: true, country: true } } },
        orderBy: { createdAt: "asc" },
        take: 200,
      },
    },
  });
  if (!p) notFound();
  const health = adapterFor(p).installs ? await adapterFor(p).health(p) : { ok: true, detail: "" };
  const logs = await db.auditLog.findMany({
    where: { OR: [{ entity: "Product", entityId: p.id }, { entity: "ProductPrice", entityId: { in: p.prices.map((x) => x.id) } }] },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  return (
    <>
      <div className="mb-2 text-sm">
        <Link href="/productos" className="text-muted hover:underline">← Productos</Link>
      </div>
      <PageHeader
        title={p.name}
        subtitle={[p.code, p.mode === "SHARED" ? "Instalación compartida" : "Una instalación por cliente", p.active ? null : "Desactivado"].filter(Boolean).join(" · ")}
      />
      <Flash {...flash} />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Precio de lista mensual por país">
            <p className="mb-3 text-sm text-muted">
              Al asignar {p.name} a un cliente se copia el precio de su país. Cambiar la lista no cambia las suscripciones que ya existen: en la ficha de cada cliente aparece la opción de aplicarlo.
            </p>
            <ul className="flex flex-col gap-3">
              {COUNTRIES.map((country) => {
                const pr = p.prices.find((x) => x.country === country);
                return (
                  <li key={country} className="rounded-xl border border-line p-3" data-testid={`precio-${country}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-semibold">{COUNTRY_LABEL[country]}</span>
                      {pr ? (
                        <Badge tone={pr.active ? "ok" : "muted"}>
                          {formatMoney(pr.monthlyAmount, pr.currency)} / mes{pr.active ? "" : " · desactivado"}
                        </Badge>
                      ) : (
                        <Badge tone="warn">Sin precio</Badge>
                      )}
                    </div>
                    <form action={savePriceAction} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[8rem_1fr_auto_auto]">
                      <input type="hidden" name="productId" value={p.id} />
                      <input type="hidden" name="country" value={country} />
                      <Field label="Moneda">
                        <select name="currency" className={input} defaultValue={pr?.currency ?? COUNTRY_CURRENCY[country]}>
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Precio mensual">
                        <input name="monthlyAmount" inputMode="decimal" className={input} defaultValue={pr?.monthlyAmount.toString() ?? ""} required />
                      </Field>
                      <label className="flex h-10 items-center gap-2 text-sm">
                        <input type="checkbox" name="active" defaultChecked={pr?.active ?? true} /> Vigente
                      </label>
                      <button className={btn.primary} type="submit">{pr ? "Guardar" : "Cargar precio"}</button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title={`Clientes con ${p.name}`}>
            {p.subscriptions.length === 0 ? (
              <Empty>Todavía ningún cliente tiene este producto.</Empty>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {p.subscriptions.map((s) => {
                  const list = p.prices.find((x) => x.country === s.customer.country && x.active) ?? null;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <Link href={`/clientes/${s.customer.id}`} className="font-medium hover:underline">
                        {s.customer.name} <span className="text-xs font-normal text-muted">{COUNTRY_LABEL[s.customer.country]}</span>
                      </Link>
                      <span className="flex items-center gap-2">
                        {formatMoney(s.price, s.currency)} / {s.cycle === "MENSUAL" ? "mes" : "año"}
                        {differsFromList(s, list) && <Badge tone="warn">distinto de la lista</Badge>}
                        <StatusBadge map={SUB_LABEL} value={s.status} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Datos del producto">
            <form action={updateProductAction} className="flex flex-col gap-3">
              <input type="hidden" name="productId" value={p.id} />
              <Field label="Nombre"><input name="name" defaultValue={p.name} className={input} required /></Field>
              <Field label="Descripción">
                <textarea name="description" defaultValue={p.description ?? ""} className={input + " h-20 py-2"} maxLength={300} />
              </Field>
              <Field label="Repositorio en GitHub" hint="Cada producto tiene su propio repositorio: no se puede repetir.">
                <input name="repoUrl" type="url" defaultValue={p.repoUrl ?? ""} placeholder="https://github.com/usuario/repositorio" className={input} />
              </Field>
              <Field label="Rama principal"><input name="repoBranch" defaultValue={p.repoBranch} className={input} /></Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="active" defaultChecked={p.active} /> Disponible para asignar a clientes
              </label>
              <button className={btn.primary} type="submit">Guardar cambios</button>
            </form>
            {p.repoUrl && (
              <a href={p.repoUrl} target="_blank" rel="noreferrer noopener" className="mt-3 block truncate text-sm text-brand hover:underline">
                Abrir repositorio ↗
              </a>
            )}
            <dl className="mt-4 grid gap-1 text-xs text-muted">
              <div><dt className="inline">Conexión: </dt><dd className="inline text-ink">{adapterFor(p).kind === "api" ? "API de plataforma (sincroniza sola)" : "Manual (HQ registra, se aplica a mano)"}</dd></div>
              {p.secretEnv && <div><dt className="inline">Variable del secreto: </dt><dd className="inline font-mono text-ink">{p.secretEnv}</dd></div>}
              {adapterFor(p).installs && (
                <div data-testid="alta-automatica">
                  <dt className="inline">Alta automática: </dt>
                  <dd className="inline text-ink">{health.ok ? "lista" : "revisar"} · {health.detail}</dd>
                </div>
              )}
            </dl>
          </Card>

          <Card title="Bitácora del producto">
            {logs.length === 0 ? (
              <Empty>Sin cambios todavía.</Empty>
            ) : (
              <ul className="flex flex-col gap-2 text-xs" data-testid="bitacora-producto">
                {logs.map((l) => (
                  <li key={l.id}>
                    <span className="text-muted">{formatDateTime(l.createdAt)} · {l.actor}</span>
                    <span className="block">{describeLog(l.action, l.meta)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
