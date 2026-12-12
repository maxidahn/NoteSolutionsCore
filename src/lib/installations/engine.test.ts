import { test } from "node:test";
import assert from "node:assert/strict";
import { PlatformCallError } from "../platform-client";
import type { DeployStatus, Railway, ServiceConfig } from "../railway";
import { applyResult, InstallError, LIMITES, runStep, type Door, type InstallContext, type InstallState } from "./engine";
import { PASOS, PAYROLL_RECIPE } from "./plan";

/** Railway en memoria: guarda lo que HQ le pide y deja decidir cómo le va a cada publicación. */
class FakeRailway implements Railway {
  projects: { id: string; name: string; environmentId: string }[] = [];
  services: { id: string; projectId: string; name: string; config?: ServiceConfig; repo: string | null; branch?: string; deployment: { id: string; status: DeployStatus } | null; deploys: number }[] = [];
  volumes: { id: string; serviceId: string; mountPath: string }[] = [];
  domains: Record<string, string[]> = {};
  variables: { serviceId: string | null; variables: Record<string, string> }[] = [];
  deleted: string[] = [];
  /** Estado que toma una publicación nueva. */
  onDeploy: (name: string) => DeployStatus = () => "SUCCESS";
  /** Si es false, conectar el repositorio no publica solo. */
  autoDeploy = true;
  private n = 0;
  private id = (p: string) => `${p}_${++this.n}`;
  svc(id: string) {
    return this.services.find((s) => s.id === id)!;
  }
  async findProject(name: string) {
    const p = this.projects.find((x) => x.name === name);
    return p ? { id: p.id, environmentId: p.environmentId } : null;
  }
  async createProject(name: string) {
    const p = { id: this.id("proj"), name, environmentId: this.id("env") };
    this.projects.push(p);
    return { id: p.id, environmentId: p.environmentId };
  }
  async listServices(projectId: string) {
    return this.services.filter((s) => s.projectId === projectId).map((s) => ({ id: s.id, name: s.name }));
  }
  async createService(projectId: string, name: string) {
    const s = { id: this.id("svc"), projectId, name, repo: null, deployment: null, deploys: 0 };
    this.services.push(s);
    return { id: s.id };
  }
  async configureService(serviceId: string, _env: string, config: ServiceConfig) {
    this.svc(serviceId).config = config;
  }
  async listVolumes() {
    return this.volumes;
  }
  async createVolume(_p: string, _e: string, serviceId: string, mountPath: string) {
    this.volumes.push({ id: this.id("vol"), serviceId, mountPath });
  }
  async listDomains(_p: string, _e: string, serviceId: string) {
    return this.domains[serviceId] ?? [];
  }
  async createDomain(_e: string, serviceId: string) {
    const d = `web-production-${this.n}.up.railway.app`;
    (this.domains[serviceId] ??= []).push(d);
    return d;
  }
  async setVariables(_p: string, _e: string, serviceId: string | null, variables: Record<string, string>) {
    this.variables.push({ serviceId, variables });
  }
  async serviceState(_e: string, serviceId: string) {
    const s = this.svc(serviceId);
    return { repo: s.repo, deployment: s.deployment };
  }
  async connectRepo(serviceId: string, repo: string, branch: string) {
    const s = this.svc(serviceId);
    s.repo = repo;
    s.branch = branch;
    if (this.autoDeploy) await this.deploy(serviceId);
  }
  async deploy(serviceId: string) {
    const s = this.svc(serviceId);
    s.deploys++;
    s.deployment = { id: this.id("dep"), status: this.onDeploy(s.name) };
  }
  async scheduleDelete(projectId: string) {
    this.deleted.push(projectId);
  }
}

/** Puerta de plataforma simulada de la instalación. */
function fakeDoor(opts: { health?: () => void; link?: () => string } = {}) {
  const calls: { method: string; pathname: string; body: unknown }[] = [];
  const door: Door = {
    async call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", pathname: string, body?: unknown) {
      calls.push({ method, pathname, body });
      if (pathname === "/api/platform/health") opts.health?.();
      if (pathname === "/api/platform/instance") return { status: 201, data: { instance: { id: "inst_1" } } as T };
      if (pathname === "/api/platform/instance/admin-link") return { status: 200, data: { link: (opts.link ?? (() => "https://x/enlace"))(), expiresInHours: 24 } as T };
      return { status: 200, data: {} as T };
    },
  };
  return { door, calls };
}

