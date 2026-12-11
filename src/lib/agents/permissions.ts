// Permisos de los agentes por rol. Los agentes nunca reciben secretos: solo leen lo que su rol permite
// y piden a HQ las acciones; las sensibles pasan por una aprobación del dueño.
import type { AgentRole } from "@prisma/client";
import type { ActionName } from "../approvals";

export type Permission =
  | "customers:read"
  | "products:read"
  | "subscriptions:read"
  | "usage:read"
  | "invoices:read"
  | "invoices:remind"
  | "tickets:read"
  | "tickets:write"
  | "approvals:read"
  | "approvals:create"
  | "skills:read"
  | "runs:write";

export const ROLE_PERMISSIONS: Record<AgentRole, Permission[]> = {
  GERENTE: [
    "customers:read",
    "products:read",
    "subscriptions:read",
    "usage:read",
    "invoices:read",
    "tickets:read",
    "tickets:write",
    "approvals:read",
    "approvals:create",
    "skills:read",
    "runs:write",
  ],
  CONTACT_CENTER: ["customers:read", "products:read", "subscriptions:read", "usage:read", "tickets:read", "tickets:write", "approvals:create", "skills:read", "runs:write"],
  PAGOS: ["customers:read", "subscriptions:read", "invoices:read", "invoices:remind", "approvals:read", "approvals:create", "skills:read", "runs:write"],
  // Marketing no lee clientes ni cobros: investiga, redacta y diseña en borrador.
  MARKETING: ["approvals:create", "skills:read", "runs:write"],
};

/** Qué acciones sensibles puede PEDIR cada rol (pedir no es ejecutar: decide el dueño). */
export const ROLE_CAN_REQUEST: Record<AgentRole, ActionName[]> = {
  GERENTE: ["subscription.cancel", "grace.extend", "invoice.void", "customer.update"],
  CONTACT_CENTER: ["customer.update"],
  PAGOS: ["grace.extend", "invoice.void"],
  MARKETING: [],
};

export const ROLE_LABEL: Record<AgentRole, string> = {
  GERENTE: "Gerente General",
  CONTACT_CENTER: "Contact Center",
  PAGOS: "Pagos",
  MARKETING: "Marketing",
};

export function permissionsFor(role: AgentRole, overrides: string[]): Permission[] {
  if (!overrides.length) return ROLE_PERMISSIONS[role];
  // Los overrides solo pueden recortar lo del rol, nunca ampliarlo.
  return ROLE_PERMISSIONS[role].filter((p) => overrides.includes(p));
}
