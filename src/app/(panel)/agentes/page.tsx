import { cookies } from "next/headers";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/dates";
import { ROLE_CAN_REQUEST, ROLE_LABEL, ROLE_PERMISSIONS } from "@/lib/agents/permissions";
import { Badge, btn, Card, Empty, Field, Flash, flashFrom, input, PageHeader } from "@/components/ui";
import { createAgentTokenAction, revokeAgentTokenAction } from "../actions";

export const metadata = { title: "Agentes" };

export default async function AgentesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const flash = await flashFrom(searchParams);
  const newToken = (await cookies()).get("hq_new_token")?.value;
  const tokens = await db.agentToken.findMany({ orderBy: { createdAt: "desc" } });
  return (
    <>
      <PageHeader title="Agentes" subtitle="Cada agente entra a la API de HQ con su token. Nunca recibe claves de productos ni de cobros." />
      <Flash {...flash} />
      {newToken && (
        <div className="mb-4 rounded-xl border border-warn bg-warn-soft p-3 text-sm">
          <p className="font-semibold">Token nuevo (se muestra una sola vez):</p>
          <code className="mt-1 block break-all">{newToken}</code>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card title="Tokens">
          {tokens.length === 0 ? (
            <Empty>Sin agentes conectados.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {tokens.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{t.name}</span> <Badge tone="info">{ROLE_LABEL[t.role]}</Badge>{" "}
                    {!t.active && <Badge tone="muted">desactivado</Badge>}
                    <span className="block text-xs text-muted">Último uso: {t.lastUsedAt ? formatDateTime(t.lastUsedAt) : "nunca"}</span>
                  </span>
                  {t.active && (
                    <form action={revokeAgentTokenAction}>
                      <input type="hidden" name="tokenId" value={t.id} />
                      <button className={btn.ghost} type="submit">Desactivar</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Nuevo token">
            <form action={createAgentTokenAction} className="flex flex-col gap-3">
              <Field label="Nombre"><input name="name" required className={input} placeholder="Contact Center" /></Field>
              <Field label="Rol">
                <select name="role" className={input} defaultValue="CONTACT_CENTER">
                  <option value="GERENTE">Gerente General</option>
                  <option value="CONTACT_CENTER">Contact Center</option>
                  <option value="PAGOS">Pagos</option>
                  <option value="MARKETING">Marketing</option>
                </select>
              </Field>
              <button className={btn.primary} type="submit">Crear token</button>
            </form>
          </Card>
          <Card title="Qué puede cada rol">
            <ul className="flex flex-col gap-3 text-xs">
              {(Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]).map((r) => (
                <li key={r}>
                  <p className="font-semibold">{ROLE_LABEL[r]}</p>
                  <p className="text-muted">{ROLE_PERMISSIONS[r].join(", ")}</p>
                  <p className="text-muted">Puede pedir: {ROLE_CAN_REQUEST[r].join(", ")}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
