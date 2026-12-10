import type { SubscriptionStatus } from "@prisma/client";

export const ALL_SUB_STATUSES: SubscriptionStatus[] = ["PRUEBA", "ACTIVA", "GRACIA", "SUSPENDIDA", "BLOQUEADA", "CANCELADA"];

export const ACTION_LABEL: Record<string, string> = {
  "subscription.cancel": "Dar de baja",
  "grace.extend": "Extender gracia",
  "invoice.void": "Anular factura",
  "customer.update": "Cambiar datos del cliente",
  borrar_datos: "Borrar datos del cliente",
  "shopify.revisar_reembolso": "Revisar reembolso de Shopify",
};
