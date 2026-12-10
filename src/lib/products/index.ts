// Adaptadores de productos: misma interfaz para todos. HQ nunca toca la base de un producto; le habla por su API.
import type { Customer, Product, Subscription, SubscriptionStatus } from "@prisma/client";
import { readEnv } from "../env";
import { idempotencyKey, PlatformCallError, PlatformClient } from "../platform-client";
import { isoDay } from "../dates";

export type SubWithRelations = Subscription & { product: Product; customer: Customer };

export type PushState = {
  status: SubscriptionStatus;
  note: string | null;
  paidUntil: Date | null;
  plan: string;
  maxProperties: number | null;
};

export type SyncOutcome = { synced: boolean; manual?: boolean; replay?: boolean; detail?: string };

export interface ProductAdapter {
  /** "api": sincroniza solo. "manual": HQ registra el cambio y alguien lo aplica a mano en el producto. */
  kind: "api" | "manual";
  health(product: Product): Promise<{ ok: boolean; detail: string }>;
  createInstance(sub: SubWithRelations, opts: { sendInvite: boolean }): Promise<{ remoteOrgId: string | null; manual?: boolean }>;
  pushState(sub: SubWithRelations, state: PushState, day: Date): Promise<SyncOutcome>;
  usage(sub: SubWithRelations): Promise<Record<string, unknown> | null>;
  /** Copia completa de los datos del cliente en el producto. null si el producto no lo permite. */
  exportData(sub: SubWithRelations): Promise<Record<string, unknown> | null>;
  /** Borra definitivamente los datos del cliente. El producto exige que esté CANCELADA. */
  deleteInstance(sub: SubWithRelations): Promise<{ deleted: boolean; manual?: boolean; detail?: Record<string, unknown> }>;
  /** Instancias creadas antes de HQ (sin vincular). Solo productos con API. */
  listUnlinked?(product: Product): Promise<RemoteInstance[]>;
  /** Vincula una instancia existente con la suscripción (el producto guarda su id como hqRef). */
  linkInstance?(sub: SubWithRelations): Promise<void>;
}

export type RemoteInstance = {
  id: string;
  name: string;
  createdAt: string;
  status: string;
  plan: string | null;
  paidUntil: string | null;
  maxProperties: number | null;
  usage: { properties: number; activeLeases: number; users: number; lastActivityAt: string | null } | null;
};

function clientFor(product: Product): PlatformClient {
  const baseUrl = product.baseUrl || readEnv(`${product.code}_API_URL`);
  const secret = readEnv(product.secretEnv) || readEnv(`${product.code}_PLATFORM_SECRET`);
  if (!baseUrl || !secret)
    throw new PlatformCallError(0, "not_configured", `Falta la URL o el secreto de plataforma de ${product.name}`);
  return new PlatformClient(baseUrl, secret);
}

