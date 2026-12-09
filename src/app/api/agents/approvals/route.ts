import { z } from "zod";
import type { ApprovalStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { ACTIONS, isAction, proposeApproval } from "@/lib/approvals";
import { ROLE_CAN_REQUEST } from "@/lib/agents/permissions";

export const dynamic = "force-dynamic";
const STATUSES: ApprovalStatus[] = ["PENDIENTE", "APROBADA", "RECHAZADA", "VENCIDA", "EJECUTADA"];

export const GET = agentRoute("approvals:read", async ({ req }) => {
  const s = req.nextUrl.searchParams.get("status") as ApprovalStatus | null;
  const approvals = await db.approval.findMany({
    where: s && STATUSES.includes(s) ? { status: s } : undefined,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return { approvals };
});

const schema = z.object({ action: z.string(), payload: z.unknown(), reason: z.string().trim().min(5).max(500) });

/** Pedir una acción sensible. Pedir no es ejecutar: queda pendiente hasta que decida el dueño. */
export const POST = agentRoute("approvals:create", async ({ agent, json }) => {
  const r = schema.safeParse(json);
  if (!r.success) throw new AgentHttpError(422, "invalid", r.error.issues[0]?.message ?? "Datos inválidos");
  const { action, payload, reason } = r.data;
  if (!isAction(action)) throw new AgentHttpError(422, "unknown_action", "Acción desconocida");
  if (!ROLE_CAN_REQUEST[agent.token.role].includes(action))
    throw new AgentHttpError(403, "forbidden", "Tu rol no puede pedir esa acción");
  const parsed = ACTIONS[action].schema.safeParse(payload);
  if (!parsed.success) throw new AgentHttpError(422, "invalid_payload", parsed.error.issues[0]?.message ?? "Contenido inválido");

  const p = parsed.data as Record<string, unknown>;
  let customerId: string | null = (p.customerId as string) ?? null;
  const subscriptionId: string | null = (p.subscriptionId as string) ?? null;
  if (subscriptionId) {
    const sub = await db.subscription.findUnique({ where: { id: subscriptionId }, select: { customerId: true } });
    if (!sub) throw new AgentHttpError(404, "not_found", "No existe esa suscripción");
    customerId = sub.customerId;
  }
  if (p.invoiceId) {
    const inv = await db.invoice.findUnique({ where: { id: String(p.invoiceId) }, select: { customerId: true } });
    if (!inv) throw new AgentHttpError(404, "not_found", "No existe esa factura");
    customerId = inv.customerId;
  }
  const created = await proposeApproval(agent.actor, {
    action,
    payload: parsed.data,
    reason,
    customerId,
    subscriptionId,
    dedupeKey: `${action}:${JSON.stringify(parsed.data)}`.slice(0, 190),
  });
  if (!created) throw new AgentHttpError(409, "duplicate", "Ya hay un pedido igual pendiente");
  const approval = await db.approval.findFirst({ where: { action, requestedBy: agent.actor.name }, orderBy: { createdAt: "desc" } });
  return { approval, message: "Pedido registrado. Lo decide el dueño." };
});
