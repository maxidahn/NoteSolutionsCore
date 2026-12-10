import { test } from "node:test";
import assert from "node:assert/strict";
import { nextStatus, type LifecycleInput } from "./lifecycle";
import { parseDay } from "./dates";

const d = (s: string) => parseDay(s)!;
const base: LifecycleInput = {
  status: "ACTIVA",
  today: d("2026-12-20"),
  trialEndsAt: null,
  trialEndBehavior: "GRACIA",
  graceDays: 7,
  oldestUnpaidDueDate: null,
  graceExtendedUntil: null,
  paidThrough: null,
};
const run = (o: Partial<LifecycleInput>) => nextStatus({ ...base, ...o });

test("prueba vigente sigue en prueba", () => {
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-25") }).status, "PRUEBA");
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-20") }).status, "PRUEBA"); // último día incluido
});

test("sin deuda vencida → ACTIVA", () => {
  assert.equal(run({}).status, "ACTIVA");
  assert.equal(run({ status: "SUSPENDIDA" }).status, "ACTIVA"); // pagó: se reactiva
  assert.equal(run({ status: "BLOQUEADA", oldestUnpaidDueDate: d("2026-12-25") }).status, "ACTIVA"); // factura sin vencer
  assert.equal(run({ status: "GRACIA", oldestUnpaidDueDate: d("2026-12-20") }).status, "ACTIVA"); // vence hoy
});

test("escalera de mora", () => {
  const due = (days: number) => d(new Date(Date.UTC(2026, 11, 20) - days * 86_400_000).toISOString().slice(0, 10));
  const cases: [number, string][] = [
    [1, "GRACIA"], [7, "GRACIA"], [8, "SUSPENDIDA"], [30, "SUSPENDIDA"],
    [31, "BLOQUEADA"], [90, "BLOQUEADA"], [91, "BLOQUEADA"], [400, "BLOQUEADA"],
  ];
  for (const [days, status] of cases) {
    const r = run({ oldestUnpaidDueDate: due(days) });
    assert.equal(r.status, status, `${days} días`);
    assert.equal(r.daysOverdue, days);
    assert.equal(r.proposeCancel, days >= 91, `propone baja a los ${days} días`);
  }
});

test("la baja nunca es automática", () => {
  const r = run({ status: "BLOQUEADA", oldestUnpaidDueDate: d("2025-01-01") });
  assert.notEqual(r.status, "CANCELADA");
  assert.equal(r.proposeCancel, true);
});

test("CANCELADA no sale sola", () => {
  assert.equal(run({ status: "CANCELADA" }).status, "CANCELADA");
  assert.equal(run({ status: "CANCELADA", oldestUnpaidDueDate: d("2026-01-01") }).status, "CANCELADA");
});

test("respeta graceDays del plan", () => {
  assert.equal(run({ graceDays: 3, oldestUnpaidDueDate: d("2026-12-16") }).status, "SUSPENDIDA");
  assert.equal(run({ graceDays: 10, oldestUnpaidDueDate: d("2026-12-11") }).status, "GRACIA");
});

test("prueba vencida sin pago: según el plan, GRACIA o SUSPENDIDA", () => {
  const p = { status: "PRUEBA" as const, trialEndsAt: d("2026-12-17") };
  assert.equal(run({ ...p }).status, "GRACIA");
  assert.equal(run({ ...p, trialEndBehavior: "SUSPENDIDA" }).status, "SUSPENDIDA");
  assert.equal(run({ ...p, trialEndsAt: d("2026-12-01") }).status, "SUSPENDIDA"); // 19 días
});

test("prueba vencida con primera factura todavía sin vencer: sigue en prueba", () => {
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-19"), oldestUnpaidDueDate: d("2026-12-19") }).status, "GRACIA");
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-25"), oldestUnpaidDueDate: d("2026-12-25") }).status, "PRUEBA");
});

test("prueba vencida: pagada → ACTIVA; sin factura ni pago → cuenta desde el fin de la prueba", () => {
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-10"), paidThrough: d("2027-01-09") }).status, "ACTIVA");
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-10") }).status, "SUSPENDIDA"); // 10 días
  assert.equal(run({ status: "PRUEBA", trialEndsAt: d("2026-12-15") }).status, "GRACIA"); // 5 días
});

test("extensión de gracia aprobada frena la suspensión mientras dura", () => {
  const due = d("2026-12-05"); // 15 días
  assert.equal(run({ oldestUnpaidDueDate: due }).status, "SUSPENDIDA");
  assert.equal(run({ oldestUnpaidDueDate: due, graceExtendedUntil: d("2026-12-22") }).status, "GRACIA");
  assert.equal(run({ oldestUnpaidDueDate: due, graceExtendedUntil: d("2026-12-19") }).status, "SUSPENDIDA");
});

test("cobrada por Shopify: la deuda sale del pagado hasta, no de facturas", () => {
  const shop = (paidThrough: string | null, extra: Partial<LifecycleInput> = {}) =>
    run({ billingSource: "SHOPIFY", paidThrough: paidThrough ? d(paidThrough) : null, ...extra });
  assert.equal(shop("2026-12-25").status, "ACTIVA"); // pagado hacia adelante
  assert.equal(shop("2026-12-20").status, "ACTIVA"); // hoy es el día de la renovación
  assert.equal(shop("2026-12-19").status, "ACTIVA"); // se debe desde hoy: todavía no venció
  const g = shop("2026-12-18"); // se debe desde ayer
  assert.equal(g.status, "GRACIA");
  assert.equal(g.daysOverdue, 1);
  assert.equal(g.overdueSince?.toISOString().slice(0, 10), "2026-12-19");
  assert.equal(shop("2026-12-11").status, "SUSPENDIDA"); // 8 días
  assert.equal(shop("2026-11-19").status, "SUSPENDIDA"); // 30 días
  assert.equal(shop("2026-11-18").status, "BLOQUEADA"); // 31 días
  assert.equal(shop("2026-09-19").proposeCancel, true); // 91 días: se propone, nunca automática
  // Las facturas de HQ no cuentan para una suscripción de Shopify
  assert.equal(shop("2026-12-25", { oldestUnpaidDueDate: d("2026-11-01") }).status, "ACTIVA");
  // Llega la renovación (pagado hasta se corre): vuelve a ACTIVA
  assert.equal(shop("2027-01-18", { status: "SUSPENDIDA" }).status, "ACTIVA");
  assert.equal(shop("2026-12-01", { status: "CANCELADA" }).status, "CANCELADA");
});

test("sin deuda, overdueSince es null; con deuda, es el vencimiento contado", () => {
  assert.equal(run({}).overdueSince, null);
  assert.equal(run({ oldestUnpaidDueDate: d("2026-12-10") }).overdueSince?.toISOString().slice(0, 10), "2026-12-10");
});
