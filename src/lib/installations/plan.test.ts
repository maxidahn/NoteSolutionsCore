import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { endOfDay, PASOS, PAYROLL_RECIPE, platformSecretFor, projectName, repoFullName, sharedVariables, siguientePaso, slug } from "./plan";

test("el nombre del proyecto es legible, sin acentos y único por suscripción", () => {
  assert.equal(slug("Café Ñandú S.A."), "cafe-nandu-s-a");
  assert.equal(slug("  ¡¡¡  "), "cliente");
  assert.equal(projectName("PAYROLL", "Ferretería El Tornillo", "cmabc123XYZ789"), "payroll-ferreteria-el-tornillo-xyz789");
  assert.notEqual(projectName("PAYROLL", "Mismo Nombre", "aaaaaa111111"), projectName("PAYROLL", "Mismo Nombre", "aaaaaa222222"));
  assert.ok(projectName("PAYROLL", "x".repeat(200), "cmabc123XYZ789").length <= 50);
});

test("el repositorio sale de la dirección de GitHub del producto", () => {
  assert.equal(repoFullName("https://github.com/maxidahn/Payroll-base"), "maxidahn/Payroll-base");
  assert.equal(repoFullName("https://github.com/maxidahn/Payroll-base.git"), "maxidahn/Payroll-base");
  assert.equal(repoFullName("https://gitlab.com/x/y"), null);
  assert.equal(repoFullName(null), null);
});

test("la clave de plataforma se recalcula igual y es distinta para cada suscripción", () => {
  const a = platformSecretFor("maestro", "sub_1");
  assert.equal(a, platformSecretFor("maestro", "sub_1"));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, platformSecretFor("maestro", "sub_2"));
  assert.notEqual(a, platformSecretFor("otro-maestro", "sub_1"));
});

test("las claves de una instalación son nuevas cada vez y las credenciales de servicio están bien firmadas", () => {
  const v = sharedVariables({ platformSecret: "p", publicUrl: "https://x.up.railway.app", now: new Date("2026-12-11T00:00:00Z") });
  const w = sharedVariables({ platformSecret: "p", publicUrl: "https://x.up.railway.app" });
  assert.deepEqual(Object.keys(v).sort(), ["ANON_KEY", "JWT_SECRET", "PLATFORM_SECRET", "POSTGRES_PASSWORD", "REALTIME_DB_ENC_KEY", "REALTIME_SECRET_KEY_BASE", "SERVICE_ROLE_KEY", "URL_PUBLICA"]);
  assert.notEqual(v.JWT_SECRET, w.JWT_SECRET);
  assert.notEqual(v.POSTGRES_PASSWORD, w.POSTGRES_PASSWORD);
  assert.equal(v.REALTIME_DB_ENC_KEY.length, 16);
  assert.equal(v.PLATFORM_SECRET, "p");
  for (const [key, role] of [["ANON_KEY", "anon"], ["SERVICE_ROLE_KEY", "service_role"]] as const) {
    const [head, body, sig] = v[key].split(".");
    assert.equal(sig, createHmac("sha256", v.JWT_SECRET).update(`${head}.${body}`).digest("base64url"));
    const claims = JSON.parse(Buffer.from(body, "base64url").toString());
    assert.equal(claims.role, role);
    assert.equal(claims.iss, "supabase");
    assert.ok(claims.exp - claims.iat > 9 * 365 * 24 * 3600);
  }
});

test("la receta usa solo variables compartidas que existen y tiene un único servicio público", () => {
  const shared = new Set(Object.keys(sharedVariables({ platformSecret: "p", publicUrl: "u" })));
  for (const s of PAYROLL_RECIPE)
    for (const value of Object.values(s.variables))
      for (const m of value.matchAll(/\$\{\{shared\.(\w+)\}\}/g)) assert.ok(shared.has(m[1]), `${s.name} usa ${m[1]}`);
  assert.equal(PAYROLL_RECIPE.filter((s) => s.public).length, 1);
  assert.equal(PAYROLL_RECIPE[0].name, "db");
  assert.deepEqual(PAYROLL_RECIPE.filter((s) => s.volume).map((s) => s.name), ["db", "storage"]);
});

test("los pasos van en orden y terminan en la bienvenida", () => {
  assert.equal(PASOS[0].key, "proyecto");
  assert.equal(siguientePaso("proyecto"), "servicios");
  assert.equal(siguientePaso("bienvenida"), null);
  assert.ok(PASOS.findIndex((p) => p.key === "variables") < PASOS.findIndex((p) => p.key === "publicar"));
  assert.ok(PASOS.findIndex((p) => p.key === "dominio") < PASOS.findIndex((p) => p.key === "variables"));
});

test("las fechas viajan como fin del día del país del cliente", () => {
  assert.equal(endOfDay(new Date("2026-12-25T00:00:00Z"), "AR"), "2026-12-25T23:59:59-03:00");
  assert.equal(endOfDay(new Date("2026-12-25T00:00:00Z"), "MX"), "2026-12-25T23:59:59-06:00");
  assert.equal(endOfDay(null, "MX"), null);
});
