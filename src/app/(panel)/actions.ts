"use server";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ensureProducts, listPriceFor } from "@/lib/catalog";
import { cycleAmount } from "@/lib/pricing";
import { addDays, todayFor } from "@/lib/dates";
import { generateInvoices, recordPayment } from "@/lib/billing";
import { provision, recompute } from "@/lib/subscriptions";
import { decideApproval, proposeApproval } from "@/lib/approvals";
import { newAgentToken } from "@/lib/agents/auth";
import { adapterFor } from "@/lib/products";
import { kickInstallation, resendWelcome, retryInstallation, startInstallation } from "@/lib/installations";

function back(path: string, p: { msg?: string; error?: string }): never {
  const q = p.error ? `error=${encodeURIComponent(p.error)}` : `msg=${encodeURIComponent(p.msg ?? "Listo")}`;
  redirect(`${path}${path.includes("?") ? "&" : "?"}${q}`);
}

const opt = z
  .string()
  .trim()
  .max(300)
  .transform((s) => s || null)
  .nullable()
  .optional();

const customerSchema = z.object({
  name: z.string().trim().min(2, "Poné el nombre del cliente").max(120),
  country: z.enum(["AR", "MX"]),
  contactName: opt,
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .transform((s) => s || null)
    .pipe(z.email("Mail de contacto inválido").nullable()),
  contactPhone: opt,
  legalName: opt,
  taxId: opt,
  address: opt,
  notes: opt,
});

export async function createCustomerAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = customerSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) back("/clientes", { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const c = await db.customer.create({ data: { ...r.data, currency: r.data.country === "AR" ? "ARS" : "MXN" } });
  await audit(owner.actor, "customer.create", "Customer", c.id, { customerId: c.id });
  revalidatePath("/clientes");
  back(`/clientes/${c.id}`, { msg: "Cliente creado" });
}

const subSchema = z.object({
  customerId: z.string().min(1),
  product: z.enum(["ALDIA", "PAYROLL"]),
  plan: z.string().trim().min(1).max(40),
  /** Vacío = precio de lista del país del cliente (Productos). Con valor = precio especial para este cliente. */
  price: z
    .string()
    .trim()
    .transform((s) => (s ? Number(s.replace(",", ".")) : null))
    .pipe(z.number().positive("El precio tiene que ser mayor a cero").max(100_000_000).nullable()),
  cycle: z.enum(["MENSUAL", "ANUAL"]),
  trialDays: z.coerce.number().int().min(0).max(90),
  trialEndBehavior: z.enum(["GRACIA", "SUSPENDIDA"]),
  graceDays: z.coerce.number().int().min(1).max(30),
  adminEmail: z.string().trim().toLowerCase().pipe(z.email("Mail del administrador inválido")),
  adminName: opt,
  maxProperties: z
    .string()
    .trim()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number().int().min(1).max(100_000).nullable()),
  sendInvite: z.literal("on").optional(),
});

