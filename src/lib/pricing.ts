// Reglas de la librería de productos: precio de lista por país y repositorio de cada producto.
// Sin base de datos: lo que consulta la base está en catalog.ts.
import { Prisma, type BillingCycle, type Country, type Currency } from "@prisma/client";

export const COUNTRIES: Country[] = ["AR", "MX"];

export const COUNTRY_LABEL: Record<Country, string> = { AR: "Argentina", MX: "México" };

/** Moneda que se propone para el precio de lista de cada país (se puede cambiar, p. ej. a USD). */
export const COUNTRY_CURRENCY: Record<Country, Currency> = { AR: "ARS", MX: "MXN" };

export const CURRENCIES: Currency[] = ["ARS", "MXN", "USD"];

/** El precio de lista es mensual. Una suscripción anual cuesta 12 meses (sin descuento automático). */
export function cycleAmount(monthly: Prisma.Decimal | number | string, cycle: BillingCycle): Prisma.Decimal {
  const m = new Prisma.Decimal(monthly);
  return cycle === "ANUAL" ? m.mul(12) : m;
}

/** ¿El precio de la suscripción quedó distinto del precio de lista actual? */
export function differsFromList(
  sub: { price: Prisma.Decimal | number | string; currency: Currency; cycle: BillingCycle },
  list: { monthlyAmount: Prisma.Decimal | number | string; currency: Currency } | null,
): boolean {
  if (!list) return false;
  return sub.currency !== list.currency || !new Prisma.Decimal(sub.price).equals(cycleAmount(list.monthlyAmount, sub.cycle));
}

const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;

/**
 * Normaliza la URL de un repositorio de GitHub (sin barra final ni ".git").
 * Devuelve null si está vacía; tira un error con mensaje para el dueño si no es de GitHub.
 */
export function normalizeRepoUrl(raw: string | null | undefined): string | null {
  let s = (raw ?? "").trim();
  if (!s) return null;
  s = s.replace(/^http:\/\//i, "https://").replace(/^https:\/\/www\./i, "https://");
  s = s.replace(/\/+$/, "").replace(/\.git$/i, "");
  const m = GITHUB_REPO.exec(s);
  if (!m || m[2] === "." || m[2] === "..") throw new Error("El repositorio tiene que ser una URL de GitHub, como https://github.com/usuario/repositorio");
  return `https://github.com/${m[1]}/${m[2]}`;
}

/** GitHub no distingue mayúsculas: dos URLs que solo difieren en eso son el mismo repositorio. */
export function sameRepo(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}
