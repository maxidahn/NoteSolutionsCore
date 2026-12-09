import { agentRoute } from "@/lib/agents/auth";
import { ROLE_CAN_REQUEST, ROLE_LABEL } from "@/lib/agents/permissions";

export const dynamic = "force-dynamic";

export const GET = agentRoute("customers:read", async ({ agent }) => ({
  name: agent.token.name,
  role: agent.token.role,
  roleLabel: ROLE_LABEL[agent.token.role],
  permissions: agent.permissions,
  canRequest: ROLE_CAN_REQUEST[agent.token.role],
}));
