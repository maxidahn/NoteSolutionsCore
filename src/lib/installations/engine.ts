// Motor del alta de una instalación propia: ejecuta UN paso por llamada y dice qué sigue.
// No toca la base de HQ (eso lo hace index.ts), así se puede probar con Railway y la puerta simulados.
// Todos los pasos se pueden repetir: antes de crear algo miran si ya existe.
import type { SubscriptionStatus } from "@prisma/client";
import { idempotencyKey, PlatformCallError } from "../platform-client";
import type { Railway, DeployStatus } from "../railway";
import { COMPANY_NAME } from "../brand";
import { escapeHtml } from "../email";
import { endOfDay, PAYROLL_RECIPE, projectName, sharedVariables, siguientePaso, type Paso, type RecipeService } from "./plan";

export class InstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstallError";
  }
}

export type ServiceRef = { id: string; redeploys: number };

export type InstallState = {
  step: Paso;
  projectId: string | null;
  environmentId: string | null;
  services: Record<string, ServiceRef>;
  url: string | null;
  sendInvite: boolean;
  stepStartedAt: Date;
};

export type Door = {
  call<T = Record<string, unknown>>(method: "GET" | "POST" | "PATCH" | "DELETE", pathname: string, body?: unknown, key?: string): Promise<{ status: number; data: T }>;
};

export type Mailer = (p: { to: string; subject: string; html: string; text: string }) => Promise<"sent" | "logged" | "failed">;

export type InstallContext = {
  railway: Railway;
  /** Cliente firmado de la puerta de plataforma de la instalación. */
  door: (url: string) => Door;
  mail: Mailer;
  now: () => Date;
  platformSecret: string;
  recipe?: RecipeService[];
  sub: {
    id: string;
    plan: string;
    status: SubscriptionStatus;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    adminEmail: string;
    adminName: string | null;
    customer: { name: string; country: "AR" | "MX"; contactName: string | null };
    product: { code: string; name: string; repo: string; branch: string };
  };
};

export type StepResult = {
  /** "next": pasar al paso siguiente. "wait": repetir este paso dentro de `waitMs`. "done": instalación lista. */
  outcome: "next" | "wait" | "done";
  waitMs?: number;
  patch?: Partial<Pick<InstallState, "projectId" | "environmentId" | "services" | "url">>;
  /** Solo el paso "alta": id de la instalación en el producto. */
  remoteOrgId?: string;
  /** Solo el paso "bienvenida". */
  invite?: { sent: boolean; error: string | null };
};

/** Tiempos de espera de los pasos que dependen de Railway. */
export const LIMITES = {
  /** Si Railway no publicó solo después de conectar el repositorio, HQ lo pide. */
  publicarSoloMs: 45_000,
  /** Antes de esto, un servicio caído se deja reiniciar solo (los demás todavía están arrancando). */
  asentarMs: 120_000,
  esperarMs: 30 * 60_000,
  saludMs: 10 * 60_000,
  reintentosPorServicio: 3,
};

const EN_CAMINO: DeployStatus[] = ["BUILDING", "DEPLOYING", "INITIALIZING", "QUEUED", "WAITING"];

function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new InstallError(`Falta ${what}: el alta quedó en un estado inesperado.`);
  return v;
}

