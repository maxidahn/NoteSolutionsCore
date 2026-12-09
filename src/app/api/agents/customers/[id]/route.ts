import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { plain } from "@/lib/serialize";

export const dynamic = "force-dynamic";

/** Ficha para agentes: sin secretos ni datos de configuración de los productos. */
export const GET = agentRoute<{ id: string }>("customers:read", async ({ agent, params }) => {
  const canSeeInvoices = agent.permissions.includes("invoices:read");
  const c = await db.customer.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      name: true,
      country: true,
      currency: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
      legalName: true,
      taxId: true,
      subscriptions: {
        select: {
          id: true,
          plan: true,
          status: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          graceExtendedUntil: true,
          remoteOrgId: true,
          product: { select: { code: true, name: true } },
        },
      },
      invoices: canSeeInvoices
        ? { select: { id: true, period: true, amount: true, currency: true, dueDate: true, status: true }, orderBy: { dueDate: "desc" }, take: 12 }
        : false,
      tickets: { select: { id: true, subject: true, status: true, priority: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 10 },
    },
  });
  if (!c) throw new AgentHttpError(404, "not_found", "No existe ese cliente");
  return { customer: plain(c) };
});
