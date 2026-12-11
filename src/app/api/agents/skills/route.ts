import { agentRoute } from "@/lib/agents/auth";
import { MANIFIESTO, MARCAS } from "@/lib/agents/skills";

export const dynamic = "force-dynamic";

/** El manifiesto del agente que llama: sus skills, conectores, rutinas y las marcas que atiende HQ. */
export const GET = agentRoute("skills:read", async ({ agent }) => ({ role: agent.token.role, marcas: MARCAS, ...MANIFIESTO[agent.token.role] }));
