import Link from "next/link";
import type { Country, Prisma, SubscriptionStatus } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { ALL_SUB_STATUSES } from "@/lib/labels";
import { btn, Card, Empty, Field, Flash, flashFrom, input, PageHeader, StatusBadge, SUB_LABEL } from "@/components/ui";
import { createCustomerAction } from "../actions";

export const metadata = { title: "Clientes" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ClientesPage({ searchParams }: { searchParams: SP }) {
  await requireOwner();
  const sp = await searchParams;
  const flash = await flashFrom(Promise.resolve(sp));
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const pais = sp.pais === "AR" || sp.pais === "MX" ? (sp.pais as Country) : undefined;
  const estado = ALL_SUB_STATUSES.includes(sp.estado as SubscriptionStatus) ? (sp.estado as SubscriptionStatus) : undefined;

  const where: Prisma.CustomerWhereInput = {
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { contactEmail: { contains: q, mode: "insensitive" } }, { taxId: { contains: q } }] } : {}),
    ...(pais ? { country: pais } : {}),
    ...(estado ? { subscriptions: { some: { status: estado } } } : {}),
  };
  const customers = await db.customer.findMany({
    where,
    include: { subscriptions: { include: { product: { select: { name: true } } } } },
    orderBy: { name: "asc" },
    take: 200,
  });

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle={`${customers.length} ${customers.length === 1 ? "cliente" : "clientes"}`}
        action={<Link href="/clientes/vincular" className={btn.secondary}>Vincular existente</Link>}
      />
      <Flash {...flash} />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-3">
          <form className="flex flex-wrap gap-2">
            <input name="q" defaultValue={q} placeholder="Buscar por nombre, mail o CUIT/RFC" className={input + " min-w-0 flex-1"} />
            <select name="pais" defaultValue={pais ?? ""} className={input + " w-auto"}>
              <option value="">Todos los países</option>
              <option value="AR">Argentina</option>
              <option value="MX">México</option>
            </select>
            <select name="estado" defaultValue={estado ?? ""} className={input + " w-auto"}>
              <option value="">Todos los estados</option>
              {ALL_SUB_STATUSES.map((s) => (
                <option key={s} value={s}>{SUB_LABEL[s][0]}</option>
              ))}
            </select>
            <button className={btn.secondary} type="submit">Filtrar</button>
          </form>
          {customers.length === 0 ? (
            <Empty>No hay clientes con esos filtros.</Empty>
          ) : (
            <ul className="flex flex-col gap-2">
              {customers.map((c) => (
                <li key={c.id}>
                  <Link href={`/clientes/${c.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white p-4 shadow-sm hover:border-brand/40">
                    <span>
                      <span className="font-semibold">{c.name}</span>
                      <span className="ml-2 text-xs text-muted">{c.country === "AR" ? "Argentina" : "México"}</span>
                      {c.contactEmail && <span className="block text-sm text-muted">{c.contactEmail}</span>}
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {c.subscriptions.length === 0 && <span className="text-xs text-muted">Sin productos</span>}
                      {c.subscriptions.map((s) => (
                        <span key={s.id} className="flex items-center gap-1 text-xs">
                          {s.product.name} <StatusBadge map={SUB_LABEL} value={s.status} />
                        </span>
                      ))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Card title="Nuevo cliente">
          <form action={createCustomerAction} className="flex flex-col gap-3">
            <Field label="Nombre comercial"><input name="name" required className={input} /></Field>
            <Field label="País">
              <select name="country" className={input} defaultValue="AR">
                <option value="AR">Argentina (ARS)</option>
                <option value="MX">México (MXN)</option>
              </select>
            </Field>
            <Field label="Contacto"><input name="contactName" className={input} /></Field>
            <Field label="Mail de contacto"><input name="contactEmail" type="email" className={input} /></Field>
            <Field label="Teléfono"><input name="contactPhone" className={input} /></Field>
            <Field label="Razón social"><input name="legalName" className={input} /></Field>
            <Field label="CUIT / RFC"><input name="taxId" className={input} /></Field>
            <Field label="Domicilio fiscal"><input name="address" className={input} /></Field>
            <button className={btn.primary} type="submit">Crear cliente</button>
          </form>
        </Card>
      </div>
    </>
  );
}
