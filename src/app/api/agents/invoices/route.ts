import type { InvoiceStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { agentRoute } from "@/lib/agents/auth";
import { plain } from "@/lib/serialize";

export const dynamic = "force-dynamic";
const STATUSES: InvoiceStatus[] = ["PENDIENTE", "PAGADA", "VENCIDA", "ANULADA"];

export const GET = agentRoute("invoices:read", async ({ req }) => {
  const s = req.nextUrl.searchParams.get("status") as InvoiceStatus | null;
  const invoices = await db.invoice.findMany({
    where: s && STATUSES.includes(s) ? { status: s } : { status: { in: ["PENDIENTE", "VENCIDA"] } },
    select: {
      id: true,
      period: true,
      amount: true,
      currency: true,
      dueDate: true,
      status: true,
      lastReminderAt: true,
      customer: { select: { id: true, name: true, contactEmail: true } },
      subscription: { select: { id: true, status: true, product: { select: { code: true } } } },
    },
    orderBy: { dueDate: "asc" },
    take: 200,
  });
  return { invoices: plain(invoices) };
});
