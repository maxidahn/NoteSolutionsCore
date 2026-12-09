import Link from "next/link";
import type { ActorType } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/dates";
import { Badge, btn, Card, Empty, input, PageHeader } from "@/components/ui";

export const metadata = { title: "Bitácora" };
const ACTORS: ActorType[] = ["DUENO", "AGENTE", "SISTEMA"];

export default async function BitacoraPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOwner();
  const sp = await searchParams;
  const actor = ACTORS.includes(sp.actor as ActorType) ? (sp.actor as ActorType) : undefined;
  const q = sp.q?.trim().slice(0, 60);
  const logs = await db.auditLog.findMany({
    where: { ...(actor ? { actorType: actor } : {}), ...(q ? { action: { contains: q } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { customer: { select: { id: true, name: true } } },
  });
  return (
    <>
      <PageHeader title="Bitácora" subtitle="Todo lo que hizo cada persona, agente y tarea automática." />
      <form className="mb-3 flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Acción (ej. subscription.status)" className={input + " min-w-0 flex-1"} />
        <select name="actor" defaultValue={actor ?? ""} className={input + " w-auto"}>
          <option value="">Todos</option>
          <option value="DUENO">Dueño</option>
          <option value="AGENTE">Agentes</option>
          <option value="SISTEMA">Sistema</option>
        </select>
        <button className={btn.secondary} type="submit">Filtrar</button>
      </form>
      <Card>
        {logs.length === 0 ? (
          <Empty>Sin movimientos.</Empty>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="w-32 shrink-0 text-xs text-muted">{formatDateTime(l.createdAt)}</span>
                <Badge tone={l.actorType === "AGENTE" ? "info" : l.actorType === "SISTEMA" ? "muted" : "ok"}>{l.actor}</Badge>
                <span className="font-medium">{l.action}</span>
                {l.customer && (
                  <Link href={`/clientes/${l.customer.id}`} className="text-muted hover:underline">{l.customer.name}</Link>
                )}
                {l.meta != null && <code className="truncate text-xs text-muted sm:ml-auto sm:max-w-sm">{JSON.stringify(l.meta)}</code>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
