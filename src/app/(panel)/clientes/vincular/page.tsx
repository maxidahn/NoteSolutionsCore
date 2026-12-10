import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { ensureProducts } from "@/lib/catalog";
import { formatDay } from "@/lib/dates";
import { adapterFor, type RemoteInstance } from "@/lib/products";
import { btn, Card, Empty, Field, Flash, flashFrom, input, PageHeader } from "@/components/ui";
import { linkExistingAction } from "./actions";

export const metadata = { title: "Vincular inmobiliaria existente" };

export default async function VincularPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const flash = await flashFrom(searchParams);
  await ensureProducts();
  const product = await db.product.findUniqueOrThrow({ where: { code: "ALDIA" } });
  const adapter = adapterFor(product);
  let orgs: RemoteInstance[] = [];
  let error: string | null = null;
  try {
    orgs = (await adapter.listUnlinked?.(product)) ?? [];
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <>
      <PageHeader
        title="Vincular inmobiliaria existente"
        subtitle="Inmobiliarias de AlDía dadas de alta antes de HQ. Al vincularlas, HQ pasa a decidir su suscripción como la de cualquier cliente."
        action={<Link href="/clientes" className={btn.secondary}>Volver a Clientes</Link>}
      />
      <Flash {...flash} />
      {error && <Flash error={`No se pudo consultar AlDía: ${error}`} />}
      {!error && orgs.length === 0 && <Empty>No hay inmobiliarias sin vincular en AlDía.</Empty>}
      <div className="flex flex-col gap-4">
        {orgs.map((o) => (
          <Card key={o.id} title={o.name}>
            <p className="mb-3 text-sm text-muted">
              Alta {formatDay(new Date(o.createdAt))} · Estado en AlDía: {o.status.toLowerCase()}
              {o.plan ? ` · plan ${o.plan}` : ""}
              {o.usage
                ? ` · ${o.usage.properties} ${o.usage.properties === 1 ? "propiedad" : "propiedades"}, ${o.usage.activeLeases} contratos activos, ${o.usage.users} usuarios`
                : ""}
              {o.usage?.lastActivityAt ? ` · última actividad ${formatDay(new Date(o.usage.lastActivityAt))}` : ""}
            </p>
            <form action={linkExistingAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input type="hidden" name="remoteOrgId" value={o.id} />
              <Field label="Nombre del cliente"><input name="name" required defaultValue={o.name} className={input} /></Field>
              <Field label="País">
                <select name="country" className={input} defaultValue="AR">
                  <option value="AR">Argentina (ARS)</option>
                  <option value="MX">México (MXN)</option>
                </select>
              </Field>
              <Field label="Contacto"><input name="contactName" className={input} /></Field>
              <Field label="Mail de contacto"><input name="contactEmail" type="email" className={input} /></Field>
              <Field label="Mail del administrador en AlDía" hint="El que usa para entrar. Queda como referencia en HQ.">
                <input name="adminEmail" type="email" required className={input} />
              </Field>
              <Field label="Plan"><input name="plan" required defaultValue={o.plan ?? "base"} className={input} /></Field>
              <Field label="Precio"><input name="price" type="number" min={0} step="0.01" required className={input} /></Field>
              <Field label="Ciclo">
                <select name="cycle" className={input} defaultValue="MENSUAL">
                  <option value="MENSUAL">Mensual</option>
                  <option value="ANUAL">Anual</option>
                </select>
              </Field>
              <Field label="Quién cobra">
                <select name="billingSource" className={input} defaultValue="HQ">
                  <option value="HQ">HQ (facturas y pagos cargados acá)</option>
                  <option value="SHOPIFY">Shopify (renovaciones automáticas)</option>
                </select>
              </Field>
              <Field label="Estado">
                <select name="status" className={input} defaultValue="ACTIVA">
                  <option value="ACTIVA">Activa (al día)</option>
                  <option value="PRUEBA">En prueba</option>
                </select>
              </Field>
              <Field label="Pagado hasta / fin de la prueba">
                <input name="until" type="date" required defaultValue={o.paidUntil ? o.paidUntil.slice(0, 10) : undefined} className={input} />
              </Field>
              <Field label="Límite de propiedades" hint="Vacío: sin límite.">
                <input name="maxProperties" type="number" min={1} defaultValue={o.maxProperties ?? undefined} className={input} />
              </Field>
              <div className="flex items-end sm:col-span-2 lg:col-span-3">
                <button className={btn.primary} type="submit">Vincular a HQ</button>
              </div>
            </form>
          </Card>
        ))}
      </div>
    </>
  );
}
