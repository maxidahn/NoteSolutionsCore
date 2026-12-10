// Aprobaciones: toda acción sensible se ejecuta SOLO a través de executeApproval, que llama a
// exigirAprobacion(). Sin una aprobación APROBADA, vigente, de la misma acción y con el mismo contenido,
// falla. La puerta está en el código, no en las instrucciones de los agentes.
import { Prisma, type Approval } from "@prisma/client";
import { z } from "zod";
import { db } from "./db";
import { addDays, todayFor } from "./dates";
import { audit, type Actor } from "./audit";

export class SinAprobacion extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SinAprobacion";
  }
}

/** Acciones que exigen aprobación humana, con la forma de su contenido. */
export const ACTIONS = {
  "subscription.cancel": {
    label: "Dar de baja una suscripción",
    schema: z.object({ subscriptionId: z.string().min(1) }),
  },
  "grace.extend": {
    label: "Extender la gracia",
    schema: z.object({ subscriptionId: z.string().min(1), days: z.number().int().min(1).max(30) }),
  },
  "invoice.void": {
    label: "Anular una factura",
    schema: z.object({ invoiceId: z.string().min(1) }),
  },
  "customer.update": {
    label: "Cambiar datos del cliente",
    schema: z.object({
      customerId: z.string().min(1),
      changes: z
        .object({
          contactName: z.string().max(120),
          contactEmail: z.email().max(254),
          contactPhone: z.string().max(40),
          legalName: z.string().max(160),
          taxId: z.string().max(40),
          address: z.string().max(300),
        })
        .partial()
        .refine((c) => Object.keys(c).length > 0, "Sin cambios"),
    }),
  },
  borrar_datos: {
    label: "Borrar los datos del cliente en el producto",
    schema: z.object({ subscriptionId: z.string().min(1) }),
  },
  /** Lo pide solo el sistema al llegar una cancelación o un reembolso de Shopify. No cambia nada: es un aviso con decisión. */
  "shopify.revisar_reembolso": {
    label: "Revisar un reembolso o cancelación de Shopify",
    schema: z.object({
      orderId: z.string().min(1),
      orderName: z.string(),
      motivo: z.enum(["reembolso", "cancelacion"]),
      monto: z.string().nullable(),
      moneda: z.string().nullable(),
    }),
  },
} as const;

export type ActionName = keyof typeof ACTIONS;
export const ACTION_NAMES = Object.keys(ACTIONS) as ActionName[];

export function isAction(a: string): a is ActionName {
  return a in ACTIONS;
}

/** Vence a los 7 días si nadie la decide. */
const APPROVAL_TTL_DAYS = 7;

/** Crea un pedido de aprobación. Devuelve false si ya había uno pendiente igual (dedupeKey). */
export async function proposeApproval(
  actor: Actor,
  p: {
    action: ActionName;
    payload: unknown;
    reason: string;
    customerId?: string | null;
    subscriptionId?: string | null;
    dedupeKey?: string;
  },
): Promise<boolean> {
  const payload = ACTIONS[p.action].schema.parse(p.payload);
  try {
    const a = await db.approval.create({
      data: {
        action: p.action,
        payload: payload as Prisma.InputJsonValue,
        reason: p.reason.slice(0, 500),
        requestedByType: actor.type,
        requestedBy: actor.name,
        customerId: p.customerId ?? null,
        subscriptionId: p.subscriptionId ?? null,
        dedupeKey: p.dedupeKey ?? null,
        expiresAt: addDays(new Date(), APPROVAL_TTL_DAYS),
      },
    });
    await audit(actor, "approval.request", "Approval", a.id, { customerId: p.customerId, meta: { action: p.action } });
    return true;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

function sameContent(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y)).map(([k, w]) => [k, sortKeys(w)]));
  return v;
}

/**
 * La puerta. Tira SinAprobacion salvo que exista una aprobación APROBADA, sin ejecutar, sin vencer,
 * de esa acción y con exactamente ese contenido.
 */
export async function exigirAprobacion(approvalId: string, action: ActionName, payload: unknown): Promise<Approval> {
  const a = await db.approval.findUnique({ where: { id: approvalId } });
  if (!a) throw new SinAprobacion("No existe esa aprobación");
  if (a.action !== action) throw new SinAprobacion("La aprobación es de otra acción");
  if (a.status !== "APROBADA") throw new SinAprobacion(`La aprobación está ${a.status.toLowerCase()}`);
  if (a.executedAt) throw new SinAprobacion("La aprobación ya se usó");
  if (a.expiresAt && a.expiresAt.getTime() < Date.now()) throw new SinAprobacion("La aprobación venció");
  if (!sameContent(a.payload, payload)) throw new SinAprobacion("El contenido no coincide con lo aprobado");
  return a;
}

