import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/dates";
import { ACTION_LABEL } from "@/lib/labels";
import { APPROVAL_LABEL, btn, Card, Empty, Flash, flashFrom, input, PageHeader, StatusBadge } from "@/components/ui";
import { decideApprovalAction } from "../actions";

export const metadata = { title: "Aprobaciones" };

export default async function AprobacionesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const flash = await flashFrom(searchParams);
  const [pending, recent] = await Promise.all([
    db.approval.findMany({ where: { status: "PENDIENTE" }, orderBy: { createdAt: "asc" }, include: { customer: { select: { id: true, name: true } } } }),
    db.approval.findMany({ where: { status: { not: "PENDIENTE" } }, orderBy: { createdAt: "desc" }, take: 30, include: { customer: { select: { id: true, name: true } } } }),
  ]);
  return (
    <>
      <PageHeader title="Aprobaciones" subtitle="Nada que mueva dinero, cambie datos de clientes o dé de baja se ejecuta sin tu aprobación." />
      <Flash {...flash} />
      <div className="flex flex-col gap-4">
        <Card title={`Pendientes (${pending.length})`}>
          {pending.length === 0 ? (
            <Empty>No hay pedidos pendientes.</Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {pending.map((a) => (
                <li key={a.id} className="rounded-xl border border-line p-3" data-testid="approval">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">
                      {ACTION_LABEL[a.action] ?? a.action}
                      {a.customer && (
                        <> · <Link href={`/clientes/${a.customer.id}`} className="hover:underline">{a.customer.name}</Link></>
                      )}
                    </p>
                    <span className="text-xs text-muted">{a.requestedBy} · {formatDateTime(a.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted">{a.reason}</p>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-canvas p-2 text-xs">{JSON.stringify(a.payload, null, 2)}</pre>
                  <form action={decideApprovalAction} className="mt-3 flex flex-wrap gap-2">
                    <input type="hidden" name="approvalId" value={a.id} />
                    <input name="note" placeholder="Nota (opcional)" className={input + " min-w-0 flex-1"} />
                    <button name="decision" value="APROBADA" className={btn.primary} type="submit">Aprobar y ejecutar</button>
                    <button name="decision" value="RECHAZADA" className={btn.secondary} type="submit">Rechazar</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Historial">
          {recent.length === 0 ? (
            <Empty>Sin historial.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {recent.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{ACTION_LABEL[a.action] ?? a.action}</span>
                    {a.customer && <span className="text-muted"> · {a.customer.name}</span>}
                    {a.decidedBy && <span className="text-muted"> · {a.decidedBy}</span>}
                  </span>
                  <StatusBadge map={APPROVAL_LABEL} value={a.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
