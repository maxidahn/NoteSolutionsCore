import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { CARPETA_SKILLS, MANIFIESTO, faltantes, todasLasSkills } from "./skills";
import { ROLE_PERMISSIONS } from "./permissions";

test("cada skill del manifiesto está copiado en .claude/skills", () => {
  const sin = todasLasSkills().filter((s) => !existsSync(path.join(CARPETA_SKILLS, s, "SKILL.md")));
  assert.deepEqual(sin, []);
  for (const role of Object.keys(MANIFIESTO) as (keyof typeof MANIFIESTO)[]) assert.deepEqual(faltantes(role), []);
});

test("las rutinas usan skills del propio agente y ninguna está activa sin decisión del dueño", () => {
  for (const [role, m] of Object.entries(MANIFIESTO)) {
    for (const r of m.rutinas) {
      assert.equal(r.activa, false, `${role}/${r.id}`);
      for (const s of r.skills) assert.ok(m.skills.includes(s), `${role}/${r.id} usa ${s}`);
    }
  }
});

test("faltantes detecta un skill que no está en la carpeta", () => {
  assert.deepEqual(faltantes("CONTACT_CENTER", "/no/existe"), ["support-ops", "customer-success-manager"]);
});

test("Marketing no lee clientes ni cobros", () => {
  for (const p of ROLE_PERMISSIONS.MARKETING) assert.ok(!/^(customers|invoices|subscriptions|usage|tickets)/.test(p), p);
});

test("las corridas validan datos y skills del manifiesto", async () => {
  const { inicioSchema, cierreSchema, skillsAjenas } = await import("./runs");
  assert.ok(inicioSchema.safeParse({ task: "calendario-semanal", skills: ["copywriting"] }).success);
  assert.ok(!inicioSchema.safeParse({ task: "Calendario Semanal" }).success);
  assert.deepEqual(skillsAjenas("MARKETING", ["copywriting", "support-ops"]), ["support-ops"]);
  assert.ok(!cierreSchema.safeParse({ status: "LISTO", deliverableUrl: "http://inseguro.com" }).success);
  assert.ok(!cierreSchema.safeParse({ status: "EN_CURSO" }).success);
});