export async function runStep(ctx: InstallContext, st: InstallState): Promise<StepResult> {
  const recipe = ctx.recipe ?? PAYROLL_RECIPE;
  const { railway, sub } = ctx;
  const elapsed = ctx.now().getTime() - st.stepStartedAt.getTime();

  switch (st.step) {
    case "proyecto": {
      const name = projectName(sub.product.code, sub.customer.name, sub.id);
      const p = (await railway.findProject(name)) ?? (await railway.createProject(name, `${sub.product.name} de ${sub.customer.name} · creado por HQ`));
      return { outcome: "next", patch: { projectId: p.id, environmentId: need(p.environmentId, "el entorno del proyecto") } };
    }

    case "servicios": {
      const projectId = need(st.projectId, "el proyecto");
      const existing = await railway.listServices(projectId);
      const services: Record<string, ServiceRef> = {};
      for (const r of recipe) {
        const id = existing.find((s) => s.name === r.name)?.id ?? (await railway.createService(projectId, r.name)).id;
        services[r.name] = { id, redeploys: st.services[r.name]?.redeploys ?? 0 };
      }
      return { outcome: "next", patch: { services } };
    }

    case "configuracion": {
      const environmentId = need(st.environmentId, "el entorno");
      for (const r of recipe) {
        await railway.configureService(need(st.services[r.name], `el servicio ${r.name}`).id, environmentId, {
          dockerfilePath: r.dockerfile,
          restartPolicyType: "ALWAYS",
          ...(r.watch ? { watchPatterns: r.watch } : {}),
          ...(r.public ? { healthcheckPath: r.public.health, healthcheckTimeout: 300, preDeployCommand: r.public.preDeploy } : {}),
        });
      }
      return { outcome: "next" };
    }

    case "volumenes": {
      const projectId = need(st.projectId, "el proyecto");
      const environmentId = need(st.environmentId, "el entorno");
      const existing = await railway.listVolumes(projectId);
      for (const r of recipe) {
        if (!r.volume) continue;
        const serviceId = need(st.services[r.name], `el servicio ${r.name}`).id;
        if (!existing.some((v) => v.serviceId === serviceId && v.mountPath === r.volume)) await railway.createVolume(projectId, environmentId, serviceId, r.volume);
      }
      return { outcome: "next" };
    }

    case "dominio": {
      const projectId = need(st.projectId, "el proyecto");
      const environmentId = need(st.environmentId, "el entorno");
      const web = recipe.find((r) => r.public);
      if (!web?.public) throw new InstallError("La receta no tiene un servicio público.");
      const serviceId = need(st.services[web.name], `el servicio ${web.name}`).id;
      const domain = (await railway.listDomains(projectId, environmentId, serviceId))[0] ?? (await railway.createDomain(environmentId, serviceId, web.public.port));
      return { outcome: "next", patch: { url: `https://${domain}` } };
    }

    case "variables": {
      const projectId = need(st.projectId, "el proyecto");
      const environmentId = need(st.environmentId, "el entorno");
      const url = need(st.url, "la dirección web");
      // Las claves se generan una sola vez: si la base ya se publicó, cambiarlas la dejaría inaccesible.
      const db = st.services[recipe[0].name];
      if (db && (await railway.serviceState(environmentId, db.id)).deployment) return { outcome: "next" };
      await railway.setVariables(projectId, environmentId, null, sharedVariables({ platformSecret: ctx.platformSecret, publicUrl: url, now: ctx.now() }));
      for (const r of recipe) await railway.setVariables(projectId, environmentId, need(st.services[r.name], `el servicio ${r.name}`).id, r.variables);
      return { outcome: "next" };
    }

    case "publicar": {
      const environmentId = need(st.environmentId, "el entorno");
      for (const r of recipe) {
        const id = need(st.services[r.name], `el servicio ${r.name}`).id;
        if (!(await railway.serviceState(environmentId, id)).repo) await railway.connectRepo(id, sub.product.repo, sub.product.branch);
      }
      return { outcome: "next" };
    }

    case "esperar": {
      const environmentId = need(st.environmentId, "el entorno");
      const services = { ...st.services };
      let changed = false;
      let ready = 0;
      const again = async (name: string, why: string) => {
        const ref = services[name];
        if (ref.redeploys >= LIMITES.reintentosPorServicio) throw new InstallError(`El servicio "${name}" no pudo arrancar en Railway (${why}). Revisá sus registros en el proyecto y reintentá.`);
        await railway.deploy(ref.id, environmentId);
        services[name] = { ...ref, redeploys: ref.redeploys + 1 };
        changed = true;
      };
      for (const r of recipe) {
        const ref = need(services[r.name], `el servicio ${r.name}`);
        const d = (await railway.serviceState(environmentId, ref.id)).deployment;
        if (d?.status === "SUCCESS") ready++;
        else if (d?.status === "NEEDS_APPROVAL") throw new InstallError(`Railway pide aprobar a mano la publicación del servicio "${r.name}".`);
        else if (d?.status === "FAILED") await again(r.name, "falló al construirse o al preparar la base");
        else if (d?.status === "CRASHED") {
          if (elapsed > LIMITES.asentarMs) await again(r.name, "se cae al arrancar");
        } else if (!d || !EN_CAMINO.includes(d.status)) {
          // Sin publicación (o salteada): si Railway no la empezó solo, se la pide HQ.
          if (elapsed > LIMITES.publicarSoloMs) await again(r.name, "no se publica");
        }
      }
      if (ready === recipe.length) return { outcome: "next", patch: changed ? { services } : undefined };
      if (elapsed > LIMITES.esperarMs) throw new InstallError(`La instalación no terminó de arrancar en ${Math.round(LIMITES.esperarMs / 60_000)} minutos (${ready} de ${recipe.length} servicios listos).`);
      return { outcome: "wait", waitMs: 10_000, patch: changed ? { services } : undefined };
    }

    case "salud": {
      const url = need(st.url, "la dirección web");
      try {
        await ctx.door(url).call("GET", "/api/platform/health");
        return { outcome: "next" };
      } catch (e) {
        if (e instanceof PlatformCallError && e.status === 401)
          throw new InstallError("La instalación no reconoce la clave de HQ. ¿Cambió el secreto de plataforma de Payroll en HQ después de crearla?");
        if (elapsed > LIMITES.saludMs) throw new InstallError(`La instalación está publicada pero no responde: ${e instanceof Error ? e.message : String(e)}`);
        return { outcome: "wait", waitMs: 8_000 };
      }
    }

    case "alta": {
      const url = need(st.url, "la dirección web");
      const body = {
        hqRef: sub.id,
        name: sub.customer.name,
        admin: { email: sub.adminEmail, name: sub.adminName || sub.customer.contactName || "Administración" },
        status: sub.status,
        plan: sub.plan,
        trialEndsAt: endOfDay(sub.trialEndsAt, sub.customer.country),
        paidUntil: endOfDay(sub.currentPeriodEnd, sub.customer.country),
      };
      // Repetir el alta es seguro: la instalación no duplica al administrador ni acepta otra suscripción.
      const r = await ctx.door(url).call<{ instance: { id: string } }>("POST", "/api/platform/instance", body, idempotencyKey(["create", sub.id], body));
      return { outcome: "next", remoteOrgId: r.data.instance.id };
    }

    case "bienvenida": {
      if (!st.sendInvite) return { outcome: "done" };
      return { outcome: "done", invite: await sendWelcome(ctx, need(st.url, "la dirección web")) };
    }
  }
}

