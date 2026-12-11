// Procesa los avisos de Shopify ya guardados en ShopifyEvent. HQ decide la licencia a partir de PEDIDOS PAGADOS:
// la primera compra crea la suscripción y da de alta el producto; cada renovación corre el "pagado hasta".
// Cancelaciones y reembolsos nunca cortan nada solos: piden una aprobación para que el dueño revise.
import { Prisma, type ShopifySku, type ShopifyEventStatus } from "@prisma/client";
import { db } from "../db";
import { audit, type Actor } from "../audit";
import { todayFor } from "../dates";
import { ensureProducts } from "../catalog";
import { proposeApproval } from "../approvals";
import { provision, recompute } from "../subscriptions";
import {
  countryFor,
  currencyOf,
  customerName,
  cycleFor,
  extendPeriod,
  type OrderLine,
  type OrderSummary,
  type RefundSummary,
  type ShopifySummary,
} from "./order";

export const SHOPIFY_ACTOR: Actor = { type: "SISTEMA", name: "Shopify" };

type Outcome = { status: ShopifyEventStatus; result: string | null; error: string | null };

/** Procesa un aviso guardado. Idempotente: un pedido ya aplicado no vuelve a sumar. Nunca tira. */
export async function processEvent(eventId: string): Promise<Outcome> {
  const ev = await db.shopifyEvent.findUnique({ where: { id: eventId } });
  if (!ev) return { status: "ERROR", result: null, error: "No existe el aviso" };
  let out: Outcome;
  try {
    const s = ev.summary as unknown as ShopifySummary | null;
    if (!s) out = { status: "ERROR", result: null, error: "El aviso no tiene datos para procesar" };
    else if (ev.topic === "orders/paid" && s.kind === "order") out = await applyPaidOrder(s);
    else if (ev.topic === "orders/cancelled" && s.kind === "order")
      out = await askReview({ motivo: "cancelacion", orderId: s.orderId, key: s.orderId, monto: s.total, moneda: s.currency });
    else if (ev.topic === "refunds/create" && s.kind === "refund") out = await askReview(refundReview(s));
    else out = { status: "IGNORADO", result: "Tema no atendido", error: null };
  } catch (e) {
    out = { status: "ERROR", result: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 500) };
  }
  await db.shopifyEvent.update({
    where: { id: ev.id },
    data: { status: out.status, result: out.result?.slice(0, 1000) ?? null, error: out.error?.slice(0, 1000) ?? null, processedAt: new Date() },
  });
  return out;
}

// ── Pedido pagado ──

