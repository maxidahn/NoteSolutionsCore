"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ensureProducts } from "@/lib/catalog";
import { parseDay } from "@/lib/dates";
import { adapterFor } from "@/lib/products";
import { recompute } from "@/lib/subscriptions";

const PATH = "/clientes/vincular";

function back(path: string, p: { msg?: string; error?: string }): never {
  redirect(`${path}?${p.error ? `error=${encodeURIComponent(p.error)}` : `msg=${encodeURIComponent(p.msg ?? "Listo")}`}`);
}

const opt = z
  .string()
  .trim()
  .max(200)
  .transform((s) => s || null)
  .nullable()
  .optional();

const schema = z.object({
  remoteOrgId: z.string().trim().min(1).max(64),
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
  adminEmail: z.string().trim().toLowerCase().pipe(z.email("Mail del administrador inválido")),
  plan: z.string().trim().min(1, "Poné el plan").max(40),
  price: z.coerce.number().min(0, "El precio no puede ser negativo").max(100_000_000),
  cycle: z.enum(["MENSUAL", "ANUAL"]),
  billingSource: z.enum(["HQ", "SHOPIFY"]),
  status: z.enum(["ACTIVA", "PRUEBA"]),
  until: z.string().transform((s, ctx) => {
    const d = parseDay(s);
    if (!d) ctx.addIssue({ code: "custom", message: "Poné la fecha de pagado hasta o de fin de la prueba" });
    return d as Date;
  }),
  maxProperties: z
    .string()
    .trim()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number().int().min(1).max(100_000).nullable()),
});

/**
 * Vincula una inmobiliaria de AlDía creada antes de HQ: crea el cliente y la suscripción en HQ, le pide a AlDía
 * que guarde el id de la suscripción como hqRef y después le empuja el estado. Si AlDía no acepta, no queda nada a medias.
 */
export async function linkExistingAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = schema.safeParse(Object.fromEntries(fd));
  if (!r.success) back(PATH, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const d = r.data;
  await ensureProducts();
  const product = await db.product.findUniqueOrThrow({ where: { code: "ALDIA" } });
  const adapter = adapterFor(product);
  if (!adapter.listUnlinked || !adapter.linkInstance) back(PATH, { error: "Este producto no permite vincular" });

  try {
    const free = await adapter.listUnlinked(product);
    if (!free.some((o) => o.id === d.remoteOrgId)) back(PATH, { error: "Esa inmobiliaria ya está vinculada o no existe en AlDía" });
  } catch (e) {
    unstable_rethrow(e);
    back(PATH, { error: `No se pudo consultar AlDía: ${e instanceof Error ? e.message : String(e)}` });
  }
  if (await db.subscription.findFirst({ where: { productId: product.id, remoteOrgId: d.remoteOrgId } }))
    back(PATH, { error: "Esa inmobiliaria ya tiene una suscripción en HQ" });

  const { customer, sub } = await db.$transaction(async (tx) => {
    const customer = await tx.customer.create({
      data: {
        name: d.name,
        country: d.country,
        currency: d.country === "AR" ? "ARS" : "MXN",
        contactName: d.contactName,
        contactEmail: d.contactEmail,
        notes: "Vinculado desde una inmobiliaria de AlDía creada antes de HQ",
      },
    });
    const sub = await tx.subscription.create({
      data: {
        customerId: customer.id,
        productId: product.id,
        plan: d.plan,
        price: new Prisma.Decimal(d.price),
        currency: customer.currency,
        cycle: d.cycle,
        billingSource: d.billingSource,
        status: d.status,
        trialEndsAt: d.status === "PRUEBA" ? d.until : null,
        currentPeriodEnd: d.status === "ACTIVA" ? d.until : null,
        adminEmail: d.adminEmail,
        maxProperties: d.maxProperties,
        remoteOrgId: d.remoteOrgId,
      },
      include: { product: true, customer: true },
    });
    return { customer, sub };
  });

  try {
    await adapter.linkInstance(sub);
  } catch (e) {
    unstable_rethrow(e);
    await db.$transaction([db.subscription.delete({ where: { id: sub.id } }), db.customer.delete({ where: { id: customer.id } })]);
    back(PATH, { error: `AlDía no aceptó la vinculación: ${e instanceof Error ? e.message : String(e)}. No se creó nada en HQ.` });
  }
  await audit(owner.actor, "subscription.link", "Subscription", sub.id, {
    customerId: customer.id,
    meta: { product: "ALDIA", remoteOrgId: d.remoteOrgId, status: d.status, billingSource: d.billingSource },
  });
  const s = await recompute(sub.id, owner.actor, { force: true });
  revalidatePath("/clientes");
  back(`/clientes/${customer.id}`, {
    ...(s.syncError
      ? { error: `Vinculada, pero no se pudo sincronizar el estado: ${s.syncError}. Reintentá con "Sincronizar".` }
      : { msg: `Inmobiliaria vinculada. Estado ${s.to}, sincronizado con AlDía.` }),
  });
}
