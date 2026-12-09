import { z } from "zod";
import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";

export const dynamic = "force-dynamic";

const schema = z.object({
  from: z.enum(["CLIENTE", "AGENTE"]),
  authorName: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(10_000),
  internal: z.boolean().default(false),
});

export const POST = agentRoute<{ id: string }>("tickets:write", async ({ params, json }) => {
  const r = schema.safeParse(json);
  if (!r.success) throw new AgentHttpError(422, "invalid", r.error.issues[0]?.message ?? "Datos inválidos");
  const t = await db.ticket.findUnique({ where: { id: params.id }, select: { id: true, status: true } });
  if (!t) throw new AgentHttpError(404, "not_found", "No existe ese ticket");
  const m = await db.ticketMessage.create({
    data: { ticketId: t.id, authorType: r.data.from, authorName: r.data.authorName, body: r.data.body, internal: r.data.internal },
  });
  const status = r.data.from === "CLIENTE" && (t.status === "ESPERANDO_CLIENTE" || t.status === "RESUELTO") ? "ABIERTO" : undefined;
  await db.ticket.update({ where: { id: t.id }, data: { updatedAt: new Date(), ...(status ? { status } : {}) } });
  return { message: m };
});