async function applyPaidOrder(s: OrderSummary): Promise<Outcome> {
  const currency = currencyOf(s.currency);
  if (!currency) return { status: "ERROR", result: null, error: `Moneda no soportada: ${s.currency}` };
  const skus = await db.shopifySku.findMany({ where: { sku: { in: s.lines.map((l) => l.sku).filter(Boolean) }, active: true } });
  await ensureProducts();

  const notes: string[] = [];
  const errors: string[] = [];
  const paidLines = s.lines.filter((l) => l.quantity > 0);
  for (const [index, line] of paidLines.entries()) {
    const map = skus.find((m) => m.sku === line.sku);
    if (!map) {
      errors.push(`SKU sin mapear: ${line.sku || "(sin SKU)"} (${line.title || "sin título"})`);
      continue;
    }
    if (await db.shopifyOrderLine.findUnique({ where: { lineItemId: line.id } })) {
      notes.push(`${line.sku}: ya estaba aplicado`);
      continue;
    }
    try {
      const r = await applyLine(s, line, map, currency, paidLines.length > 1 ? index + 1 : null);
      notes.push(r.note);
      if (r.error) errors.push(r.error);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") notes.push(`${line.sku}: ya estaba aplicado`);
      else errors.push(`${line.sku}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!paidLines.length) errors.push("El pedido no tiene líneas cobradas");
  return { status: errors.length ? "ERROR" : "PROCESADO", result: notes.join(" · ") || null, error: errors.join(" · ") || null };
}

async function applyLine(
  s: OrderSummary,
  line: OrderLine,
  map: ShopifySku,
  currency: NonNullable<ReturnType<typeof currencyOf>>,
  lineNumber: number | null,
): Promise<{ note: string; error?: string }> {
  if (!s.email) throw new Error("El pedido no tiene mail del comprador");
  const product = await db.product.findUniqueOrThrow({ where: { code: map.productCode } });
  const months = map.months * line.quantity;

  let customer = s.customer ? await db.customer.findUnique({ where: { shopifyCustomerId: s.customer.id } }) : null;
  if (!customer)
    customer = await db.customer.findFirst({ where: { contactEmail: { equals: s.email, mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
  const country = customer?.country ?? countryFor(s.countryCode, s.currency, map.productCode);
  const today = todayFor(country);
  const existing = customer
    ? await db.subscription.findFirst({
        where: { customerId: customer.id, productId: product.id, status: { not: "CANCELADA" } },
        orderBy: { createdAt: "desc" },
      })
    : null;
  const period = extendPeriod(existing?.currentPeriodEnd ?? null, today, months);
  const amount = new Prisma.Decimal(line.amount);
  const now = new Date();

  const { subscriptionId, customerId, created } = await db.$transaction(async (tx) => {
    const c =
      customer ??
      (await tx.customer.create({
        data: {
          name: customerName(s),
          country,
          currency,
          contactName: s.customer?.name || null,
          contactEmail: s.email,
          shopifyCustomerId: s.customer?.id ?? null,
          notes: `Alta automática desde el pedido de Shopify ${s.orderName}`,
        },
      }));
    if (customer && !customer.shopifyCustomerId && s.customer)
      await tx.customer.update({ where: { id: customer.id }, data: { shopifyCustomerId: s.customer.id } });

    const sub = existing
      ? await tx.subscription.update({
          where: { id: existing.id },
          data: { currentPeriodEnd: period.end, billingSource: "SHOPIFY", plan: map.plan, maxProperties: map.maxProperties ?? existing.maxProperties },
        })
      : await tx.subscription.create({
          data: {
            customerId: c.id,
            productId: product.id,
            plan: map.plan,
            price: new Prisma.Decimal(line.unitPrice),
            currency,
            cycle: cycleFor(map.months),
            billingSource: "SHOPIFY",
            status: "ACTIVA",
            currentPeriodEnd: period.end,
            adminEmail: s.email,
            adminName: s.customer?.name || null,
            maxProperties: map.maxProperties,
          },
        });

    const invoice = await tx.invoice.create({
      data: {
        customerId: c.id,
        subscriptionId: sub.id,
        period: `Shopify ${s.orderName}${lineNumber ? ` · ${lineNumber}` : ""}`,
        periodStart: period.start,
        periodEnd: period.end,
        amount,
        currency,
        dueDate: today,
        status: "PAGADA",
        paidAt: now,
        notes: `Pedido de Shopify ${s.orderName} · ${line.title}`.slice(0, 300),
      },
    });
    await tx.payment.create({
      data: { customerId: c.id, invoiceId: invoice.id, amount, currency, method: "shopify", providerRef: s.orderId, paidAt: now, recordedBy: SHOPIFY_ACTOR.name },
    });
    // Si este pedido ya se aplicó (aviso repetido o simultáneo), el índice único hace fallar todo lo anterior.
    await tx.shopifyOrderLine.create({
      data: { lineItemId: line.id, orderId: s.orderId, orderName: s.orderName, subscriptionId: sub.id, invoiceId: invoice.id, months },
    });
    await tx.auditLog.create({
      data: {
        actorType: SHOPIFY_ACTOR.type,
        actor: SHOPIFY_ACTOR.name,
        action: existing ? "shopify.order.renewal" : "shopify.order.first",
        entity: "Subscription",
        entityId: sub.id,
        customerId: c.id,
        meta: { orderId: s.orderId, orderName: s.orderName, sku: map.sku, months, amount: amount.toFixed(2), currency, paidUntil: period.end.toISOString().slice(0, 10) },
      },
    });
    return { subscriptionId: sub.id, customerId: c.id, created: !existing };
  });

  const until = period.end.toISOString().slice(0, 10);
  if (created) {
    try {
      const p = await provision(subscriptionId, SHOPIFY_ACTOR, { sendInvite: true });
      if (p.manual) return { note: `${map.sku}: cliente y licencia creados, pagado hasta ${until}. ${product.name} se da de alta a mano.` };
      if (p.pending) return { note: `${map.sku}: cliente y licencia creados, pagado hasta ${until}. La instalación de ${product.name} se está creando (el avance se ve en la ficha).` };
    } catch (e) {
      return {
        note: `${map.sku}: cliente y licencia creados, pagado hasta ${until}`,
        error: `Pago registrado, pero falló el alta en ${product.name}: ${e instanceof Error ? e.message : String(e)}. Reintentá con "Sincronizar" en la ficha.`,
      };
    }
  }
  const r = await recompute(subscriptionId, SHOPIFY_ACTOR, { force: true });
  await audit(SHOPIFY_ACTOR, "shopify.order.applied", "Subscription", subscriptionId, { customerId, meta: { status: r.to, synced: r.synced } });
  const base = created ? `${map.sku}: cliente y licencia creados y alta hecha en ${product.name}` : `${map.sku}: renovación aplicada`;
  if (r.syncError) return { note: `${base}, pagado hasta ${until}`, error: `No se pudo sincronizar con ${product.name}: ${r.syncError}` };
  return { note: `${base}, pagado hasta ${until}` };
}

// ── Cancelaciones y reembolsos: nunca cortan solos ──

function refundReview(s: RefundSummary) {
  return { motivo: "reembolso" as const, orderId: s.orderId, key: `${s.orderId}:${s.refundId}`, monto: s.amount, moneda: s.currency };
}

async function askReview(r: { motivo: "reembolso" | "cancelacion"; orderId: string; key: string; monto: string | null; moneda: string | null }): Promise<Outcome> {
  const lines = await db.shopifyOrderLine.findMany({
    where: { orderId: r.orderId },
    include: { subscription: { select: { id: true, customerId: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (!lines.length) return { status: "IGNORADO", result: "El pedido no corresponde a ninguna licencia de HQ", error: null };
  const first = lines[0]!;
  const que = r.motivo === "reembolso" ? `un reembolso${r.monto ? ` de ${r.monto} ${r.moneda ?? ""}`.trimEnd() : ""}` : "una cancelación";
  const created = await proposeApproval(SHOPIFY_ACTOR, {
    action: "shopify.revisar_reembolso",
    payload: { orderId: r.orderId, orderName: first.orderName, motivo: r.motivo, monto: r.monto, moneda: r.moneda },
    reason: `Shopify: el pedido ${first.orderName} tuvo ${que}. HQ no cambió nada: revisá si corresponde dar de baja o anular la factura.`,
    customerId: first.subscription.customerId,
    subscriptionId: first.subscription.id,
    dedupeKey: `shopify:${r.motivo}:${r.key}`,
  });
  return { status: "PROCESADO", result: created ? "Se pidió una aprobación para revisarlo" : "Ya había una aprobación pendiente para revisarlo", error: null };
}
