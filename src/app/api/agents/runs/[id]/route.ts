import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { cierreSchema } from "@/lib/agents/runs";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Cierra una corrida propia con su resultado, entregable y costo. */
export const PATCH = agentRoute<{ id: string }>("runs:write", async ({ agent, params, json }) => {
  const p = cierreSchema.safeParse(json);
  if (!p.success) throw new AgentHttpError(400, "invalid", p.error.issues.map((i) => i.message).join("; "));
  const run = await db.agentRun.findUnique({ where: { id: params.id } });
  if (!run || run.agentTokenId !== agent.token.id) throw new AgentHttpError(404, "not_found", "Corrida inexistente");
  if (run.status !== "EN_CURSO") throw new AgentHttpError(409, "closed", "La corrida ya está cerrada");
  const cerrada = await db.agentRun.update({ where: { id: run.id }, data: { ...p.data, finishedAt: new Date() } });
  await audit(agent.actor, "agent.run.finish", "AgentRun", run.id, { meta: { task: run.task, status: cerrada.status } });
  return { id: cerrada.id, status: cerrada.status };
});
