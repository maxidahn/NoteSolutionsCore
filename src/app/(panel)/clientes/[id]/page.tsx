import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime, formatDay } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { Badge, btn, Card, Empty, Field, Flash, flashFrom, input, INV_LABEL, PageHeader, StatusBadge, SUB_LABEL, TICKET_LABEL } from "@/components/ui";
import { createSubscriptionAction, createTicketAction, recordPaymentAction, requestCancelAction, requestDataDeletionAction, startInstallationAction, syncSubscriptionAction } from "../../actions";
import { adapterFor } from "@/lib/products";
import { kickInstallation, needsKick } from "@/lib/installations";
import { InstallationPanel } from "./installation";
import { applyListPriceAction } from "../../productos/actions";
import { cycleAmount, differsFromList } from "@/lib/pricing";

export const metadata = { title: "Cliente" };

export default async function ClientePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const owner = await requireOwner();
  const { id } = await params;
  const flash = await flashFrom(searchParams);
  const c = await db.customer.findUnique({
    where: { id },
    include: {
      subscriptions: { include: { product: true, installation: true }, orderBy: { createdAt: "asc" } },
      invoices: { include: { subscription: { include: { product: { select: { name: true } } } }, payments: true }, orderBy: { dueDate: "desc" }, take: 24 },
      payments: { orderBy: { paidAt: "desc" }, take: 12 },
      tickets: { orderBy: { updatedAt: "desc" }, take: 10, include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } } },
      auditLogs: { orderBy: { createdAt: "desc" }, take: 25 },
    },
  });
  if (!c) notFound();
  // Un alta de instalación que quedó a medio camino (HQ se reinició) se retoma al abrir la ficha.
  for (const s of c.subscriptions) if (s.installation && needsKick(s.installation)) kickInstallation(s.installation.id, owner.actor);
  // Librería de productos: precios de lista del país del cliente y productos que ya tiene.
  const products = await db.product.findMany({ orderBy: { name: "asc" }, include: { prices: { where: { country: c.country, active: true } } } });
  const listFor = (productId: string) => products.find((p) => p.id === productId)?.prices[0] ?? null;
  const assigned = new Set(c.subscriptions.filter((s) => s.status !== "CANCELADA").map((s) => s.productId));
  const assignable = products.filter((p) => p.active && !assigned.has(p.id));

  return (
    <>
      <div className="mb-2 text-sm">
        <Link href="/clientes" className="text-muted hover:underline">← Clientes</Link>
      </div>
      <PageHeader
        title={c.name}
        subtitle={[c.country === "AR" ? "Argentina" : "México", c.legalName, c.taxId, c.contactEmail].filter(Boolean).join(" · ")}
      />
      <Flash {...flash} />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Productos">
            {c.subscriptions.length === 0 ? (
              <Empty>Todavía no tiene productos asignados.</Empty>
            ) : (
              <ul className="flex flex-col gap-3">
                {c.subscriptions.map((s) => (
                  <li key={s.id} className="rounded-xl border border-line p-3" data-testid={`sub-${s.product.code}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">
                        {s.product.name} · plan {s.plan}{" "}
                        <span className="text-sm font-normal text-muted">
                          {formatMoney(s.price, s.currency)} / {s.cycle === "MENSUAL" ? "mes" : "año"}
                        </span>
                      </p>
                      <StatusBadge map={SUB_LABEL} value={s.status} />
                    </div>
                    {s.status !== "CANCELADA" && differsFromList(s, listFor(s.productId)) && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warn-soft px-3 py-2 text-xs" data-testid="precio-distinto">
                        <span>
                          Precio de lista actual: <strong>{formatMoney(cycleAmount(listFor(s.productId)!.monthlyAmount, s.cycle), listFor(s.productId)!.currency)}</strong> / {s.cycle === "MENSUAL" ? "mes" : "año"}
                        </span>
                        <form action={applyListPriceAction}>
                          <input type="hidden" name="subscriptionId" value={s.id} />
                          <button className={btn.secondary + " h-8"} type="submit">Aplicar precio de lista</button>
                        </form>
                      </div>
                    )}
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted sm:grid-cols-4">
                      <div><dt>Prueba hasta</dt><dd className="text-ink">{formatDay(s.trialEndsAt)}</dd></div>
                      <div>
                        <dt>Pagado hasta</dt>
                        <dd className="text-ink">
                          {formatDay(s.currentPeriodEnd)}
                          {s.billingSource === "SHOPIFY" && <span className="ml-1 text-muted">· cobra Shopify</span>}
                        </dd>
                      </div>
                      <div><dt>Gracia</dt><dd className="text-ink">{s.graceDays} días{s.graceExtendedUntil ? ` · extendida al ${formatDay(s.graceExtendedUntil)}` : ""}</dd></div>
                      <div>
                        <dt>En el producto</dt>
                        <dd className="text-ink">
                          {s.dataDeletedAt
                            ? `Datos borrados el ${formatDay(s.dataDeletedAt)}`
                            : s.installation && !s.remoteOrgId
                              ? s.installation.status === "ERROR" ? "Alta detenida" : "Creando instalación"
                              : s.product.mode === "PER_CUSTOMER" && !s.remoteOrgId
                                ? "Alta manual"
                              : s.remoteOrgId
                                ? `id ${s.remoteOrgId.slice(0, 10)}…`
                                : "Sin alta"}
                        </dd>
                      </div>
                      <div className="col-span-2 sm:col-span-4">
                        <dt className="inline">Última sincronización: </dt>
                        <dd className="inline text-ink">
                          {s.lastSyncAt ? `${formatDateTime(s.lastSyncAt)} (${s.lastSyncedStatus ? SUB_LABEL[s.lastSyncedStatus][0] : "—"})` : "nunca"}
                        </dd>
                        {s.lastSyncError && <p className="mt-1 text-bad">Error: {s.lastSyncError}</p>}
                      </div>
                    </dl>
                    {s.installation && !s.dataDeletedAt && (
                      <InstallationPanel installation={s.installation} productName={s.product.name} adminEmail={s.adminEmail} />
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {adapterFor(s.product).installs && !s.installation && !s.remoteOrgId && s.status !== "CANCELADA" && (
                        <form action={startInstallationAction}>
                          <input type="hidden" name="subscriptionId" value={s.id} />
                          <input type="hidden" name="sendInvite" value="on" />
                          <button className={btn.primary} type="submit">Crear instalación</button>
                        </form>
                      )}
                      {!s.dataDeletedAt && (
                        <form action={syncSubscriptionAction}>
                          <input type="hidden" name="subscriptionId" value={s.id} />
                          <button className={btn.secondary} type="submit">Sincronizar</button>
                        </form>
                      )}
                      {s.remoteOrgId && !s.dataDeletedAt && (s.product.code === "ALDIA" || s.remoteUrl) && (
                        <a className={btn.secondary} href={`/clientes/${c.id}/exportar?sub=${s.id}`} download>
                          Exportar datos
                        </a>
                      )}
                      {s.status !== "CANCELADA" && (
                        <form action={requestCancelAction}>
                          <input type="hidden" name="subscriptionId" value={s.id} />
                          <button className={btn.danger} type="submit">Pedir baja</button>
                        </form>
                      )}
                      {s.status === "CANCELADA" && s.remoteOrgId && !s.dataDeletedAt && (
                        <form action={requestDataDeletionAction}>
                          <input type="hidden" name="subscriptionId" value={s.id} />
                          <button className={btn.danger} type="submit">Pedir borrado de datos</button>
                        </form>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Facturas">
            {c.invoices.length === 0 ? (
              <Empty>Sin facturas todavía. Se generan solas al empezar cada período (después de la prueba).</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {c.invoices.map((i) => (
                  <li key={i.id} className="py-3 text-sm" data-testid="invoice">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-medium">{i.subscription.product.name} · {i.period}</span>
                        <span className="text-muted"> · vence {formatDay(i.dueDate)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {formatMoney(i.amount, i.currency)} <StatusBadge map={INV_LABEL} value={i.status} />
                      </span>
                    </div>
                    {(i.status === "PENDIENTE" || i.status === "VENCIDA") && (
                      <form action={recordPaymentAction} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[8rem_10rem_1fr_auto]">
                        <input type="hidden" name="invoiceId" value={i.id} />
                        <input name="amount" defaultValue={i.amount.toString()} inputMode="decimal" className={input} aria-label="Importe" />
                        <select name="method" className={input} aria-label="Medio" defaultValue={c.country === "AR" ? "mercado_pago" : "transferencia"}>
                          <option value="transferencia">Transferencia</option>
                          <option value="mercado_pago">Mercado Pago</option>
                          <option value="stripe">Stripe</option>
                          <option value="efectivo">Efectivo</option>
                          <option value="otro">Otro</option>
                        </select>
                        <input name="providerRef" placeholder="Referencia (opcional)" className={input + " col-span-2 sm:col-span-1"} />
                        <button className={btn.primary + " col-span-2 sm:col-span-1"} type="submit">Registrar pago</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Tickets">
            {c.tickets.length === 0 ? (
              <Empty>Sin tickets.</Empty>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {c.tickets.map((t) => (
                  <li key={t.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{t.subject}</span>
                      <StatusBadge map={TICKET_LABEL} value={t.status} />
                    </div>
                    {t.messages[0] && <p className="line-clamp-2 text-muted">{t.messages[0].body}</p>}
                  </li>
                ))}
              </ul>
            )}
            <form action={createTicketAction} className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
              <input type="hidden" name="customerId" value={c.id} />
              <input name="subject" placeholder="Asunto" className={input} required />
              <select name="channel" className={input + " w-auto"} defaultValue="MAIL">
                <option value="MAIL">Mail</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="CHAT">Chat</option>
                <option value="TELEFONO">Teléfono</option>
              </select>
              <textarea name="body" placeholder="Mensaje" className={input + " h-20 py-2 sm:col-span-2"} required />
              <button className={btn.secondary + " sm:col-span-2"} type="submit">Abrir ticket</button>
            </form>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Asignar producto">
            {assignable.length === 0 ? (
              <Empty>Ya tiene todos los productos disponibles.</Empty>
            ) : (
            <form action={createSubscriptionAction} className="flex flex-col gap-3">
              <input type="hidden" name="customerId" value={c.id} />
              <Field label="Producto">
                <select name="product" className={input} defaultValue={assignable[0].code}>
                  {assignable.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.name} · {p.prices[0] ? `${formatMoney(p.prices[0].monthlyAmount, p.prices[0].currency)} / mes` : "sin precio de lista"}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Plan"><input name="plan" defaultValue="base" className={input} required /></Field>
                <Field label="Precio especial" hint="Vacío = precio de lista">
                  <input name="price" inputMode="decimal" placeholder="De lista" className={input} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Ciclo">
                  <select name="cycle" className={input} defaultValue="MENSUAL">
                    <option value="MENSUAL">Mensual</option>
                    <option value="ANUAL">Anual</option>
                  </select>
                </Field>
                <Field label="Días de prueba"><input name="trialDays" type="number" min={0} max={90} defaultValue={14} className={input} /></Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Al terminar la prueba sin pago">
                  <select name="trialEndBehavior" className={input} defaultValue="GRACIA">
                    <option value="GRACIA">Gracia</option>
                    <option value="SUSPENDIDA">Solo lectura</option>
                  </select>
                </Field>
                <Field label="Días de gracia"><input name="graceDays" type="number" min={1} max={30} defaultValue={7} className={input} /></Field>
              </div>
              <Field label="Mail del administrador del cliente">
                <input name="adminEmail" type="email" defaultValue={c.contactEmail ?? ""} className={input} required />
              </Field>
              <Field label="Nombre del administrador"><input name="adminName" defaultValue={c.contactName ?? ""} className={input} /></Field>
              <Field label="Límite de propiedades" hint="AlDía. Vacío = sin límite.">
                <input name="maxProperties" type="number" min={1} className={input} />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="sendInvite" defaultChecked /> Mandarle la invitación por mail
              </label>
              <p className="text-xs text-muted">Los productos con instalación propia (Payroll) tardan unos minutos en quedar listos: el avance se ve en esta ficha.</p>
              <button className={btn.primary} type="submit">Asignar y dar de alta</button>
            </form>
            )}
          </Card>

          <Card title="Pagos">
            {c.payments.length === 0 ? (
              <Empty>Sin pagos registrados.</Empty>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {c.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-muted">{formatDay(p.paidAt)} · {p.method}</span>
                    <span className="font-medium">{formatMoney(p.amount, p.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Bitácora del cliente">
            {c.auditLogs.length === 0 ? (
              <Empty>Sin movimientos.</Empty>
            ) : (
              <ul className="flex flex-col gap-2 text-xs">
                {c.auditLogs.map((l) => (
                  <li key={l.id}>
                    <span className="text-muted">{formatDateTime(l.createdAt)}</span>{" "}
                    <Badge tone={l.actorType === "AGENTE" ? "info" : l.actorType === "SISTEMA" ? "muted" : "ok"}>{l.actorType.toLowerCase()}</Badge>{" "}
                    <span className="font-medium">{l.action}</span>
                    {l.meta && typeof l.meta === "object" && "to" in (l.meta as object) && (
                      <span className="text-muted"> → {String((l.meta as Record<string, unknown>).to)}</span>
                    )}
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
