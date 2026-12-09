// Fechas de HQ. Las columnas @db.Date son medianoche UTC; "hoy" se calcula en la zona del país del cliente.
import type { Country } from "@prisma/client";

export const DAY_MS = 86_400_000;

export const COUNTRY_TZ: Record<Country, string> = {
  AR: "America/Argentina/Buenos_Aires",
  MX: "America/Mexico_City",
};

/** Fecha (medianoche UTC) del día calendario actual en la zona dada. */
export function todayIn(timeZone: string, now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(`${parts}T00:00:00.000Z`);
}

export function todayFor(country: Country, now: Date = new Date()): Date {
  return todayIn(COUNTRY_TZ[country], now);
}

/** "2026-12-09" → Date medianoche UTC. Devuelve null si no es una fecha válida. */
export function parseDay(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

/** Días enteros de a hasta b (b - a). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function monthPeriod(d: Date): { period: string; start: Date; end: Date } {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  return {
    period: `${y}-${String(m + 1).padStart(2, "0")}`,
    start: new Date(Date.UTC(y, m, 1)),
    end: new Date(Date.UTC(y, m + 1, 0)),
  };
}

export function yearPeriod(d: Date): { period: string; start: Date; end: Date } {
  const y = d.getUTCFullYear();
  return { period: String(y), start: new Date(Date.UTC(y, 0, 1)), end: new Date(Date.UTC(y, 11, 31)) };
}

export function formatDay(d: Date | null | undefined): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

export function formatDateTime(d: Date): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}
