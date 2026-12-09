import { z } from "zod";
import type { TicketStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
const STATUSES: TicketStatus[] = ["ABIERTO", "EN_CURSO", "ESPERANDO_CLIENTE", "RESUELTO", "CERRADO"];

export const GET = agentRoute("tickets:read", async ({ req }) => {
  const s = req.nextUrl.searchParams.get("status") as TicketStatus | null;
  const tickets = await db.ticket.findMany({
    where: s && STATUSES.includes(s) ? { status: s } : { status: { in: ["ABIERTO", "EN_CURSO", "ESPERANDO_CLIENTE"] } },
    include: { customer: { select: { id: true, name: true } }, messages: { orderBy: { createdAt: "asc" } } },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  return { tickets };
});

const createSchema = z.object({
  customerId: z.string().min(1).optional(),
  subscriptionId: z.string().min(1).optional(),
  channel: z.enum(["CHAT", "MAIL", "WHATSAPP", "TELEFONO", "PORTAL"]),
  subject: z.string().trim().min(3).max(200),
  priority: z.enum(["BAJA", "NORMAL", "ALTA", "URGENTE"]).default("NORMAL"),
  message: z.object({ from: z.enum(["CLIENTE", "AGENTE"]), authorName: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(10_000) }),
});

export const POST = agentRoute("tickets:write", async ({ agent, json }) => {
  const r = createSchema.safeParse(json);
  if (!r.success) throw new AgentHttpError(422, "invalid", r.error.issues[0]?.message ?? "Datos inválidos");
  const d = r.data;
  if (d.customerId && !(await db.customer.findUnique({ where: { id: d.customerId }, select: { id: true } })))
    throw new AgentHttpError(404, "not_found", "No existe ese cliente");
  const t = await db.ticket.create({
    data: {
      customerId: d.customerId,
      subscriptionId: d.subscriptionId,
      channel: d.channel,
      subject: d.subject,
      priority: d.priority,
      createdByType: "AGENTE",
      createdBy: agent.actor.name,
      messages: { create: { authorType: d.message.from, authorName: d.message.authorName, body: d.message.body } },
    },
  });
  await audit(agent.actor, "ticket.create", "Ticket", t.id, { customerId: d.customerId });
  return { ticket: t };
});