/** Pide el enlace de un solo uso y manda el correo de bienvenida. Nunca tira: devuelve qué pasó. */
export async function sendWelcome(ctx: Pick<InstallContext, "door" | "mail" | "sub">, url: string): Promise<{ sent: boolean; error: string | null }> {
  const { sub } = ctx;
  let link: string;
  let hours = 24;
  try {
    const body = { email: sub.adminEmail };
    const r = await ctx.door(url).call<{ link: string; expiresInHours?: number }>("POST", "/api/platform/instance/admin-link", body);
    link = r.data.link;
    hours = r.data.expiresInHours ?? 24;
  } catch (e) {
    if (e instanceof PlatformCallError && e.code === "already_active") return { sent: false, error: "El administrador ya entró a su cuenta: no hace falta otro enlace." };
    return { sent: false, error: `No se pudo generar el enlace de acceso: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) };
  }
  const who = sub.adminName || sub.customer.contactName;
  const hi = who ? `Hola, ${who}:` : "Hola:";
  const result = await ctx.mail({
    to: sub.adminEmail,
    subject: `Tu cuenta de ${sub.product.name} ya está lista`,
    text: [
      hi,
      "",
      `La cuenta de ${sub.product.name} de ${sub.customer.name} ya está lista.`,
      "",
      `Dirección: ${url}`,
      `Usuario: ${sub.adminEmail}`,
      "",
      `Para entrar por primera vez hay que definir la contraseña con este enlace (vale ${hours} horas y un solo uso):`,
      link,
      "",
      "Con esa cuenta de administrador se cargan los datos de la empresa, las sucursales y el equipo.",
      "",
      COMPANY_NAME,
    ].join("\n"),
    html: [
      `<p>${escapeHtml(hi)}</p>`,
      `<p>La cuenta de ${escapeHtml(sub.product.name)} de <strong>${escapeHtml(sub.customer.name)}</strong> ya está lista.</p>`,
      `<p>Dirección: <a href="${escapeHtml(url)}">${escapeHtml(url)}</a><br>Usuario: ${escapeHtml(sub.adminEmail)}</p>`,
      `<p>Para entrar por primera vez hay que definir la contraseña (el enlace vale ${hours} horas y un solo uso):</p>`,
      `<p><a href="${escapeHtml(link)}">Definir mi contraseña</a></p>`,
      `<p>Con esa cuenta de administrador se cargan los datos de la empresa, las sucursales y el equipo.</p>`,
      `<p>${escapeHtml(COMPANY_NAME)}</p>`,
    ].join(""),
  });
  if (result === "sent") return { sent: true, error: null };
  return {
    sent: false,
    error: result === "logged" ? "HQ no tiene configurado el envío de correos (variable RESEND_API_KEY)." : "El servicio de correo rechazó el envío.",
  };
}

/** Aplica el resultado de un paso al estado (lo usa index.ts al guardar y las pruebas al simular). */
export function applyResult(st: InstallState, r: StepResult, now: Date): InstallState {
  const next = r.outcome === "next" ? siguientePaso(st.step) : null;
  return { ...st, ...r.patch, ...(next ? { step: next, stepStartedAt: now } : {}) };
}
