import Link from "next/link";
import { Prisma, type Currency } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { addDays, formatDay, monthPeriod, todayFor } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { ACTION_LABEL, ALL_SUB_STATUSES } from "@/lib/labels";
import { Badge, Card, Empty, INV_LABEL, PageHeader, Stat, StatusBadge, SUB_LABEL, TICKET_LABEL } from "@/components/ui";

export const metadata = { title: "Inicio" };

function sumBy(rows: { currency: Currency; amount: Prisma.Decimal }[]) {
  const m = new Map<Currency, Prisma.Decimal>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? new Prisma.Decimal(0)).plus(r.amount));
  return m;
}

export default async function InicioPage() {
  await requireOwner();
  const today = todayFor("AR");
  const month = monthPeriod(today);
  const [billed, paid, byStatus, upcoming, overdue, approvals, tickets, syncErrors] = await Promise.all([
    db.invoice.findMany({ where: { period: month.period, status: { not: "ANULADA" } }, select: { currency: true, amount: true } }),
    db.payment.findMany({ where: { paidAt: { gte: month.start, lt: addDays(month.end, 1) } }, select: { currency: true, amount: true } }),
    db.subscription.groupBy({ by: ["status"], _count: { _all: true } }),
    db.invoice.findMany({
      where: { status: "PENDIENTE", dueDate: { gte: today, lte: addDays(today, 7) } },
      include: { customer: { select: { id: true, name: true } } },
      orderBy: { dueDate: "asc" },
      take: 10,
    }),
    db.invoice.findMany({
      where: { status: "VENCIDA" },
      include: { customer: { select: { id: true, name: true } } },
      orderBy: { dueDate: "asc" },
      take: 10,
    }),
    db.approval.findMany({ where: { status: "PENDIENTE" }, orderBy: { createdAt: "asc" }, take: 5, include: { customer: { select: { name: true } } } }),
    db.ticket.findMany({
      where: { status: { in: ["ABIERTO", "EN_CURSO", "ESPERANDO_CLIENTE"] } },
      orderBy: { updatedAt: "desc" },
      take: 5,
      include: { customer: { select: { id: true, name: true } } },
    }),
    db.subscription.findMany({ where: { lastSyncError: { not: null } }, include: { customer: { select: { id: true, name: true } } }, take: 5 }),
  ]);
  const billedBy = sumBy(billed);
  const paidBy = sumBy(paid);
  const currencies = [...new Set([...billedBy.keys(), ...paidBy.keys()])];
  const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) as Record<string, number>;
  const atRisk = (counts.GRACIA ?? 0) + (counts.SUSPENDIDA ?? 0) + (counts.BLOQUEADA ?? 0);

  return (
    <>
      <PageHeader title="Inicio" subtitle={`Resumen de ${month.period}`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {currencies.length === 0 ? (
          <Stat label="Cobrado / facturado del mes" value="—" hint="Sin facturas este mes" />
        ) : (
          currencies.map((c) => (
            <Stat
              key={c}
              label={`Cobrado / facturado · ${c}`}
              value={formatMoney(paidBy.get(c) ?? 0, c)}
              hint={`de ${formatMoney(billedBy.get(c) ?? 0, c)} facturado`}
            />
          ))
        )}
        <Stat label="Suscripciones activas" value={(counts.ACTIVA ?? 0) + (counts.PRUEBA ?? 0)} hint={`${counts.PRUEBA ?? 0} en prueba`} />
        <Stat label="En riesgo" value={atRisk} tone={atRisk ? "bad" : undefined} hint="gracia, solo lectura o bloqueadas" />
        <Stat label="Aprobaciones pendientes" value={approvals.length} tone={approvals.length ? "bad" : undefined} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Clientes por estado">
          <div className="flex flex-wrap gap-2">
            {ALL_SUB_STATUSES.map((s) => (
              <Link key={s} href={`/clientes?estado=${s}`} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm hover:bg-canvas">
                <StatusBadge map={SUB_LABEL} value={s} />
                <span className="font-semibold">{counts[s] ?? 0}</span>
              </Link>
            ))}
          </div>
        </Card>

        <Card title="Vencen en los próximos 7 días">
          {upcoming.length === 0 ? (
            <Empty>Nada vence esta semana.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {upcoming.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                  <Link href={`/clientes/${i.customer.id}`} className="font-medium hover:underline">{i.customer.name}</Link>
                  <span className="text-muted">{formatDay(i.dueDate)} · {formatMoney(i.amount, i.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Facturas vencidas">
          {overdue.length === 0 ? (
            <Empty>No hay facturas vencidas.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {overdue.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                  <Link href={`/clientes/${i.customer.id}`} className="font-medium hover:underline">{i.customer.name}</Link>
                  <span className="flex items-center gap-2 text-muted">
                    {formatDay(i.dueDate)} · {formatMoney(i.amount, i.currency)} <StatusBadge map={INV_LABEL} value={i.status} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Aprobaciones pendientes" action={<Link href="/aprobaciones" className="text-sm text-brand hover:underline">Ver todas</Link>}>
          {approvals.length === 0 ? (
            <Empty>Nada para aprobar.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {approvals.map((a) => (
                <li key={a.id} className="py-2">
                  <p className="font-medium">{ACTION_LABEL[a.action] ?? a.action}{a.customer ? ` · ${a.customer.name}` : ""}</p>
                  <p className="text-muted">{a.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Tickets abiertos">
          {tickets.length === 0 ? (
            <Empty>Sin tickets abiertos.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {tickets.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{t.subject}</span>
                    {t.customer && <span className="text-muted"> · {t.customer.name}</span>}
                  </span>
                  <StatusBadge map={TICKET_LABEL} value={t.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        {syncErrors.length > 0 && (
          <Card title="Sin sincronizar con el producto">
            <ul className="divide-y divide-line text-sm">
              {syncErrors.map((s) => (
                <li key={s.id} className="py-2">
                  <Link href={`/clientes/${s.customer.id}`} className="font-medium hover:underline">{s.customer.name}</Link>{" "}
                  <Badge tone="bad">error</Badge>
                  <p className="text-muted">{s.lastSyncError}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
