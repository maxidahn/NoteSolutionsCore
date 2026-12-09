// Recordatorio de pago: el agente de Pagos lo manda solo (no exige aprobación). Máximo uno cada 3 días por factura.
import { db } from "@/lib/db";
import { AgentHttpError, agentRoute } from "@/lib/agents/auth";
import { audit } from "@/lib/audit";
import { escapeHtml, sendEmail } from "@/lib/email";
import { formatDay } from "@/lib/dates";
import { formatMoney } from "@/lib/format";

export const dynamic = "force-dynamic";
const MIN_HOURS_BETWEEN = 72;

export const POST = agentRoute<{ id: string }>("invoices:remind", async ({ agent, params }) => {
  const inv = await db.invoice.findUnique({ where: { id: params.id }, include: { customer: true, subscription: { include: { product: true } } } });
  if (!inv) throw new AgentHttpError(404, "not_found", "No existe esa factura");
  if (inv.status !== "PENDIENTE" && inv.status !== "VENCIDA") throw new AgentHttpError(409, "not_due", "La factura no está impaga");
  if (!inv.customer.contactEmail) throw new AgentHttpError(409, "no_email", "El cliente no tiene mail de contacto");
  if (inv.lastReminderAt && Date.now() - inv.lastReminderAt.getTime() < MIN_HOURS_BETWEEN * 3_600_000)
    throw new AgentHttpError(429, "too_soon", "Ya se mandó un recordatorio hace menos de 3 días");

  const total = formatMoney(inv.amount, inv.currency);
  const text = `Hola ${inv.customer.contactName ?? inv.customer.name}: te recordamos la factura de ${inv.subscription.product.name} del período ${inv.period} por ${total}, con vencimiento el ${formatDay(inv.dueDate)}.`;
  const result = await sendEmail({
    to: inv.customer.contactEmail,
    subject: `Recordatorio de pago · ${inv.subscription.product.name} ${inv.period}`,
    text,
    html: `<p>${escapeHtml(text)}</p>`,
  });
  await db.invoice.update({ where: { id: inv.id }, data: { lastReminderAt: new Date() } });
  await audit(agent.actor, "invoice.reminder", "Invoice", inv.id, { customerId: inv.customerId, meta: { result } });
  return { ok: true, result };
});
