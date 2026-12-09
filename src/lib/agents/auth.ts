// Autenticación de agentes por Bearer token (se guarda solo su hash) y control de permisos por rol.
import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import type { AgentRole, AgentToken } from "@prisma/client";
import { db } from "../db";
import { hashToken } from "../auth/tokens";
import type { Actor } from "../audit";
import { permissionsFor, ROLE_LABEL, type Permission } from "./permissions";
import { SinAprobacion } from "../approvals";

export type Agent = { token: AgentToken; actor: Actor; permissions: Permission[] };

export function newAgentToken(): { token: string; hash: string } {
  const token = `hq_${randomBytes(24).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

export class AgentHttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function authenticate(req: NextRequest): Promise<Agent> {
  const m = /^Bearer\s+(hq_[A-Za-z0-9_-]{20,64})$/.exec(req.headers.get("authorization")?.trim() ?? "");
  if (!m) throw new AgentHttpError(401, "unauthorized", "Falta el token del agente");
  const token = await db.agentToken.findUnique({ where: { tokenHash: hashToken(m[1]) } });
  if (!token || !token.active) throw new AgentHttpError(401, "unauthorized", "Token inválido o desactivado");
  await db.agentToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } });
  return {
    token,
    actor: { type: "AGENTE", name: `${token.name} (${ROLE_LABEL[token.role as AgentRole]})` },
    permissions: permissionsFor(token.role, token.permissions),
  };
}

type Handler<P> = (ctx: { agent: Agent; req: NextRequest; params: P; json: unknown }) => Promise<unknown>;

/** Envoltorio de las rutas /api/agents: token, permiso requerido, errores en JSON, sin caché. */
export function agentRoute<P = Record<string, never>>(permission: Permission, handler: Handler<P>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      const agent = await authenticate(req);
      if (!agent.permissions.includes(permission))
        throw new AgentHttpError(403, "forbidden", `El rol ${ROLE_LABEL[agent.token.role]} no tiene permiso ${permission}`);
      let json: unknown = undefined;
      if (req.method !== "GET") {
        const raw = await req.text();
        if (raw.length > 50_000) throw new AgentHttpError(413, "too_large", "Cuerpo demasiado grande");
        try {
          json = raw ? JSON.parse(raw) : {};
        } catch {
          throw new AgentHttpError(400, "bad_json", "El cuerpo no es JSON válido");
        }
      }
      const body = await handler({ agent, req, params: await ctx.params, json });
      return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      if (e instanceof AgentHttpError)
        return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
      if (e instanceof SinAprobacion)
        return NextResponse.json({ error: "approval_required", message: e.message }, { status: 403 });
      console.error("[agents] error", e);
      return NextResponse.json({ error: "internal", message: "Error interno" }, { status: 500 });
    }
  };
}
