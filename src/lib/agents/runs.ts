// Registro de corridas de los agentes. El agente abre la corrida al empezar y la cierra con su resultado.
import { z } from "zod";
import type { AgentRole } from "@prisma/client";
import { MANIFIESTO } from "./skills";

export const inicioSchema = z.object({
  task: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/, "Usá un id en minúsculas con guiones"),
  brand: z.string().trim().max(80).optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
});

export const cierreSchema = z.object({
  status: z.enum(["LISTO", "ESPERA_APROBACION", "FALLO"]),
  summary: z.string().trim().max(4000).optional(),
  deliverableUrl: z.string().url().startsWith("https://").max(500).optional(),
  approvalId: z.string().min(1).max(64).optional(),
  costUsd: z.number().min(0).max(1000).optional(),
  tokens: z.number().int().min(0).max(100_000_000).optional(),
  error: z.string().max(2000).optional(),
});

/** Un agente solo puede declarar skills de su propio manifiesto. Devuelve los que no le corresponden. */
export function skillsAjenas(role: AgentRole, skills: string[]): string[] {
  const propias = new Set(MANIFIESTO[role].skills);
  return skills.filter((s) => !propias.has(s));
}
