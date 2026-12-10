import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleAmount, differsFromList, normalizeRepoUrl, sameRepo } from "./pricing";

test("el precio anual es 12 veces el mensual de lista", () => {
  assert.equal(cycleAmount("25000", "MENSUAL").toString(), "25000");
  assert.equal(cycleAmount("25000.50", "ANUAL").toString(), "300006");
});

test("detecta cuando la suscripción quedó distinta de la lista", () => {
  const list = { monthlyAmount: "30000", currency: "ARS" as const };
  assert.equal(differsFromList({ price: "30000", currency: "ARS", cycle: "MENSUAL" }, list), false);
  assert.equal(differsFromList({ price: "25000", currency: "ARS", cycle: "MENSUAL" }, list), true);
  assert.equal(differsFromList({ price: "360000", currency: "ARS", cycle: "ANUAL" }, list), false);
  assert.equal(differsFromList({ price: "30000", currency: "USD", cycle: "MENSUAL" }, list), true);
  assert.equal(differsFromList({ price: "30000", currency: "ARS", cycle: "MENSUAL" }, null), false);
});

test("normaliza URLs de GitHub y rechaza otras", () => {
  assert.equal(normalizeRepoUrl("https://github.com/maxidahn/Payroll-base.git"), "https://github.com/maxidahn/Payroll-base");
  assert.equal(normalizeRepoUrl(" https://www.github.com/maxidahn/al-dia/ "), "https://github.com/maxidahn/al-dia");
  assert.equal(normalizeRepoUrl(""), null);
  assert.equal(normalizeRepoUrl(null), null);
  assert.throws(() => normalizeRepoUrl("https://gitlab.com/a/b"));
  assert.throws(() => normalizeRepoUrl("https://github.com/maxidahn"));
  assert.throws(() => normalizeRepoUrl("https://github.com/maxidahn/al-dia/tree/main"));
  assert.throws(() => normalizeRepoUrl("javascript:alert(1)"));
});

test("el mismo repositorio sin importar mayúsculas", () => {
  assert.equal(sameRepo("https://github.com/maxidahn/Payroll-base", "https://github.com/maxidahn/payroll-base"), true);
  assert.equal(sameRepo("https://github.com/maxidahn/al-dia", "https://github.com/maxidahn/payroll-base"), false);
  assert.equal(sameRepo(null, "x"), false);
});