export async function createSubscriptionAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = subSchema.safeParse(Object.fromEntries(fd));
  const path = `/clientes/${String(fd.get("customerId") ?? "")}`;
  if (!r.success) back(path, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const d = r.data;
  const customer = await db.customer.findUnique({ where: { id: d.customerId } });
  if (!customer) back("/clientes", { error: "No existe ese cliente" });
  await ensureProducts();
  const product = await db.product.findUniqueOrThrow({ where: { code: d.product } });
  if (!product.active) back(path, { error: `${product.name} está desactivado en la librería de productos.` });
  // Un cliente puede tener varios productos, pero una sola suscripción no cancelada de cada uno.
  const dup = await db.subscription.findFirst({ where: { customerId: customer.id, productId: product.id, status: { not: "CANCELADA" } } });
  if (dup) back(path, { error: `${customer.name} ya tiene ${product.name}. Para cambiar el precio usá "Aplicar precio de lista".` });
  // Precio: foto del precio de lista del país del cliente, salvo que el dueño ponga un precio especial.
  const list = await listPriceFor(product.id, customer.country);
  if (d.price === null && !list)
    back(path, { error: `${product.name} no tiene precio de lista para ${customer.country === "AR" ? "Argentina" : "México"}. Cargalo en Productos o poné un precio especial.` });
  const price = d.price !== null ? new Prisma.Decimal(d.price) : cycleAmount(list!.monthlyAmount, d.cycle);
  const currency = list?.currency ?? customer.currency;
  const priceSource = d.price !== null ? "especial" : "lista";
  const today = todayFor(customer.country);
  const sub = await db.subscription.create({
    data: {
      customerId: customer.id,
      productId: product.id,
      plan: d.plan,
      price,
      currency,
      cycle: d.cycle,
      status: d.trialDays > 0 ? "PRUEBA" : "ACTIVA",
      trialEndsAt: d.trialDays > 0 ? addDays(today, d.trialDays) : null,
      trialEndBehavior: d.trialEndBehavior,
      graceDays: d.graceDays,
      adminEmail: d.adminEmail,
      adminName: d.adminName,
      maxProperties: d.maxProperties,
    },
  });
  await audit(owner.actor, "subscription.create", "Subscription", sub.id, {
    customerId: customer.id,
    meta: { product: d.product, plan: d.plan, price: price.toString(), currency, priceSource },
  });
  try {
    const p = await provision(sub.id, owner.actor, { sendInvite: d.sendInvite === "on" });
    if (d.trialDays === 0) await generateInvoices(owner.actor);
    revalidatePath(path);
    back(path, {
      msg: p.pending
        ? `Suscripción creada. La instalación de ${product.name} se está creando: tarda unos minutos y el avance se ve acá.`
        : p.manual
          ? `Suscripción creada. ${product.name} se da de alta a mano en la instalación del cliente.`
          : `Suscripción creada y alta hecha en ${product.name}.`,
    });
  } catch (e) {
    unstable_rethrow(e);
    back(path, { error: `Suscripción creada, pero falló el alta en ${product.name}: ${e instanceof Error ? e.message : e}. Reintentá con "Sincronizar".` });
  }
}

export async function syncSubscriptionAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("subscriptionId"));
  const sub = await db.subscription.findUnique({ where: { id }, select: { customerId: true, remoteOrgId: true, product: { select: { code: true } } } });
  if (!sub) back("/clientes", { error: "No existe esa suscripción" });
  const path = `/clientes/${sub.customerId}`;
  try {
    if (!sub.remoteOrgId && sub.product.code === "ALDIA") await provision(id, owner.actor, { sendInvite: true });
    const r = await recompute(id, owner.actor, { force: true });
    revalidatePath(path);
    if (r.syncError) back(path, { error: `No se pudo sincronizar: ${r.syncError}` });
    back(path, { msg: r.from !== r.to ? `Estado: ${r.from} → ${r.to}. Sincronizado.` : "Sincronizado." });
  } catch (e) {
    unstable_rethrow(e);
    back(path, { error: e instanceof Error ? e.message : String(e) });
  }
}

/** Instalación propia: la crea para una suscripción que todavía no la tiene (alta anterior, hecha a mano). */
export async function startInstallationAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("subscriptionId"));
  const sub = await db.subscription.findUnique({ where: { id }, include: { product: true } });
  if (!sub) back("/clientes", { error: "No existe esa suscripción" });
  const path = `/clientes/${sub.customerId}`;
  if (!adapterFor(sub.product).installs) back(path, { error: `${sub.product.name} no usa instalaciones propias.` });
  if (sub.status === "CANCELADA") back(path, { error: "La suscripción está dada de baja." });
  if (sub.remoteUrl || sub.remoteOrgId) back(path, { error: "Esta suscripción ya tiene su instalación." });
  const installation = await startInstallation(sub.id, owner.actor, { sendInvite: fd.get("sendInvite") === "on" });
  kickInstallation(installation.id, owner.actor);
  revalidatePath(path);
  back(path, { msg: `La instalación de ${sub.product.name} se está creando: tarda unos minutos.` });
}