function setup(over: Partial<InstallContext> = {}) {
  const railway = new FakeRailway();
  const d = fakeDoor();
  const mails: { to: string; subject: string; text: string; html: string }[] = [];
  let clock = new Date("2026-12-11T12:00:00Z").getTime();
  const ctx: InstallContext = {
    railway,
    door: () => d.door,
    mail: async (m) => {
      mails.push(m);
      return "sent";
    },
    now: () => new Date(clock),
    platformSecret: "clave-de-esta-instalacion",
    sub: {
      id: "cmsub000000abc123",
      plan: "base",
      status: "PRUEBA",
      trialEndsAt: new Date("2026-12-25T00:00:00Z"),
      currentPeriodEnd: null,
      adminEmail: "admin@cliente.test",
      adminName: "Ana",
      customer: { name: "Ferretería El Tornillo", country: "MX", contactName: null },
      product: { code: "PAYROLL", name: "Payroll", repo: "maxidahn/Payroll-base", branch: "main" },
    },
    ...over,
  };
  const initial: InstallState = { step: "proyecto", projectId: null, environmentId: null, services: {}, url: null, sendInvite: true, stepStartedAt: new Date(clock) };
  return { railway, ctx, d, mails, initial, advance: (ms: number) => (clock += ms) };
}

/** Corre pasos hasta terminar. `twice` repite cada paso antes de guardar su resultado (simula un corte). */
async function runAll(ctx: InstallContext, st: InstallState, opts: { twice?: boolean; max?: number } = {}) {
  const results = [];
  for (let i = 0; i < (opts.max ?? 60); i++) {
    if (opts.twice) await runStep(ctx, st);
    const r = await runStep(ctx, st);
    results.push({ step: st.step, ...r });
    st = applyResult(st, r, ctx.now());
    if (r.outcome === "done") return { st, results };
  }
  throw new Error(`No terminó: quedó en ${st.step}`);
}

test("alta completa: crea el proyecto con todo y termina con el administrador creado y el correo enviado", async () => {
  const { railway, ctx, d, mails, initial } = setup();
  const { st, results } = await runAll(ctx, initial);

  assert.deepEqual(results.map((r) => r.step), PASOS.map((p) => p.key));
  assert.equal(railway.projects.length, 1);
  assert.equal(railway.projects[0].name, "payroll-ferreteria-el-tornillo-abc123");
  assert.deepEqual(railway.services.map((s) => s.name), PAYROLL_RECIPE.map((s) => s.name));
  for (const s of railway.services) {
    assert.equal(s.repo, "maxidahn/Payroll-base");
    assert.equal(s.branch, "main");
    assert.equal(s.config?.restartPolicyType, "ALWAYS");
    assert.equal(s.config?.dockerfilePath, `deploy/${s.name}/Dockerfile`);
    assert.equal(s.deploys, 1);
  }
  const web = railway.services.find((s) => s.name === "web")!;
  assert.equal(web.config?.healthcheckPath, "/_salud");
  assert.deepEqual(web.config?.preDeployCommand, ["migrar"]);
  assert.deepEqual(railway.volumes.map((v) => v.mountPath), ["/var/lib/postgresql/data", "/var/lib/storage"]);
  assert.equal(st.url, `https://${railway.domains[web.id][0]}`);

  const shared = railway.variables.filter((v) => v.serviceId === null);
  assert.equal(shared.length, 1);
  assert.equal(shared[0].variables.PLATFORM_SECRET, "clave-de-esta-instalacion");
  assert.equal(shared[0].variables.URL_PUBLICA, st.url);
  assert.equal(railway.variables.filter((v) => v.serviceId !== null).length, PAYROLL_RECIPE.length);

  const alta = d.calls.find((c) => c.method === "POST" && c.pathname === "/api/platform/instance")!;
  assert.deepEqual(alta.body, {
    hqRef: "cmsub000000abc123",
    name: "Ferretería El Tornillo",
    admin: { email: "admin@cliente.test", name: "Ana" },
    status: "PRUEBA",
    plan: "base",
    trialEndsAt: "2026-12-25T23:59:59-06:00",
    paidUntil: null,
  });
  assert.equal(results.find((r) => r.step === "alta")!.remoteOrgId, "inst_1");

  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "admin@cliente.test");
  assert.match(mails[0].text, /https:\/\/x\/enlace/);
  assert.match(mails[0].text, new RegExp(st.url!.replace(/[.]/g, "\\.")));
  assert.match(mails[0].text, /Usuario: admin@cliente\.test/);
  assert.deepEqual(results.at(-1)!.invite, { sent: true, error: null });
});

