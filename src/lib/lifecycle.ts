// Ciclo de vida de una suscripción: ÚNICA fuente de la regla. Funciones puras, sin base ni red.
//
//   Prueba vigente                      → PRUEBA
//   Sin deuda vencida                   → ACTIVA
//   Vencido 1 a graceDays (7) días      → GRACIA        (acceso completo con aviso)
//   Vencido hasta 30 días               → SUSPENDIDA    (solo lectura)
//   Vencido 31 a 90 días                → BLOQUEADA     (sin acceso)
//   Vencido 91 días o más               → BLOQUEADA + se PROPONE la baja: la baja exige aprobación humana,
//                                         nunca es automática.
//   Prueba vencida sin pago             → se cuenta desde el fin de la prueba; según el plan empieza en
//                                         GRACIA o directo en SUSPENDIDA.
//   Pago que cubre la deuda             → ACTIVA
//   CANCELADA                           → no sale sola de ahí.
import type { SubscriptionStatus, TrialEndBehavior } from "@prisma/client";
import { daysBetween } from "./dates";

export const SUSPEND_UNTIL_DAY = 30;
export const BLOCK_UNTIL_DAY = 90;

export type LifecycleInput = {
  status: SubscriptionStatus;
  today: Date;
  trialEndsAt: Date | null;
  trialEndBehavior: TrialEndBehavior;
  graceDays: number;
  /** Vencimiento de la factura impaga más vieja (PENDIENTE o VENCIDA), o null si no debe nada. */
  oldestUnpaidDueDate: Date | null;
  /** Extensión de gracia aprobada: hasta esta fecha no pasa de GRACIA. */
  graceExtendedUntil: Date | null;
  /** Pagado hasta (fin del último período pagado), o null. */
  paidThrough: Date | null;
};

export type LifecycleResult = {
  status: SubscriptionStatus;
  daysOverdue: number;
  proposeCancel: boolean;
  reason: string;
};

export function nextStatus(i: LifecycleInput): LifecycleResult {
  if (i.status === "CANCELADA")
    return { status: "CANCELADA", daysOverdue: 0, proposeCancel: false, reason: "Dada de baja" };

  const trialRunning = i.trialEndsAt !== null && i.today.getTime() <= i.trialEndsAt.getTime();
  if (i.status === "PRUEBA" && trialRunning)
    return { status: "PRUEBA", daysOverdue: 0, proposeCancel: false, reason: "Prueba vigente" };

  // Desde cuándo debe: la factura impaga más vieja; si viene de una prueba vencida sin factura, el fin de la prueba.
  let since: Date | null = i.oldestUnpaidDueDate;
  const paidUp = i.paidThrough !== null && i.paidThrough.getTime() >= i.today.getTime();
  const fromTrial = i.status === "PRUEBA" && i.trialEndsAt !== null && !trialRunning && !paidUp;
  if (fromTrial && (since === null || i.trialEndsAt!.getTime() < since.getTime())) since = i.trialEndsAt;

  const days = since ? daysBetween(since, i.today) : 0;
  if (days <= 0) {
    // Prueba vencida sin factura vencida todavía: sigue en prueba hasta que venza la primera factura.
    if (fromTrial && i.oldestUnpaidDueDate !== null)
      return { status: "PRUEBA", daysOverdue: 0, proposeCancel: false, reason: "Prueba terminada, primera factura sin vencer" };
    return { status: "ACTIVA", daysOverdue: 0, proposeCancel: false, reason: "Sin deuda vencida" };
  }

  const extended = i.graceExtendedUntil !== null && i.today.getTime() <= i.graceExtendedUntil.getTime();
  const skipGrace = fromTrial && i.trialEndBehavior === "SUSPENDIDA";

  if (days <= i.graceDays && !skipGrace)
    return { status: "GRACIA", daysOverdue: days, proposeCancel: false, reason: `Vencido hace ${days} días` };
  if (extended)
    return { status: "GRACIA", daysOverdue: days, proposeCancel: false, reason: `Gracia extendida (vencido hace ${days} días)` };
  if (days <= SUSPEND_UNTIL_DAY)
    return { status: "SUSPENDIDA", daysOverdue: days, proposeCancel: false, reason: `Vencido hace ${days} días` };
  if (days <= BLOCK_UNTIL_DAY)
    return { status: "BLOQUEADA", daysOverdue: days, proposeCancel: false, reason: `Vencido hace ${days} días` };
  return {
    status: "BLOQUEADA",
    daysOverdue: days,
    proposeCancel: true,
    reason: `Vencido hace ${days} días: se propone la baja (requiere aprobación)`,
  };
}

/** Acceso que da cada estado en el producto (espejo de la regla de los productos). */
export function accessFor(status: SubscriptionStatus): "full" | "readonly" | "blocked" {
  if (status === "SUSPENDIDA") return "readonly";
  if (status === "BLOQUEADA" || status === "CANCELADA") return "blocked";
  return "full";
}

/** Aviso que se le manda al producto para mostrarle al admin del cliente. */
export function noticeFor(status: SubscriptionStatus, r: { daysOverdue: number; graceDays: number; dueDate: Date | null }): string | null {
  const fecha = r.dueDate
    ? new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "2-digit", month: "2-digit" }).format(r.dueDate)
    : null;
  switch (status) {
    case "GRACIA": {
      const left = Math.max(0, r.graceDays - r.daysOverdue);
      return `Tu pago ${fecha ? `venció el ${fecha}` : "está vencido"}. ${left > 0 ? `En ${left} ${left === 1 ? "día" : "días"} la cuenta pasa a solo lectura.` : "Mañana la cuenta pasa a solo lectura."}`;
    }
    case "SUSPENDIDA":
      return `La cuenta está en solo lectura por un pago ${fecha ? `vencido el ${fecha}` : "vencido"}. Regularizalo para volver a hacer cambios.`;
    default:
      return null;
  }
}
