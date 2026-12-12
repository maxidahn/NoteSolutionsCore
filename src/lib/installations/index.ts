// Alta automática de una instalación propia (productos PER_CUSTOMER): guarda el avance en la base,
// corre los pasos de engine.ts de a uno y deja todo en la bitácora. Si HQ se reinicia a mitad de
// camino, el alta sigue desde el paso en el que quedó (ficha del cliente o tarea diaria).
import { after } from "next/server";
import type { Installation, Prisma } from "@prisma/client";
import { db } from "../db";
import { audit, type Actor } from "../audit";
import { readEnv } from "../env";
import { sendEmail } from "../email";
import { idempotencyKey, PlatformCallError, PlatformClient } from "../platform-client";
import { RailwayError, railwayFromEnv } from "../railway";
import { applyResult, InstallError, runStep, sendWelcome, type InstallContext, type InstallState, type ServiceRef } from "./engine";
import { PASOS, platformSecretFor, repoFullName, type Paso } from "./plan";

const INCLUDE = { subscription: { include: { product: true, customer: true } } } as const;
type Loaded = Prisma.InstallationGetPayload<{ include: typeof INCLUDE }>;

/** Cuánto dura el candado de quien está avanzando un alta. Se renueva en cada paso. */
const LOCK_MS = 5 * 60_000;
/** Una corrida no pasa de esto; si falta, la retoma la próxima visita a la ficha o la tarea diaria. */
const DRIVE_MS = 40 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Clave de plataforma de la instalación de esta suscripción (se calcula, no se guarda). */
export function installationSecret(sub: { id: string; product: { code: string; secretEnv: string | null; name: string } }): string {
  const master = readEnv(sub.product.secretEnv) || readEnv(`${sub.product.code}_PLATFORM_SECRET`);
  if (!master) throw new PlatformCallError(0, "not_configured", `Falta el secreto de plataforma de ${sub.product.name} en HQ (variable ${sub.product.secretEnv ?? `${sub.product.code}_PLATFORM_SECRET`}).`);
  return platformSecretFor(master, sub.id);
}

/** Cliente firmado de la puerta de plataforma de una instalación propia. */
export function installationClient(sub: { id: string; remoteUrl: string | null; product: { code: string; secretEnv: string | null; name: string } }, url?: string): PlatformClient {
  const base = url ?? sub.remoteUrl;
  if (!base) throw new PlatformCallError(0, "no_instance", "La instalación todavía no está creada");
  return new PlatformClient(base, installationSecret(sub));
}

function toState(i: Installation): InstallState {
  return {
    step: (PASOS.some((p) => p.key === i.step) ? i.step : "proyecto") as Paso,
    projectId: i.projectId,
    environmentId: i.environmentId,
    services: (i.services ?? {}) as Record<string, ServiceRef>,
    url: i.url,
    sendInvite: i.sendInvite,
    stepStartedAt: i.stepStartedAt,
  };
}

function contextFor(i: Loaded): InstallContext {
  const sub = i.subscription;
  const repo = repoFullName(sub.product.repoUrl);
  if (!repo) throw new InstallError(`${sub.product.name} no tiene un repositorio de GitHub válido en la librería de productos.`);
  return {
    // Se pide recién cuando un paso lo usa: reenviar la bienvenida no necesita el token de Railway.
    get railway() {
      return railwayFromEnv();
    },
    door: (url) => installationClient(sub, url),
    // En desarrollo (sin servicio de correo) el enlace queda en la consola; en producción, nunca.
    mail: (m) => sendEmail({ ...m, devHint: process.env.NODE_ENV === "production" ? undefined : m.text.split("\n").find((l) => /^https?:\/\/\S+$/.test(l)) }),
    now: () => new Date(),
    platformSecret: installationSecret(sub),
    sub: {
      id: sub.id,
      plan: sub.plan,
      status: sub.status,
      trialEndsAt: sub.trialEndsAt,
      currentPeriodEnd: sub.currentPeriodEnd,
      adminEmail: sub.adminEmail,
      adminName: sub.adminName,
      customer: { name: sub.customer.name, country: sub.customer.country, contactName: sub.customer.contactName },
      product: { code: sub.product.code, name: sub.product.name, repo, branch: sub.product.repoBranch },
    },
  };
}

