// Recalcula el estado de cada suscripción con lifecycle.ts y se lo empuja al producto.
import type { Prisma, SubscriptionStatus } from "@prisma/client";
import { db } from "./db";
import { audit, type Actor } from "./audit";
import { todayFor } from "./dates";
import { nextStatus, noticeFor } from "./lifecycle";
import { adapterFor, type SubWithRelations } from "./products";
import { proposeApproval } from "./approvals";
import { kickInstallation, startInstallation } from "./installations";

const INCLUDE = { product: true, customer: true } as const;

async function oldestUnpaid(subscriptionId: string) {
  return db.invoice.findFirst({
    where: { subscriptionId, status: { in: ["PENDIENTE", "VENCIDA"] } },
    orderBy: { dueDate: "asc" },
    select: { dueDate: true },
  });
}

export type RecomputeResult = {
  subscriptionId: string;
  from: SubscriptionStatus;
  to: SubscriptionStatus;
  synced: boolean;
  syncError?: string;
  proposedCancel: boolean;
};

/** Recalcula, guarda y sincroniza una suscripción. `force` empuja aunque no haya cambiado. */
export async function recompute(
  subscriptionId: string,
  actor: Actor,
  opts: { today?: Date; force?: boolean } = {},
): Promise<RecomputeResult> {
  const sub = await db.subscription.findUniqueOrThrow({ where: { id: subscriptionId }, include: INCLUDE });
  const today = opts.today ?? todayFor(sub.customer.country);
  const unpaid = await oldestUnpaid(sub.id);
  const r = nextStatus({
    status: sub.status,
    today,
    trialEndsAt: sub.trialEndsAt,
    trialEndBehavior: sub.trialEndBehavior,
    graceDays: sub.graceDays,
    oldestUnpaidDueDate: unpaid?.dueDate ?? null,
    graceExtendedUntil: sub.graceExtendedUntil,
    paidThrough: sub.currentPeriodEnd,
    billingSource: sub.billingSource,
  });

  let current: SubWithRelations = sub;
  if (r.status !== sub.status) {
    current = await db.subscription.update({
      where: { id: sub.id },
      data: { status: r.status, statusChangedAt: new Date() },
      include: INCLUDE,
    });
    await audit(actor, "subscription.status", "Subscription", sub.id, {
      customerId: sub.customerId,
      meta: { from: sub.status, to: r.status, reason: r.reason },
    });
  }

  let proposedCancel = false;
  if (r.proposeCancel) {
    proposedCancel = await proposeApproval(actor, {
      action: "subscription.cancel",
      payload: { subscriptionId: sub.id },
      reason: r.reason,
      customerId: sub.customerId,
      subscriptionId: sub.id,
      dedupeKey: `cancel:${sub.id}`,
    });
  }

  const needsSync = opts.force || current.lastSyncedStatus !== current.status || current.lastSyncError !== null;
  if (!needsSync) return { subscriptionId: sub.id, from: sub.status, to: r.status, synced: false, proposedCancel };
  const s = await sync(current, actor, { today, daysOverdue: r.daysOverdue, dueDate: r.overdueSince ?? unpaid?.dueDate ?? null });
  return { subscriptionId: sub.id, from: sub.status, to: r.status, synced: s.ok, syncError: s.error, proposedCancel };
}

/** Empuja el estado actual al producto. Nunca tira: deja el error guardado en la suscripción. */
export async function sync(
  sub: SubWithRelations,
  actor: Actor,
  ctx: { today: Date; daysOverdue: number; dueDate: Date | null },
): Promise<{ ok: boolean; error?: string }> {
  // Datos ya borrados en el producto: no queda nada que sincronizar.
  if (sub.dataDeletedAt) return { ok: true };
  const adapter = adapterFor(sub.product);
  try {
    const out = await adapter.pushState(
      sub,
      {
        status: sub.status,
        note: noticeFor(sub.status, { daysOverdue: ctx.daysOverdue, graceDays: sub.graceDays, dueDate: ctx.dueDate }),
        paidUntil: sub.currentPeriodEnd,
        plan: sub.plan,
        maxProperties: sub.maxProperties,
      },
      ctx.today,
    );
    const data: Prisma.SubscriptionUpdateInput = out.synced
      ? { lastSyncAt: new Date(), lastSyncedStatus: sub.status, lastSyncError: null }
      : out.manual
        ? { lastSyncError: null, lastSyncedStatus: sub.status }
        : { lastSyncError: out.detail ?? "No sincronizado" };
    await db.subscription.update({ where: { id: sub.id }, data });
    await audit(actor, out.manual ? "subscription.sync.manual" : "subscription.sync", "Subscription", sub.id, {
      customerId: sub.customerId,
      meta: { status: sub.status, replay: out.replay ?? false, detail: out.detail ?? null },
    });
    return { ok: out.synced || !!out.manual };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await db.subscription.update({ where: { id: sub.id }, data: { lastSyncError: error.slice(0, 300) } });
    await audit(actor, "subscription.sync.error", "Subscription", sub.id, {
      customerId: sub.customerId,
      meta: { status: sub.status, error: error.slice(0, 300) },
    });
    return { ok: false, error };
  }
}

/** Alta en el producto: crea la instancia remota y guarda su id. */
export async function provision(subscriptionId: string, actor: Actor, opts: { sendInvite: boolean }) {
  const sub = await db.subscription.findUniqueOrThrow({ where: { id: subscriptionId }, include: INCLUDE });
  if (sub.remoteOrgId) return { remoteOrgId: sub.remoteOrgId, manual: false, pending: false };
  const adapter = adapterFor(sub.product);
  if (adapter.installs) {
    // Instalación propia: el alta tarda minutos. Queda registrada y sigue sola; el avance se ve en la ficha.
    const installation = await startInstallation(sub.id, actor, opts);
    kickInstallation(installation.id, actor);
    return { remoteOrgId: null, manual: false, pending: installation.status !== "LISTA" };
  }
  try {
    const r = await adapter.createInstance(sub, opts);
    await db.subscription.update({
      where: { id: sub.id },
      data: {
        remoteOrgId: r.remoteOrgId,
        lastSyncAt: r.manual ? null : new Date(),
        lastSyncedStatus: sub.status,
        lastSyncError: null,
      },
    });
    await audit(actor, r.manual ? "subscription.provision.manual" : "subscription.provision", "Subscription", sub.id, {
      customerId: sub.customerId,
      meta: { remoteOrgId: r.remoteOrgId, product: sub.product.code },
    });
    return { remoteOrgId: r.remoteOrgId, manual: !!r.manual, pending: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await db.subscription.update({ where: { id: sub.id }, data: { lastSyncError: error.slice(0, 300) } });
    await audit(actor, "subscription.provision.error", "Subscription", sub.id, {
      customerId: sub.customerId,
      meta: { error: error.slice(0, 300) },
    });
    throw e;
  }
}
