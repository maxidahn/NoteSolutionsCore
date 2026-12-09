import { z } from "zod";
import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const schema = z.object({
  status: z.enum(["ABIERTO", "EN_CURSO", "ESPERANDO_CLIENTE", "RESUELTO", "CERRADO"]).optional(),
  priority: z.enum(["BAJA", "NORMAL", "ALTA", "URGENTE"]).optional(),
});

export const PATCH = agentRoute<{ id: string }>("tickets:write", async ({ agent, params, json }) => {
  const r = schema.safeParse(json);
  if (!r.success || !Object.keys(r.data).length) throw new AgentHttpError(422, "invalid", "Indicá estado o prioridad");
  const t = await db.ticket.findUnique({ where: { id: params.id } });
  if (!t) throw new AgentHttpError(404, "not_found", "No existe ese ticket");
  const updated = await db.ticket.update({ where: { id: t.id }, data: r.data });
  await audit(agent.actor, "ticket.update", "Ticket", t.id, { customerId: t.customerId, meta: r.data });
  return { ticket: updated };
});
