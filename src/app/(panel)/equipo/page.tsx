import type { AgentRole, AgentRunStatus } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/dates";
import { ROLE_LABEL } from "@/lib/agents/permissions";
import { MANIFIESTO, faltantes } from "@/lib/agents/skills";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Equipo" };
export const dynamic = "force-dynamic";

const ESTADO: Record<AgentRunStatus, [string, "ok" | "warn" | "bad" | "info"]> = {
  EN_CURSO: ["En curso", "info"],
  LISTO: ["Listo", "ok"],
  ESPERA_APROBACION: ["Espera aprobación", "warn"],
  FALLO: ["Falló", "bad"],
};
const ROLES: AgentRole[] = ["MARKETING", "CONTACT_CENTER", "GERENTE", "PAGOS"];

export default async function EquipoPage() {
  await requireOwner();
  const inicioMes = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const [runs, delMes, tokens] = await Promise.all([
    db.agentRun.findMany({ orderBy: { startedAt: "desc" }, take: 50 }),
    db.agentRun.groupBy({ by: ["role"], where: { startedAt: { gte: inicioMes } }, _sum: { costUsd: true }, _count: true }),
    db.agentToken.groupBy({ by: ["role"], where: { active: true }, _count: true }),
  ]);
  const mes = new Map(delMes.map((r) => [r.role, r]));
  const conToken = new Map(tokens.map((t) => [t.role, t._count]));
  const ultima = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!ultima.has(`${r.role}:${r.task}`)) ultima.set(`${r.role}:${r.task}`, r);
  const costoMes = delMes.reduce((s, r) => s + Number(r._sum.costUsd ?? 0), 0);

  return (
    <>
      <PageHeader title="Equipo" subtitle="Qué skills hereda cada agente, qué rutinas le tocan y qué hizo. Las rutinas siguen apagadas hasta que las actives." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Corridas del mes" value={delMes.reduce((s, r) => s + r._count, 0)} />
        <Stat label="Costo del mes" value={`US$ ${costoMes.toFixed(2)}`} />
        <Stat label="Esperan aprobación" value={runs.filter((r) => r.status === "ESPERA_APROBACION").length} tone="warn" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {ROLES.map((role) => {
          const m = MANIFIESTO[role];
          const sin = faltantes(role);
          return (
            <Card key={role} title={ROLE_LABEL[role]}>
              <p className="mb-2 text-xs text-muted">
                {conToken.get(role) ? `${conToken.get(role)} token activo` : "Sin token: crealo en Agentes"} · {mes.get(role)?._count ?? 0} corridas este mes ·
                US$ {Number(mes.get(role)?._sum.costUsd ?? 0).toFixed(2)}
              </p>
              <p className="text-sm"><span className="font-medium">Skills:</span> {m.skills.length ? m.skills.join(", ") : "—"}</p>
              {sin.length > 0 && <p className="text-xs text-bad">Sin copiar en el repo: {sin.join(", ")}</p>}
              <p className="mt-1 text-sm"><span className="font-medium">Conectores:</span> {m.conectores.length ? m.conectores.join(", ") : "—"}</p>
              {m.rutinas.length > 0 && (
                <ul className="mt-3 divide-y divide-line text-sm">
                  {m.rutinas.map((r) => {
                    const u = ultima.get(`${role}:${r.id}`);
                    return (
                      <li key={r.id} className="py-2">
                        <span className="font-medium">{r.nombre}</span> <Badge tone={r.activa ? "ok" : "muted"}>{r.activa ? "activa" : "apagada"}</Badge>
                        <span className="block text-xs text-muted">{r.cuando} · {r.entregable}</span>
                        <span className="block text-xs text-muted">Última: {u ? `${formatDateTime(u.startedAt)} (${ESTADO[u.status][0]})` : "nunca"}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          );
        })}
      </div>
      <div className="mt-4">
        <Card title="Últimas corridas">
          {runs.length === 0 ? <Empty>Todavía no corrió ningún agente.</Empty> : (
            <ul className="divide-y divide-line text-sm">
              {runs.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{r.agentName}</span> · {r.task}{r.brand ? ` · ${r.brand}` : ""}
                    <span className="block text-xs text-muted">
                      {formatDateTime(r.startedAt)}{r.costUsd ? ` · US$ ${Number(r.costUsd).toFixed(2)}` : ""}{r.summary ? ` · ${r.summary.slice(0, 140)}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {r.deliverableUrl && <a className="text-xs underline" href={r.deliverableUrl} target="_blank" rel="noreferrer">Entregable</a>}
                    <Badge tone={ESTADO[r.status][1]}>{ESTADO[r.status][0]}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