export async function retryInstallationAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("installationId"));
  const i = await db.installation.findUnique({ where: { id }, select: { subscription: { select: { customerId: true } } } });
  if (!i) back("/clientes", { error: "No existe esa instalación" });
  const path = `/clientes/${i.subscription.customerId}`;
  const ok = await retryInstallation(id, owner.actor);
  if (ok) kickInstallation(id, owner.actor);
  revalidatePath(path);
  back(path, ok ? { msg: "Reintentando desde el paso en el que quedó." } : { error: "Esa instalación no está en error." });
}

export async function resendWelcomeAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("installationId"));
  const i = await db.installation.findUnique({ where: { id }, select: { subscription: { select: { customerId: true, adminEmail: true } } } });
  if (!i) back("/clientes", { error: "No existe esa instalación" });
  const path = `/clientes/${i.subscription.customerId}`;
  let r: { sent: boolean; error: string | null };
  try {
    r = await resendWelcome(id, owner.actor);
  } catch (e) {
    r = { sent: false, error: e instanceof Error ? e.message : String(e) };
  }
  revalidatePath(path);
  back(path, r.sent ? { msg: `Correo de bienvenida enviado a ${i.subscription.adminEmail}.` } : { error: r.error ?? "No se pudo enviar el correo." });
}

const paymentSchema = z.object({
  invoiceId: z.string().min(1),
  amount: z.coerce.number().positive("El importe tiene que ser mayor a cero"),
  method: z.enum(["transferencia", "mercado_pago", "stripe", "efectivo", "otro"]),
  providerRef: opt,
});

export async function recordPaymentAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = paymentSchema.safeParse(Object.fromEntries(fd));
  const inv = await db.invoice.findUnique({ where: { id: String(fd.get("invoiceId") ?? "") }, select: { customerId: true } });
  if (!inv) back("/clientes", { error: "No existe esa factura" });
  const path = `/clientes/${inv.customerId}`;
  if (!r.success) back(path, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  try {
    const p = await recordPayment(owner.actor, r.data);
    const s = await recompute(p.subscriptionId, owner.actor);
    revalidatePath(path);
    back(path, {
      msg: p.fullyPaid
        ? s.from !== s.to
          ? `Pago registrado. La suscripción pasó de ${s.from} a ${s.to}${s.synced ? " y se avisó al producto" : ""}.`
          : "Pago registrado. Factura pagada."
        : "Pago parcial registrado.",
    });
  } catch (e) {
    unstable_rethrow(e);
    back(path, { error: e instanceof Error ? e.message : String(e) });
  }
}

export async function requestCancelAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("subscriptionId"));
  const sub = await db.subscription.findUnique({ where: { id }, select: { customerId: true } });
  if (!sub) back("/clientes", { error: "No existe esa suscripción" });
  const created = await proposeApproval(owner.actor, {
    action: "subscription.cancel",
    payload: { subscriptionId: id },
    reason: "Baja pedida por el dueño",
    customerId: sub.customerId,
    subscriptionId: id,
    dedupeKey: `cancel:${id}`,
  });
  back(`/clientes/${sub.customerId}`, created ? { msg: "Baja pedida: confirmala en Aprobaciones." } : { error: "Ya hay una baja pendiente de aprobación." });
}