/** Crea (o devuelve) el registro del alta. No habla con Railway: eso lo hace driveInstallation. */
export async function startInstallation(subscriptionId: string, actor: Actor, opts: { sendInvite: boolean }): Promise<Installation> {
  const existing = await db.installation.findUnique({ where: { subscriptionId } });
  if (existing) return existing;
  const sub = await db.subscription.findUniqueOrThrow({ where: { id: subscriptionId }, select: { customerId: true, product: { select: { code: true } } } });
  const created = await db.installation.create({ data: { subscriptionId, sendInvite: opts.sendInvite } });
  await audit(actor, "installation.start", "Installation", created.id, { customerId: sub.customerId, meta: { product: sub.product.code } });
  return created;
}

/**
 * Avanza un alta hasta terminarla, fallar o agotar el tiempo. Solo un proceso a la vez (candado en la
 * base). Nunca tira: el error queda en la instalación y en la bitácora.
 */
export async function driveInstallation(installationId: string, actor: Actor, opts: { budgetMs?: number } = {}): Promise<void> {
  const now = new Date();
  const lock = await db.installation.updateMany({
    where: { id: installationId, status: { in: ["PENDIENTE", "EN_CURSO"] }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { status: "EN_CURSO", lockedUntil: new Date(now.getTime() + LOCK_MS) },
  });
  if (lock.count !== 1) return;
  const deadline = Date.now() + (opts.budgetMs ?? DRIVE_MS);
  let failures = 0;
  try {
    while (Date.now() < deadline) {
      const i = await db.installation.findUniqueOrThrow({ where: { id: installationId }, include: INCLUDE });
      if (i.status !== "EN_CURSO") return;
      const customerId = i.subscription.customerId;
      try {
        const st = toState(i);
        const r = await runStep(contextFor(i), st);
        const next = applyResult(st, r, new Date());
        failures = 0;
        if (r.remoteOrgId) {
          await db.subscription.update({
            where: { id: i.subscriptionId },
            data: { remoteOrgId: r.remoteOrgId, remoteUrl: next.url, lastSyncAt: new Date(), lastSyncedStatus: i.subscription.status, lastSyncError: null },
          });
          await audit(actor, "subscription.provision", "Subscription", i.subscriptionId, {
            customerId,
            meta: { remoteOrgId: r.remoteOrgId, product: i.subscription.product.code, url: next.url },
          });
        }
        await db.installation.update({
          where: { id: i.id },
          data: {
            step: next.step,
            stepStartedAt: next.stepStartedAt,
            projectId: next.projectId,
            environmentId: next.environmentId,
            services: next.services as Prisma.InputJsonValue,
            url: next.url,
            lastError: null,
            lockedUntil: new Date(Date.now() + LOCK_MS),
            ...(r.invite ? { inviteSentAt: r.invite.sent ? new Date() : null, inviteError: r.invite.error } : {}),
            ...(r.outcome === "done" ? { status: "LISTA", finishedAt: new Date() } : {}),
          },
        });
        if (r.outcome === "next") await audit(actor, "installation.step", "Installation", i.id, { customerId, meta: { done: st.step, to: next.step } });
        if (r.outcome === "done") {
          await audit(actor, "installation.ready", "Installation", i.id, { customerId, meta: { url: next.url, invite: r.invite ?? null } });
          return;
        }
        if (r.outcome === "wait") await sleep(Math.min(r.waitMs ?? 5_000, Math.max(0, deadline - Date.now())));
      } catch (e) {
        const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        // Un corte de red con Railway se reintenta solo unas veces antes de darlo por fallido.
        if (e instanceof RailwayError && e.transient && ++failures < 4) {
          await sleep(4_000 * failures);
          continue;
        }
        await db.installation.update({ where: { id: i.id }, data: { status: "ERROR", lastError: message, attempts: { increment: 1 } } });
        await audit(actor, "installation.error", "Installation", i.id, { customerId, meta: { step: i.step, error: message } });
        return;
      }
    }
  } catch (e) {
    console.error("[instalacion] no se pudo avanzar", installationId, e);
  } finally {
    await db.installation.updateMany({ where: { id: installationId }, data: { lockedUntil: null } }).catch(() => undefined);
  }
}

/** Deja corriendo el alta sin hacer esperar a quien la pidió. */
export function kickInstallation(installationId: string, actor: Actor): void {
  const run = () => driveInstallation(installationId, actor);
  try {
    after(run);
  } catch {
    // Fuera de un pedido web (tarea programada): se lanza directo.
    void run();
  }
}

/** ¿Hay un alta en curso que nadie está avanzando? (la ficha del cliente la retoma al abrirse). */
export function needsKick(i: Pick<Installation, "status" | "lockedUntil">, now = new Date()): boolean {
  return (i.status === "PENDIENTE" || i.status === "EN_CURSO") && (!i.lockedUntil || i.lockedUntil < now);
}

/** Reintenta un alta que falló, desde el paso en el que quedó. */
export async function retryInstallation(installationId: string, actor: Actor): Promise<boolean> {
  const i = await db.installation.findUnique({ where: { id: installationId }, include: { subscription: { select: { customerId: true } } } });
  if (!i || i.status !== "ERROR") return false;
  const services = Object.fromEntries(Object.entries((i.services ?? {}) as Record<string, ServiceRef>).map(([k, v]) => [k, { ...v, redeploys: 0 }]));
  await db.installation.update({
    where: { id: i.id },
    data: { status: "EN_CURSO", lastError: null, lockedUntil: null, stepStartedAt: new Date(), services },
  });
  await audit(actor, "installation.retry", "Installation", i.id, { customerId: i.subscription.customerId, meta: { step: i.step } });
  return true;
}

/** Tarea diaria: retoma las altas que quedaron a medio camino (por ejemplo, si HQ se reinició). */
export async function resumeInstallations(actor: Actor, budgetMs = 60_000): Promise<number> {
  const pending = await db.installation.findMany({
    where: { status: { in: ["PENDIENTE", "EN_CURSO"] }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
    select: { id: true },
    take: 10,
  });
  for (const p of pending) await driveInstallation(p.id, actor, { budgetMs });
  return pending.length;
}

/** Manda (otra vez) el correo de bienvenida con un enlace nuevo. */
export async function resendWelcome(installationId: string, actor: Actor): Promise<{ sent: boolean; error: string | null }> {
  const i = await db.installation.findUniqueOrThrow({ where: { id: installationId }, include: INCLUDE });
  if (i.status !== "LISTA" || !i.url) return { sent: false, error: "La instalación todavía no está lista." };
  const ctx = contextFor(i);
  const r = await sendWelcome(ctx, i.url);
  await db.installation.update({ where: { id: i.id }, data: { inviteSentAt: r.sent ? new Date() : i.inviteSentAt, inviteError: r.error } });
  await audit(actor, r.sent ? "installation.welcome" : "installation.welcome.error", "Installation", i.id, {
    customerId: i.subscription.customerId,
    meta: { to: i.subscription.adminEmail, error: r.error },
  });
  return r;
}

/**
 * Cierre definitivo: la instalación se declara lista para destruir y recién ahí HQ le pide a Railway
 * que borre el proyecto (con las 48 horas de gracia de Railway). Solo lo llama una aprobación.
 */
export async function destroyInstallation(sub: Loaded["subscription"]): Promise<Record<string, unknown>> {
  const i = await db.installation.findUnique({ where: { subscriptionId: sub.id } });
  const body = { confirmHqRef: sub.id };
  const r = await installationClient(sub).call<Record<string, unknown>>("DELETE", "/api/platform/instance", body, idempotencyKey(["delete", sub.id], body));
  let project: string | null = null;
  if (i?.projectId) {
    await railwayFromEnv().scheduleDelete(i.projectId);
    project = i.projectId;
    await db.installation.update({ where: { id: i.id }, data: { status: "ELIMINADA", lastError: null } });
  }
  await db.subscription.update({ where: { id: sub.id }, data: { remoteUrl: null } });
  return { usage: r.data.usage ?? null, railwayProject: project, railwayDeletion: project ? "programada (48 horas de gracia)" : "sin proyecto registrado: borrar a mano" };
}
