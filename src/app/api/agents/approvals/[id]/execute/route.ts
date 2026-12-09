// Ejecutar una acción ya aprobada. Pasa por exigirAprobacion(): si no está APROBADA, responde 403.
import { agentRoute } from "@/lib/agents/auth";
import { executeApproval } from "@/lib/approvals";

export const dynamic = "force-dynamic";

export const POST = agentRoute<{ id: string }>("approvals:create", async ({ agent, params }) => {
  const result = await executeApproval(params.id, agent.actor);
  return { ok: true, result };
});
