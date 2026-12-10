// Lectura de los avisos de Shopify y cálculos de fechas e importes. Funciones puras, sin base ni red.
import { Prisma, type BillingCycle, type Country, type Currency, type ProductCode } from "@prisma/client";
import { z } from "zod";

const id = z.union([z.number(), z.string()]).transform((v) => String(v));
const text = z.string().nullish().transform((v) => (v ?? "").trim());
const money = z.union([z.string(), z.number()]).transform((v) => String(v));

/** Temas que HQ atiende. El resto se responde 200 y se registra como ignorado. */
export const HANDLED_TOPICS = ["orders/paid", "orders/cancelled", "refunds/create"] as const;
export type HandledTopic = (typeof HANDLED_TOPICS)[number];
export function isHandledTopic(t: string): t is HandledTopic {
  return (HANDLED_TOPICS as readonly string[]).includes(t);
}

const orderSchema = z.object({
  id,
  name: text,
  email: text,
  contact_email: text,
  currency: z.string().trim().toUpperCase(),
  total_price: money.optional(),
  customer: z
    .object({ id, email: text, first_name: text, last_name: text })
    .nullish(),
  billing_address: z
    .object({ company: text, country_code: text, name: text })
    .nullish(),
  line_items: z.array(
    z.object({
      id,
      sku: text,
      title: text,
      quantity: z.number().int().min(0),
      price: money,
      discount_allocations: z.array(z.object({ amount: money })).default([]),
    }),
  ),
});

const refundSchema = z.object({
  id,
  order_id: id,
  transactions: z.array(z.object({ amount: money, currency: z.string().nullish(), kind: z.string().nullish(), status: z.string().nullish() })).default([]),
});

export type OrderLine = { id: string; sku: string; title: string; quantity: number; unitPrice: string; amount: string };
export type OrderSummary = {
  kind: "order";
  orderId: string;
  orderName: string;
  email: string;
  currency: string;
  total: string | null;
  customer: { id: string; email: string; name: string } | null;
  company: string;
  countryCode: string;
  lines: OrderLine[];
};
export type RefundSummary = { kind: "refund"; refundId: string; orderId: string; amount: string; currency: string | null };
export type ShopifySummary = OrderSummary | RefundSummary;

/** Se queda solo con lo necesario (sin dirección, teléfono ni datos de pago). Tira si el aviso no tiene la forma esperada. */
export function summarize(topic: HandledTopic, payload: unknown): ShopifySummary {
  if (topic === "refunds/create") {
    const r = refundSchema.parse(payload);
    const amount = r.transactions
      .filter((t) => (t.kind ?? "refund") === "refund" && (t.status ?? "success") === "success")
      .reduce((acc, t) => acc.plus(new Prisma.Decimal(t.amount)), new Prisma.Decimal(0));
    return { kind: "refund", refundId: r.id, orderId: r.order_id, amount: amount.toFixed(2), currency: r.transactions[0]?.currency ?? null };
  }
  const o = orderSchema.parse(payload);
  const name = o.customer ? `${o.customer.first_name} ${o.customer.last_name}`.trim() : "";
  return {
    kind: "order",
    orderId: o.id,
    orderName: o.name || `#${o.id}`,
    email: (o.email || o.contact_email || o.customer?.email || "").toLowerCase(),
    currency: o.currency,
    total: o.total_price ?? null,
    customer: o.customer ? { id: o.customer.id, email: o.customer.email.toLowerCase(), name: name || o.billing_address?.name || "" } : null,
    company: o.billing_address?.company ?? "",
    countryCode: (o.billing_address?.country_code ?? "").toUpperCase(),
    lines: o.line_items.map((l) => ({
      id: l.id,
      sku: l.sku,
      title: l.title,
      quantity: l.quantity,
      unitPrice: new Prisma.Decimal(l.price).toFixed(2),
      amount: lineAmount(l.price, l.quantity, l.discount_allocations.map((d) => d.amount)).toFixed(2),
    })),
  };
}

/** Importe cobrado por una línea: precio × cantidad menos sus descuentos (nunca negativo). */
export function lineAmount(price: string, quantity: number, discounts: string[]): Prisma.Decimal {
  const gross = new Prisma.Decimal(price).times(quantity);
  const off = discounts.reduce((acc, d) => acc.plus(new Prisma.Decimal(d)), new Prisma.Decimal(0));
  const net = gross.minus(off);
  return net.isNegative() ? new Prisma.Decimal(0) : net;
}

export function currencyOf(code: string): Currency | null {
  return code === "ARS" || code === "MXN" || code === "USD" ? code : null;
}

/** País del cliente: el de facturación; si no hay, por la moneda; si tampoco, el del producto. */
export function countryFor(countryCode: string, currency: string, product: ProductCode): Country {
  if (countryCode === "AR" || countryCode === "MX") return countryCode;
  if (currency === "ARS") return "AR";
  if (currency === "MXN") return "MX";
  return product === "ALDIA" ? "AR" : "MX";
}

export function cycleFor(months: number): BillingCycle {
  return months > 0 && months % 12 === 0 ? "ANUAL" : "MENSUAL";
}

/** Suma meses calendario (UTC). Si el día no existe en el mes de destino, queda el último día (31/01 + 1 → 28/02). */
export function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

/** Nuevo período pagado: desde el "pagado hasta" si sigue vigente; si ya pasó (o no había), desde hoy. */
export function extendPeriod(paidUntil: Date | null, today: Date, months: number): { start: Date; end: Date } {
  const start = paidUntil && paidUntil.getTime() > today.getTime() ? paidUntil : today;
  return { start, end: addMonths(start, months) };
}

/** Nombre del cliente en HQ: la empresa de la facturación o, si no hay, el nombre del comprador o su mail. */
export function customerName(s: OrderSummary): string {
  return (s.company || s.customer?.name || s.email || `Cliente Shopify ${s.customer?.id ?? s.orderId}`).slice(0, 120);
}
