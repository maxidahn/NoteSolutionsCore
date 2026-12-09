import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { adapterFor } from "@/lib/products";

export const dynamic = "force-dynamic";

export const GET = agentRoute<{ id: string }>("usage:read", async ({ params }) => {
  const sub = await db.subscription.findUnique({ where: { id: params.id }, include: { product: true, customer: true } });
  if (!sub) throw new AgentHttpError(404, "not_found", "No existe esa suscripción");
  try {
    return { subscriptionId: sub.id, status: sub.status, usage: await adapterFor(sub.product).usage(sub) };
  } catch (e) {
    throw new AgentHttpError(502, "product_unavailable", e instanceof Error ? e.message : "El producto no responde");
  }
});