export async function requestDataDeletionAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("subscriptionId"));
  const sub = await db.subscription.findUnique({
    where: { id },
    select: { customerId: true, status: true, dataDeletedAt: true, product: { select: { name: true } } },
  });
  if (!sub) back("/clientes", { error: "No existe esa suscripción" });
  if (sub.status !== "CANCELADA") back(`/clientes/${sub.customerId}`, { error: "Primero hay que dar de baja la suscripción." });
  if (sub.dataDeletedAt) back(`/clientes/${sub.customerId}`, { error: "Los datos ya se borraron." });
  const created = await proposeApproval(owner.actor, {
    action: "borrar_datos",
    payload: { subscriptionId: id },
    reason: `Borrado definitivo de los datos en ${sub.product.name}, pedido por el dueño`,
    customerId: sub.customerId,
    subscriptionId: id,
    dedupeKey: `borrar:${id}`,
  });
  back(
    `/clientes/${sub.customerId}`,
    created ? { msg: "Borrado pedido: confirmalo en Aprobaciones. Descargá antes la exportación." } : { error: "Ya hay un borrado pendiente de aprobación." },
  );
}

const ticketSchema = z.object({
  customerId: z.string().min(1),
  subject: z.string().trim().min(3, "Poné un asunto").max(200),
  channel: z.enum(["CHAT", "MAIL", "WHATSAPP", "TELEFONO", "PORTAL"]),
  body: z.string().trim().min(1, "Escribí el mensaje").max(10_000),
});

export async function createTicketAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = ticketSchema.safeParse(Object.fromEntries(fd));
  const path = `/clientes/${String(fd.get("customerId") ?? "")}`;
  if (!r.success) back(path, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const t = await db.ticket.create({
    data: {
      customerId: r.data.customerId,
      channel: r.data.channel,
      subject: r.data.subject,
      createdByType: "DUENO",
      createdBy: owner.email,
      messages: { create: { authorType: "DUENO", authorName: "Dueño", body: r.data.body } },
    },
  });
  await audit(owner.actor, "ticket.create", "Ticket", t.id, { customerId: r.data.customerId });
  back(path, { msg: "Ticket creado" });
}

export async function decideApprovalAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("approvalId"));
  const decision = z.enum(["APROBADA", "RECHAZADA"]).parse(fd.get("decision"));
  const note = String(fd.get("note") ?? "").slice(0, 300);
  try {
    const r = await decideApproval(id, owner.actor, decision, note);
    revalidatePath("/aprobaciones");
    if (decision === "RECHAZADA") back("/aprobaciones", { msg: "Pedido rechazado." });
    if (r.error) back("/aprobaciones", { error: `Aprobado, pero falló la ejecución: ${r.error}` });
    back("/aprobaciones", { msg: "Aprobado y ejecutado." });
  } catch (e) {
    unstable_rethrow(e);
    back("/aprobaciones", { error: e instanceof Error ? e.message : String(e) });
  }
}

export async function createAgentTokenAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const name = z.string().trim().min(2).max(60).safeParse(fd.get("name"));
  const role = z.enum(["GERENTE", "CONTACT_CENTER", "PAGOS"]).safeParse(fd.get("role"));
  if (!name.success || !role.success) back("/agentes", { error: "Completá nombre y rol" });
  const { token, hash } = newAgentToken();
  const t = await db.agentToken.create({ data: { name: name.data, role: role.data, tokenHash: hash } });
  await audit(owner.actor, "agent.token.create", "AgentToken", t.id, { meta: { role: role.data } });
  // El token se muestra una sola vez: viaja en una cookie efímera, nunca en la URL.
  (await cookies()).set("hq_new_token", token, { httpOnly: true, sameSite: "strict", path: "/agentes", maxAge: 60, secure: process.env.NODE_ENV === "production" });
  revalidatePath("/agentes");
  back("/agentes", { msg: `Token creado para ${name.data}. Copialo ahora: no se vuelve a mostrar.` });
}

export async function revokeAgentTokenAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("tokenId"));
  await db.agentToken.update({ where: { id }, data: { active: false } });
  await audit(owner.actor, "agent.token.revoke", "AgentToken", id);
  revalidatePath("/agentes");
  back("/agentes", { msg: "Token desactivado." });
}