const aldia: ProductAdapter = {
  kind: "api",
  async health(product) {
    try {
      const r = await clientFor(product).call<{ ok: boolean; version: string; organizations: number }>("GET", "/api/platform/health");
      return { ok: r.data.ok, detail: `versión ${r.data.version} · ${r.data.organizations} inmobiliarias` };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  },
  async createInstance(sub, { sendInvite }) {
    const body = {
      hqRef: sub.id,
      name: sub.customer.name,
      admin: { email: sub.adminEmail, name: sub.adminName || sub.customer.contactName || "Administración" },
      status: sub.status,
      plan: sub.plan,
      trialEndsAt: sub.trialEndsAt ? `${isoDay(sub.trialEndsAt)}T23:59:59-03:00` : undefined,
      maxProperties: sub.maxProperties,
      sendInvite,
    };
    const r = await clientFor(sub.product).call<{ organization: { id: string } }>(
      "POST",
      "/api/platform/organizations",
      body,
      idempotencyKey(["create", sub.id], body),
    );
    return { remoteOrgId: r.data.organization.id };
  },
  async pushState(sub, state, day) {
    if (!sub.remoteOrgId) return { synced: false, detail: "Sin instancia creada en el producto" };
    const body = {
      status: state.status,
      note: state.note,
      paidUntil: state.paidUntil ? `${isoDay(state.paidUntil)}T23:59:59-03:00` : null,
      plan: state.plan,
      maxProperties: state.maxProperties,
    };
    const r = await clientFor(sub.product).call(
      "PATCH",
      `/api/platform/organizations/${encodeURIComponent(sub.remoteOrgId)}`,
      body,
      idempotencyKey(["state", sub.id, state.status, isoDay(day)], body),
    );
    return { synced: true, replay: r.replay };
  },
  async usage(sub) {
    if (!sub.remoteOrgId) return null;
    const r = await clientFor(sub.product).call(
      "GET",
      `/api/platform/organizations/${encodeURIComponent(sub.remoteOrgId)}/usage`,
    );
    return r.data;
  },
  async exportData(sub) {
    if (!sub.remoteOrgId) return null;
    const r = await clientFor(sub.product).call(
      "GET",
      `/api/platform/organizations/${encodeURIComponent(sub.remoteOrgId)}/export`,
    );
    return r.data;
  },
  async listUnlinked(product) {
    type Org = {
      id: string;
      hqRef: string | null;
      name: string;
      createdAt: string;
      subscriptionStatus: string;
      subscriptionPlan: string | null;
      paidUntil: string | null;
      maxProperties: number | null;
    };
    type Usage = { properties: number; activeLeases: number; users: Record<string, number>; lastActivityAt: string | null };
    const client = clientFor(product);
    const r = await client.call<{ organizations: Org[] }>("GET", "/api/platform/organizations");
    const free = r.data.organizations.filter((o) => !o.hqRef).slice(0, 30);
    return Promise.all(
      free.map(async (o) => {
        const u = await client
          .call<Usage>("GET", `/api/platform/organizations/${encodeURIComponent(o.id)}/usage`)
          .then((x) => x.data)
          .catch(() => null);
        return {
          id: o.id,
          name: o.name,
          createdAt: o.createdAt,
          status: o.subscriptionStatus,
          plan: o.subscriptionPlan,
          paidUntil: o.paidUntil,
          maxProperties: o.maxProperties,
          usage: u
            ? { properties: u.properties, activeLeases: u.activeLeases, users: Object.values(u.users).reduce((a, b) => a + b, 0), lastActivityAt: u.lastActivityAt }
            : null,
        };
      }),
    );
  },
  async linkInstance(sub) {
    if (!sub.remoteOrgId) throw new PlatformCallError(0, "no_instance", "Falta la inmobiliaria a vincular");
    const body = { hqRef: sub.id };
    await clientFor(sub.product).call(
      "POST",
      `/api/platform/organizations/${encodeURIComponent(sub.remoteOrgId)}/link`,
      body,
      idempotencyKey(["link", sub.id, sub.remoteOrgId], body),
    );
  },
  async deleteInstance(sub) {
    if (!sub.remoteOrgId) throw new PlatformCallError(0, "no_instance", "Sin instancia creada en el producto");
    // AlDía compara confirmHqRef con el hqRef guardado al crearla: un id equivocado no borra a otro cliente.
    const body = { confirmHqRef: sub.id };
    const r = await clientFor(sub.product).call<Record<string, unknown>>(
      "DELETE",
      `/api/platform/organizations/${encodeURIComponent(sub.remoteOrgId)}`,
      body,
      idempotencyKey(["delete", sub.id], body),
    );
    return { deleted: true, detail: r.data };
  },
};

/** Payroll todavía no tiene API de plataforma: HQ registra y el cambio se aplica a mano. */
const payroll: ProductAdapter = {
  kind: "manual",
  async health() {
    return { ok: true, detail: "Sin API de plataforma: se gestiona a mano" };
  },
  async createInstance() {
    return { remoteOrgId: null, manual: true };
  },
  async pushState() {
    return { synced: false, manual: true, detail: "Aplicar a mano en la instalación del cliente" };
  },
  async usage() {
    return null;
  },
  async exportData() {
    return null;
  },
  async deleteInstance() {
    return { deleted: false, manual: true };
  },
};

/** Adaptador manual genérico: el producto se gestiona a mano y HQ solo registra los cambios. */
const manual: ProductAdapter = { ...payroll, async health() { return { ok: true, detail: "Sin API de plataforma: se gestiona a mano" }; } };

/** Registro de adaptadores por código. Un producto sin adaptador propio usa el manual. */
const ADAPTERS: Partial<Record<string, ProductAdapter>> = { ALDIA: aldia, PAYROLL: payroll };

export function adapterFor(product: Pick<Product, "code">): ProductAdapter {
  return ADAPTERS[product.code] ?? manual;
}

/** Productos de la librería. Se crean solos si faltan (ensureProducts); los precios los carga el dueño. */
export const PRODUCT_DEFAULTS = [
  {
    code: "ALDIA" as const,
    name: "AlDía",
    mode: "SHARED" as const,
    secretEnv: "ALDIA_PLATFORM_SECRET",
    description: "Gestión de alquileres para inmobiliarias. Una instalación compartida para todos los clientes.",
    repoUrl: "https://github.com/maxidahn/al-dia",
  },
  {
    code: "PAYROLL" as const,
    name: "Payroll",
    mode: "PER_CUSTOMER" as const,
    secretEnv: "PAYROLL_PLATFORM_SECRET",
    description: "Nómina y recursos humanos. Una instalación por cliente.",
    repoUrl: "https://github.com/maxidahn/Payroll-base",
  },
];