test("repetir cualquier paso no duplica nada ni cambia las claves ya publicadas", async () => {
  const { railway, ctx, d, initial } = setup();
  await runAll(ctx, initial, { twice: true });
  assert.equal(railway.projects.length, 1);
  assert.equal(railway.services.length, PAYROLL_RECIPE.length);
  assert.equal(railway.volumes.length, 2);
  assert.equal(Object.values(railway.domains).flat().length, 1);
  for (const s of railway.services) assert.equal(s.deploys, 1, `${s.name} se publicó una sola vez`);
  // Las claves se pueden regenerar mientras nada se publicó; después, nunca.
  const shared = railway.variables.filter((v) => v.serviceId === null);
  assert.equal(shared.length, 2);
  const st: InstallState = { ...initial, step: "variables", projectId: railway.projects[0].id, environmentId: railway.projects[0].environmentId, url: "https://x", services: Object.fromEntries(railway.services.map((s) => [s.name, { id: s.id, redeploys: 0 }])) };
  assert.equal((await runStep(ctx, st)).outcome, "next");
  assert.equal(railway.variables.filter((v) => v.serviceId === null).length, 2);
  assert.ok(d.calls.filter((c) => c.pathname === "/api/platform/instance").length >= 1);
});

test("mientras los servicios arrancan, espera; cuando están todos listos, sigue", async () => {
  const { railway, ctx, initial } = setup();
  railway.onDeploy = () => "BUILDING";
  let st = initial;
  for (let i = 0; i < 7; i++) st = applyResult(st, await runStep(ctx, st), ctx.now());
  assert.equal(st.step, "esperar");
  const r1 = await runStep(ctx, st);
  assert.equal(r1.outcome, "wait");
  for (const s of railway.services) s.deployment!.status = "SUCCESS";
  assert.equal((await runStep(ctx, st)).outcome, "next");
});

test("si Railway no publica solo, HQ lo pide después de un rato", async () => {
  const { railway, ctx, initial, advance } = setup();
  railway.autoDeploy = false;
  let st = initial;
  for (let i = 0; i < 7; i++) st = applyResult(st, await runStep(ctx, st), ctx.now());
  assert.equal((await runStep(ctx, st)).outcome, "wait");
  assert.ok(railway.services.every((s) => s.deploys === 0));
  advance(LIMITES.publicarSoloMs + 1_000);
  const r = await runStep(ctx, st);
  assert.ok(railway.services.every((s) => s.deploys === 1));
  st = applyResult(st, r, ctx.now());
  assert.equal((await runStep(ctx, st)).outcome, "next");
});

test("un servicio que falla se vuelve a publicar unas veces y después el alta se detiene con un mensaje claro", async () => {
  const { railway, ctx, initial } = setup();
  railway.onDeploy = (name) => (name === "web" ? "FAILED" : "SUCCESS");
  let st = initial;
  for (let i = 0; i < 7; i++) st = applyResult(st, await runStep(ctx, st), ctx.now());
  for (let i = 0; i < LIMITES.reintentosPorServicio; i++) {
    const r = await runStep(ctx, st);
    assert.equal(r.outcome, "wait");
    st = applyResult(st, r, ctx.now());
  }
  assert.equal(st.services.web.redeploys, LIMITES.reintentosPorServicio);
  await assert.rejects(runStep(ctx, st), (e) => e instanceof InstallError && /"web" no pudo arrancar/.test(e.message));
  // Reintentar desde la ficha pone los contadores en cero y sigue desde el mismo paso.
  railway.onDeploy = () => "SUCCESS";
  st = { ...st, services: Object.fromEntries(Object.entries(st.services).map(([k, v]) => [k, { ...v, redeploys: 0 }])) };
  st = applyResult(st, await runStep(ctx, st), ctx.now());
  assert.equal((await runStep(ctx, st)).outcome, "next");
  assert.equal(railway.projects.length, 1);
});

