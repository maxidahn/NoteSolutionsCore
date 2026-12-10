// Facturación de HQ: genera las facturas de cada período, marca vencidas y registra pagos.
import { Prisma, type Subscription } from "@prisma/client";
import { db } from "./db";
import { addDays, monthPeriod, todayFor, yearPeriod } from "./dates";
import { audit, type Actor } from "./audit";

/** Día del mes en que vence la factura de un período mensual (si no hay prueba que termine después). */
export const DUE_DAY = 10;

const BILLABLE = ["PRUEBA", "ACTIVA", "GRACIA", "SUSPENDIDA", "BLOQUEADA"] as const;

/** Período a facturar para la suscripción en la fecha dada, o null si todavía no corresponde. */
export function periodFor(sub: Pick<Subscription, "cycle" | "trialEndsAt" | "createdAt">, today: Date) {
  const p = sub.cycle === "ANUAL" ? yearPeriod(today) : monthPeriod(today);
  // Durante la prueba no se factura; la primera factura vence al terminar la prueba.
  if (sub.trialEndsAt && sub.trialEndsAt.getTime() >= p.end.getTime()) return null;
  const standardDue = addDays(p.start, DUE_DAY - 1);
  const due = sub.trialEndsAt && sub.trialEndsAt.getTime() > standardDue.getTime() ? sub.trialEndsAt : standardDue;
  return { ...p, dueDate: due };
}

/** Crea las facturas del período en curso que falten. Idempotente (una por suscripción y período). */
export async function generateInvoices(actor: Actor, todayOverride?: Date): Promise<number> {
  const subs = await db.subscription.findMany({
    // Las cobradas por Shopify no llevan facturas por período: cada pedido pagado genera la suya.
    where: { status: { in: [...BILLABLE] }, billingSource: "HQ" },
    include: { customer: { select: { country: true } } },
  });
  let created = 0;
  for (const sub of subs) {
    const today = todayOverride ?? todayFor(sub.customer.country);
    const p = periodFor(sub, today);
    if (!p) continue;
    // Si ya pagó por adelantado este período, no se factura.
    if (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() >= p.end.getTime()) continue;
    try {
      const inv = await db.invoice.create({
        data: {
          customerId: sub.customerId,
          subscriptionId: sub.id,
          period: p.period,
          periodStart: p.start,
          periodEnd: p.end,
          amount: sub.price,
          currency: sub.currency,
          dueDate: p.dueDate,
        },
      });
      created++;
      await audit(actor, "invoice.create", "Invoice", inv.id, {
        customerId: sub.customerId,
        meta: { period: p.period, amount: sub.price.toString(), currency: sub.currency },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
  }
  return created;
}

/** PENDIENTE con vencimiento pasado → VENCIDA. */
export async function markOverdue(todayOverride?: Date): Promise<number> {
  const today = todayOverride ?? todayFor("AR");
  const r = await db.invoice.updateMany({
    where: { status: "PENDIENTE", dueDate: { lt: today } },
    data: { status: "VENCIDA" },
  });
  return r.count;
}

export type PaymentInput = {
  invoiceId: string;
  amount: Prisma.Decimal | number | string;
  method: string;
  providerRef?: string | null;
  paidAt?: Date;
};

/** Registra un pago de una factura. Si cubre el total la marca PAGADA y corre el "pagado hasta". */
export async function recordPayment(actor: Actor, input: PaymentInput) {
  return db.$transaction(async (tx) => {
    const inv = await tx.invoice.findUnique({ where: { id: input.invoiceId } });
    if (!inv) throw new Error("No existe esa factura");
    if (inv.status === "ANULADA" || inv.status === "PAGADA") throw new Error("La factura no admite pagos");
    const amount = new Prisma.Decimal(input.amount);
    if (amount.lte(0)) throw new Error("El importe tiene que ser mayor a cero");
    const payment = await tx.payment.create({
      data: {
        customerId: inv.customerId,
        invoiceId: inv.id,
        amount,
        currency: inv.currency,
        method: input.method,
        providerRef: input.providerRef ?? null,
        paidAt: input.paidAt ?? new Date(),
        recordedBy: actor.name,
      },
    });
    const paid = await tx.payment.aggregate({ where: { invoiceId: inv.id }, _sum: { amount: true } });
    const fullyPaid = (paid._sum.amount ?? new Prisma.Decimal(0)).gte(inv.amount);
    if (fullyPaid) {
      await tx.invoice.update({ where: { id: inv.id }, data: { status: "PAGADA", paidAt: payment.paidAt } });
      const sub = await tx.subscription.findUniqueOrThrow({ where: { id: inv.subscriptionId } });
      if (!sub.currentPeriodEnd || sub.currentPeriodEnd.getTime() < inv.periodEnd.getTime())
        await tx.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: inv.periodEnd } });
    }
    await tx.auditLog.create({
      data: {
        actorType: actor.type,
        actor: actor.name,
        action: "payment.record",
        entity: "Payment",
        entityId: payment.id,
        customerId: inv.customerId,
        meta: { invoiceId: inv.id, amount: amount.toString(), method: input.method, fullyPaid },
      },
    });
    return { payment, fullyPaid, subscriptionId: inv.subscriptionId };
  });
}
