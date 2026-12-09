import type { Currency, Prisma } from "@prisma/client";

export function formatMoney(v: Prisma.Decimal | number | string, currency: Currency): string {
  const n = typeof v === "object" ? Number(v.toString()) : Number(v);
  return new Intl.NumberFormat(currency === "MXN" ? "es-MX" : "es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
}