/** Ejecuta una acción aprobada. Única forma de correr una acción sensible. */
export async function executeApproval(approvalId: string, actor: Actor): Promise<Record<string, unknown>> {
  const pending = await db.approval.findUnique({ where: { id: approvalId } });
  if (!pending || !isAction(pending.action)) throw new SinAprobacion("Acción desconocida");
  const action = pending.action;
  const payload = ACTIONS[action].schema.parse(pending.payload);
  await exigirAprobacion(approvalId, action, payload);

  // Se marca usada antes de ejecutar: si dos pedidos llegan juntos, solo uno pasa.
  const claimed = await db.approval.updateMany({
    where: { id: approvalId, status: "APROBADA", executedAt: null },
    data: { executedAt: new Date() },
  });
  if (claimed.count !== 1) throw new SinAprobacion("La aprobación ya se usó");

  let result: Record<string, unknown>;
  try {
    result = await runAction(action, payload as never, actor);
  } catch (e) {
    // Falló antes de completar: se libera para poder reintentarla (las llamadas a productos son idempotentes).
    const error = e instanceof Error ? e.message : String(e);
    await db.approval.update({
      where: { id: approvalId },
      data: { executedAt: null, executionResult: { error: error.slice(0, 300) } },
    });
    await audit(actor, `action.${action}.error`, "Approval", approvalId, { customerId: pending.customerId, meta: { error: error.slice(0, 300) } });
    throw e;
  }
  await db.approval.update({
    where: { id: approvalId },
    data: { status: "EJECUTADA", executionResult: result as Prisma.InputJsonValue },
  });
  await audit(actor, `action.${action}`, "Approval", approvalId, { customerId: pending.customerId, meta: { payload, result } as Prisma.InputJsonValue });
  return result;
}

async function runAction(action: ActionName, payload: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>> {
  const { recompute } = await import("./subscriptions");
  switch (action) {
    case "subscription.cancel": {
      const id = String(payload.subscriptionId);
      await db.subscription.update({
        where: { id },
        data: { status: "CANCELADA", cancelledAt: new Date(), statusChangedAt: new Date() },
      });
      const r = await recompute(id, actor, { force: true });
      return { status: "CANCELADA", synced: r.synced, syncError: r.syncError ?? null };
    }
    case "grace.extend": {
      const id = String(payload.subscriptionId);
      const sub = await db.subscription.findUniqueOrThrow({ where: { id }, include: { customer: true } });
      const until = addDays(todayFor(sub.customer.country), Number(payload.days));
      await db.subscription.update({ where: { id }, data: { graceExtendedUntil: until } });
      const r = await recompute(id, actor, { force: true });
      return { graceExtendedUntil: until.toISOString().slice(0, 10), status: r.to, synced: r.synced };
    }
    case "invoice.void": {
      const inv = await db.invoice.update({ where: { id: String(payload.invoiceId) }, data: { status: "ANULADA" } });
      const r = await recompute(inv.subscriptionId, actor);
      return { invoiceId: inv.id, status: "ANULADA", subscriptionStatus: r.to };
    }
    case "customer.update": {
      const c = await db.customer.update({
        where: { id: String(payload.customerId) },
        data: payload.changes as Prisma.CustomerUpdateInput,
      });
      return { customerId: c.id, updated: Object.keys(payload.changes as object) };
    }
    case "shopify.revisar_reembolso":
      // Aprobar es marcarlo como revisado. Si corresponde, la baja o la anulación se piden aparte desde la ficha.
      return { revisado: true, cambios: "ninguno" };
    case "borrar_datos": {
      const { adapterFor } = await import("./products");
      const sub = await db.subscription.findUniqueOrThrow({
        where: { id: String(payload.subscriptionId) },
        include: { product: true, customer: true },
      });
      if (sub.status !== "CANCELADA") throw new Error("Solo se borran los datos de una suscripción dada de baja");
      if (sub.dataDeletedAt) throw new Error("Los datos ya se borraron");
      const r = await adapterFor(sub.product).deleteInstance(sub);
      if (r.manual) return { manual: true, detail: "Borrar a mano en la instalación del cliente" };
      await db.subscription.update({
        where: { id: sub.id },
        data: { dataDeletedAt: new Date(), remoteOrgId: null, lastSyncError: null },
      });
      return { deleted: true, remoteOrgId: sub.remoteOrgId, ...(r.detail ?? {}) };
    }
  }
}

/** El dueño decide. Si aprueba, la acción se ejecuta en el momento. */
export async function decideApproval(
  approvalId: string,
  owner: Actor,
  decision: "APROBADA" | "RECHAZADA",
  note?: string,
): Promise<{ executed: boolean; result?: Record<string, unknown>; error?: string }> {
  const r = await db.approval.updateMany({
    where: { id: approvalId, status: "PENDIENTE" },
    data: { status: decision, decidedBy: owner.name, decidedAt: new Date(), decisionNote: note?.slice(0, 300) || null },
  });
  if (r.count !== 1) throw new Error("La aprobación ya no está pendiente");
  const a = await db.approval.findUniqueOrThrow({ where: { id: approvalId } });
  // Libera la clave de duplicados: se puede volver a pedir más adelante.
  if (a.dedupeKey) await db.approval.update({ where: { id: a.id }, data: { dedupeKey: null } });
  await audit(owner, decision === "APROBADA" ? "approval.approve" : "approval.reject", "Approval", a.id, {
    customerId: a.customerId,
    meta: { action: a.action },
  });
  if (decision === "RECHAZADA") return { executed: false };
  try {
    return { executed: true, result: await executeApproval(a.id, owner) };
  } catch (e) {
    return { executed: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Pendientes que pasaron su vencimiento → VENCIDA. */
export async function expireApprovals(): Promise<number> {
  const stale = await db.approval.findMany({
    where: { status: "PENDIENTE", expiresAt: { lt: new Date() } },
    select: { id: true },
  });
  if (!stale.length) return 0;
  await db.approval.updateMany({
    where: { id: { in: stale.map((s) => s.id) } },
    data: { status: "VENCIDA", dedupeKey: null },
  });
  return stale.length;
}
