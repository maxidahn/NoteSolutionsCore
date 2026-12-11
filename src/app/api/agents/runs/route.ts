import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { inicioSchema, skillsAjenas } from "@/lib/agents/runs";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Abre una corrida. Responde con su id para cerrarla con PATCH /api/agents/runs/{id}. */
export const POST = agentRoute("runs:write", async ({ agent, json }) => {
  const p = inicioSchema.safeParse(json);
  if (!p.success) throw new AgentHttpError(400, "invalid", p.error.issues.map((i) => i.message).join("; "));
  const ajenas = skillsAjenas(agent.token.role, p.data.skills);
  if (ajenas.length) throw new AgentHttpError(403, "forbidden", `Skills fuera de tu manifiesto: ${ajenas.join(", ")}`);
  const run = await db.agentRun.create({
    data: { agentTokenId: agent.token.id, role: agent.token.role, agentName: agent.token.name, ...p.data },
  });
  await audit(agent.actor, "agent.run.start", "AgentRun", run.id, { meta: { task: run.task } });
  return { id: run.id, status: run.status };
});
