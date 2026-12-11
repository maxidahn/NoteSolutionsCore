// Manifiesto de cada agente: qué skills hereda (copiados en .claude/skills, ver ORIGEN.md), qué conectores de la
// cuenta de Claude usa y qué rutinas le tocan. Las rutinas son propuestas: no se activan hasta que el dueño lo decida.
import { existsSync } from "node:fs";
import path from "node:path";
import type { AgentRole } from "@prisma/client";

export const MARCAS = ["RÚSTICO | Bakery & Coffee", "RÚSTICO | Trattoria", "AlDía", "Payroll"] as const;

export type Rutina = { id: string; nombre: string; cuando: string; entregable: string; skills: string[]; activa: boolean };
export type Manifiesto = { skills: string[]; conectores: string[]; rutinas: Rutina[] };

export const MANIFIESTO: Record<AgentRole, Manifiesto> = {
  MARKETING: {
    skills: [
      "social-media-manager", "social-content", "content-strategy", "copywriting", "brand-guidelines",
      "monday-reel-ideas", "shortform-production", "hook-steal-engine", "video-caption-generator",
      "social-post-carousel", "video-content-strategist", "manychat-ig-lead-magnet", "content-ops",
      "social-media-analyzer", "paid-ads", "ad-creative",
      "page-cro", "local-seo-manager", "seo-ops", "seo-audit", "seo-local", "seo-page",
    ],
    conectores: ["Canva", "Lovable", "Google Drive", "Windsor.ai (pendiente)", "MyChatBot (pendiente)"],
    rutinas: [
      { id: "calendario-semanal", nombre: "Calendario semanal de IG y TikTok", cuando: "Lunes 9:00", activa: false,
        entregable: "5 a 7 ideas por marca con texto, formato y gancho", skills: ["monday-reel-ideas", "content-strategy", "social-content"] },
      { id: "piezas-del-dia", nombre: "Posteos y guiones del día", cuando: "Diario 10:00", activa: false,
        entregable: "Textos, carruseles y guiones en borrador para aprobar", skills: ["copywriting", "social-post-carousel", "shortform-production"] },
      { id: "reporte-redes", nombre: "Reporte de rendimiento en redes", cuando: "Viernes 17:00", activa: false,
        entregable: "Alcance, interacción y mejores posteos de la semana", skills: ["social-media-analyzer"] },
      { id: "auditoria-web", nombre: "Auditoría SEO y de landing pages", cuando: "Día 1 de cada mes", activa: false,
        entregable: "Lista de mejoras priorizadas", skills: ["seo-audit", "seo-local", "page-cro"] },
    ],
  },
  CONTACT_CENTER: {
    skills: ["support-ops", "customer-success-manager"],
    conectores: ["Gmail", "MyChatBot (pendiente)"],
    rutinas: [
      { id: "bandeja", nombre: "Revisión de tickets y bandeja", cuando: "Cada 2 horas en horario de atención", activa: false,
        entregable: "Respuestas en borrador y tickets al día", skills: ["support-ops"] },
    ],
  },
  GERENTE: {
    skills: ["customer-success-manager", "social-media-analyzer"],
    conectores: ["Gmail"],
    rutinas: [
      { id: "parte-diario", nombre: "Parte diario y paquete de aprobaciones", cuando: "Diario 8:00", activa: false,
        entregable: "Resumen del día con lo que hay que aprobar", skills: [] },
    ],
  },
  PAGOS: { skills: [], conectores: [], rutinas: [] },
};

export const CARPETA_SKILLS = path.join(process.cwd(), ".claude", "skills");

/** Skills del manifiesto que no están copiados en el repo (la página Equipo los marca en rojo). */
export function faltantes(role: AgentRole, carpeta = CARPETA_SKILLS): string[] {
  return MANIFIESTO[role].skills.filter((s) => !existsSync(path.join(carpeta, s, "SKILL.md")));
}

export function todasLasSkills(): string[] {
  return [...new Set(Object.values(MANIFIESTO).flatMap((m) => [...m.skills, ...m.rutinas.flatMap((r) => r.skills)]))].sort();
}
