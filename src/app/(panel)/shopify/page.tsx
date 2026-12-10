import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatDateTime } from "@/lib/dates";
import { HANDLED_TOPICS } from "@/lib/shopify/order";
import { Badge, btn, Card, Empty, Field, Flash, flashFrom, input, PageHeader, SHOPIFY_EVENT_LABEL, StatusBadge } from "@/components/ui";
import { reprocessEventAction, saveSkuAction, toggleSkuAction } from "./actions";

export const metadata = { title: "Shopify" };

const PRODUCT_NAME = { ALDIA: "AlDía", PAYROLL: "Payroll" } as const;

export default async function ShopifyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const flash = await flashFrom(searchParams);
  const [skus, events] = await Promise.all([
    db.shopifySku.findMany({ orderBy: [{ active: "desc" }, { sku: "asc" }] }),
    db.shopifyEvent.findMany({ orderBy: { receivedAt: "desc" }, take: 50 }),
  ]);
  const orderIds = events.map((e) => e.orderId).filter((x): x is string => !!x);
  const lines = orderIds.length
    ? await db.shopifyOrderLine.findMany({
        where: { orderId: { in: orderIds } },
        select: { orderId: true, subscription: { select: { customer: { select: { id: true, name: true } } } } },
      })
    : [];
  const customerOf = new Map(lines.map((l) => [l.orderId, l.subscription.customer]));
  const configured = !!env.shopifyWebhookSecret;
  const hookUrl = `${env.appUrl}/api/webhooks/shopify`;

  return (
    <>
      <PageHeader
        title="Shopify"
        subtitle="Cada pedido pagado da o renueva una licencia. Si no llega la renovación, se aplican las reglas de gracia, solo lectura y bloqueo."
      />
      <Flash {...flash} />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-4">
          <Card title="Productos de la tienda (SKU)">
            {skus.length === 0 ? (
              <Empty>Todavía no hay SKUs. Cargá uno por cada producto o plan que vendas en Shopify.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">SKU</th>
                      <th className="py-1.5 pr-3 font-medium">Producto</th>
                      <th className="py-1.5 pr-3 font-medium">Plan</th>
                      <th className="py-1.5 pr-3 font-medium">Meses</th>
                      <th className="py-1.5 pr-3 font-medium">Propiedades</th>
                      <th className="py-1.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {skus.map((s) => (
                      <tr key={s.id} className={s.active ? "" : "text-muted"}>
                        <td className="py-2 pr-3 font-mono text-xs">{s.sku}</td>
                        <td className="py-2 pr-3">{PRODUCT_NAME[s.productCode]}</td>
                        <td className="py-2 pr-3">{s.plan}</td>
                        <td className="py-2 pr-3">{s.months}</td>
                        <td className="py-2 pr-3">{s.maxProperties ?? "Sin límite"}</td>
                        <td className="py-2 text-right">
                          <form action={toggleSkuAction}>
                            <input type="hidden" name="skuId" value={s.id} />
                            <button className={btn.ghost} type="submit">{s.active ? "Desactivar" : "Activar"}</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Avisos recientes">
            {events.length === 0 ? (
              <Empty>Todavía no llegó ningún aviso de Shopify.</Empty>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {events.map((e) => {
                  const c = e.orderId ? customerOf.get(e.orderId) : undefined;
                  return (
                    <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <StatusBadge map={SHOPIFY_EVENT_LABEL} value={e.status} />
                          <span className="font-medium">{e.orderName ?? "—"}</span>
                          <span className="font-mono text-xs text-muted">{e.topic}</span>
                          {c && (
                            <Link href={`/clientes/${c.id}`} className="text-xs text-brand hover:underline">
                              {c.name}
                            </Link>
                          )}
                        </span>
                        {e.result && <span className="mt-0.5 block text-xs text-muted">{e.result}</span>}
                        {e.error && <span className="mt-0.5 block text-xs text-bad">{e.error}</span>}
                        <span className="mt-0.5 block text-[11px] text-muted">{formatDateTime(e.receivedAt)}</span>
                      </span>
                      {(e.status === "ERROR" || e.status === "RECIBIDO") && e.summary !== null && (
                        <form action={reprocessEventAction}>
                          <input type="hidden" name="eventId" value={e.id} />
                          <button className={btn.secondary} type="submit">Reprocesar</button>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Conexión">
            <dl className="flex flex-col gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted">Estado</dt>
                <dd>{configured ? <Badge tone="ok">Recibiendo avisos</Badge> : <Badge tone="warn">Falta SHOPIFY_WEBHOOK_SECRET</Badge>}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Tienda</dt>
                <dd>{env.shopifyShopDomain || <span className="text-muted">Cualquiera con la firma correcta (cargá SHOPIFY_SHOP_DOMAIN)</span>}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">URL de los avisos</dt>
                <dd className="break-all font-mono text-xs">{hookUrl}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Temas a suscribir</dt>
                <dd className="font-mono text-xs">{HANDLED_TOPICS.join(" · ")}</dd>
              </div>
            </dl>
          </Card>
          <Card title="Agregar o cambiar un SKU">
            <form action={saveSkuAction} className="flex flex-col gap-3">
              <Field label="SKU" hint="El mismo que tiene el producto o la variante en Shopify. Si ya existe, se actualiza.">
                <input name="sku" required className={input} placeholder="ALDIA-BASE-1M" />
              </Field>
              <Field label="Producto">
                <select name="productCode" className={input} defaultValue="ALDIA">
                  <option value="ALDIA">AlDía</option>
                  <option value="PAYROLL">Payroll</option>
                </select>
              </Field>
              <Field label="Plan"><input name="plan" required className={input} placeholder="base" /></Field>
              <Field label="Meses por unidad" hint="Una suscripción mensual de Shopify: 1. Anual: 12.">
                <input name="months" type="number" min={1} max={36} defaultValue={1} required className={input} />
              </Field>
              <Field label="Límite de propiedades (AlDía)" hint="Vacío: sin límite.">
                <input name="maxProperties" type="number" min={1} className={input} />
              </Field>
              <button className={btn.primary} type="submit">Guardar SKU</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
