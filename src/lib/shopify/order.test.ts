import { test } from "node:test";
import assert from "node:assert/strict";
import { shopifyHmac, verifyShopifyHmac } from "./signature";
import { addMonths, countryFor, customerName, cycleFor, extendPeriod, lineAmount, summarize, type OrderSummary } from "./order";
import { parseDay } from "../dates";

const d = (s: string) => parseDay(s)!;
const iso = (x: Date) => x.toISOString().slice(0, 10);

test("firma: válida, alterada, otro secreto, sin encabezado", () => {
  const body = JSON.stringify({ id: 1, name: "#1001" });
  const h = shopifyHmac("secreto", body);
  assert.equal(verifyShopifyHmac("secreto", body, h), true);
  assert.equal(verifyShopifyHmac("secreto", body + " ", h), false);
  assert.equal(verifyShopifyHmac("otro", body, h), false);
  assert.equal(verifyShopifyHmac("secreto", body, null), false);
  assert.equal(verifyShopifyHmac("", body, h), false);
  assert.equal(verifyShopifyHmac("secreto", body, "corta"), false);
});

test("meses calendario: fin de mes y cambio de año", () => {
  assert.equal(iso(addMonths(d("2026-12-10"), 1)), "2027-01-10");
  assert.equal(iso(addMonths(d("2027-01-31"), 1)), "2027-02-28");
  assert.equal(iso(addMonths(d("2028-01-31"), 1)), "2028-02-29");
  assert.equal(iso(addMonths(d("2026-12-10"), 12)), "2027-12-10");
});

test("extensión del pagado hasta: desde el vigente o desde hoy", () => {
  const today = d("2026-12-10");
  assert.deepEqual(Object.values(extendPeriod(null, today, 1)).map(iso), ["2026-12-10", "2027-01-10"]); // primera compra
  assert.deepEqual(Object.values(extendPeriod(d("2026-12-20"), today, 1)).map(iso), ["2026-12-20", "2027-01-20"]); // renovación anticipada
  assert.deepEqual(Object.values(extendPeriod(d("2026-11-30"), today, 1)).map(iso), ["2026-12-10", "2027-01-10"]); // llegó tarde
  assert.deepEqual(Object.values(extendPeriod(today, today, 1)).map(iso), ["2026-12-10", "2027-01-10"]); // el mismo día
});

test("importe de la línea: precio × cantidad menos descuentos, nunca negativo", () => {
  assert.equal(lineAmount("25000.00", 1, []).toFixed(2), "25000.00");
  assert.equal(lineAmount("25000.00", 2, ["5000.00"]).toFixed(2), "45000.00");
  assert.equal(lineAmount("100", 1, ["150"]).toFixed(2), "0.00");
});

test("país, ciclo y nombre del cliente", () => {
  assert.equal(countryFor("MX", "USD", "ALDIA"), "MX");
  assert.equal(countryFor("", "ARS", "PAYROLL"), "AR");
  assert.equal(countryFor("US", "USD", "PAYROLL"), "MX");
  assert.equal(cycleFor(1), "MENSUAL");
  assert.equal(cycleFor(12), "ANUAL");
  assert.equal(cycleFor(24), "ANUAL");
});

test("resumen del pedido: solo lo necesario, con importes y mail", () => {
  const s = summarize("orders/paid", {
    id: 5550001,
    name: "#1001",
    email: "Compras@Inmo.test",
    currency: "ars",
    total_price: "25000.00",
    phone: "+54 11 0000-0000",
    customer: { id: 777, email: "compras@inmo.test", first_name: "Ana", last_name: "Pérez" },
    billing_address: { company: "Inmobiliaria Sur", country_code: "AR", name: "Ana Pérez", address1: "Calle 123" },
    shipping_address: { address1: "Calle 123" },
    line_items: [{ id: 9001, sku: "ALDIA-BASE-1M", title: "AlDía Base", quantity: 1, price: "25000.00", discount_allocations: [] }],
  }) as OrderSummary;
  assert.equal(s.kind, "order");
  assert.equal(s.orderId, "5550001");
  assert.equal(s.email, "compras@inmo.test");
  assert.equal(s.currency, "ARS");
  assert.equal(s.customer?.id, "777");
  assert.equal(s.lines[0]?.amount, "25000.00");
  assert.equal(customerName(s), "Inmobiliaria Sur");
  const json = JSON.stringify(s);
  assert.ok(!json.includes("Calle 123") && !json.includes("0000-0000"), "no guarda dirección ni teléfono");
});

test("resumen del reembolso: suma solo las transacciones exitosas", () => {
  const s = summarize("refunds/create", {
    id: 1,
    order_id: 5550001,
    transactions: [
      { amount: "10000.00", currency: "ARS", kind: "refund", status: "success" },
      { amount: "5000.00", currency: "ARS", kind: "refund", status: "failure" },
    ],
  });
  assert.deepEqual(s, { kind: "refund", refundId: "1", orderId: "5550001", amount: "10000.00", currency: "ARS" });
});

test("aviso con forma inesperada tira", () => {
  assert.throws(() => summarize("orders/paid", { id: 1 }));
});