test("un servicio caído al principio se deja reiniciar solo; si sigue caído, se vuelve a publicar", async () => {
  const { railway, ctx, initial, advance } = setup();
  railway.onDeploy = (name) => (name === "auth" ? "CRASHED" : "SUCCESS");
  let st = initial;
  for (let i = 0; i < 7; i++) st = applyResult(st, await runStep(ctx, st), ctx.now());
  assert.equal((await runStep(ctx, st)).outcome, "wait");
  assert.equal(railway.services.find((s) => s.name === "auth")!.deploys, 1);
  advance(LIMITES.asentarMs + 1_000);
  railway.onDeploy = () => "SUCCESS";
  st = applyResult(st, await runStep(ctx, st), ctx.now());
  assert.equal(railway.services.find((s) => s.name === "auth")!.deploys, 2);
  assert.equal((await runStep(ctx, st)).outcome, "next");
});

test("si no termina de arrancar a tiempo, el alta se detiene", async () => {
  const { railway, ctx, initial, advance } = setup();
  railway.onDeploy = () => "BUILDING";
  let st = initial;
  for (let i = 0; i < 7; i++) st = applyResult(st, await runStep(ctx, st), ctx.now());
  advance(LIMITES.esperarMs + 1_000);
  await assert.rejects(runStep(ctx, st), (e) => e instanceof InstallError && /no terminó de arrancar/.test(e.message));
});

test("comprobar que responde: espera si todavía no contesta y se detiene si no reconoce la clave", async () => {
  const st: InstallState = { step: "salud", projectId: "p", environmentId: "e", services: {}, url: "https://x", sendInvite: true, stepStartedAt: new Date("2026-12-11T12:00:00Z") };
  let fail: PlatformCallError | null = new PlatformCallError(502, "database", "La base no respondió");
  const d = fakeDoor({ health: () => { if (fail) throw fail; } });
  const { ctx, advance } = setup();
  const c = { ...ctx, door: () => d.door };
  assert.equal((await runStep(c, st)).outcome, "wait");
  fail = new PlatformCallError(401, "bad_signature", "Firma inválida");
  await assert.rejects(runStep(c, st), (e) => e instanceof InstallError && /no reconoce la clave/.test(e.message));
  fail = new PlatformCallError(0, "network", "No responde el producto");
  advance(LIMITES.saludMs + 1_000);
  await assert.rejects(runStep(c, st), (e) => e instanceof InstallError && /no responde/.test(e.message));
  fail = null;
  assert.equal((await runStep(c, st)).outcome, "next");
});

test("la bienvenida no bloquea el alta: sin envío configurado queda lista y avisa", async () => {
  const st: InstallState = { step: "bienvenida", projectId: "p", environmentId: "e", services: {}, url: "https://x", sendInvite: true, stepStartedAt: new Date() };
  const { ctx } = setup();
  const logged = await runStep({ ...ctx, mail: async () => "logged" }, st);
  assert.equal(logged.outcome, "done");
  assert.equal(logged.invite?.sent, false);
  assert.match(logged.invite!.error!, /RESEND_API_KEY/);

  const none = await runStep(ctx, { ...st, sendInvite: false });
  assert.equal(none.outcome, "done");
  assert.equal(none.invite, undefined);

  const active: Door = { async call() { throw new PlatformCallError(409, "already_active", "Ya entró"); } };
  const r = await runStep({ ...ctx, door: () => active }, st);
  assert.equal(r.outcome, "done");
  assert.match(r.invite!.error!, /ya entró/);
});
