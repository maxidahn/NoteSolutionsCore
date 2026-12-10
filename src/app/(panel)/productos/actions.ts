"use server";

// Librería de productos: datos del producto, repositorio (1 a 1) y precio de lista mensual por país.
// Solo el dueño. Todo cambio queda en la bitácora con el valor anterior y el nuevo.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { listPriceFor } from "@/lib/catalog";
import { COUNTRY_LABEL, cycleAmount, normalizeRepoUrl, sameRepo } from "@/lib/pricing";
import { formatMoney } from "@/lib/format";

function back(path: string, p: { msg?: string; error?: string }): never {
  const q = p.error ? `error=${encodeURIComponent(p.error)}` : `msg=${encodeURIComponent(p.msg ?? "Listo")}`;
  redirect(`${path}${path.includes("?") ? "&" : "?"}${q}`);
}

const productSchema = z.object({
  productId: z.string().min(1),
  name: z.string().trim().min(2, "Poné el nombre del producto").max(60),
  description: z
    .string()
    .trim()
    .max(300)
    .transform((s) => s || null),
  repoUrl: z.string().max(300),
  repoBranch: z
    .string()
    .trim()
    .max(100)
    .regex(/^[A-Za-z0-9._/-]*$/, "Rama inválida")
    .transform((s) => s || "main"),
  active: z.literal("on").optional(),
});

export async function updateProductAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = String(fd.get("productId") ?? "");
  const path = `/productos/${id}`;
  const r = productSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) back(path, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  let repoUrl: string | null;
  try {
    repoUrl = normalizeRepoUrl(r.data.repoUrl);
  } catch (e) {
    back(path, { error: e instanceof Error ? e.message : "Repositorio inválido" });
  }
  const before = await db.product.findUnique({ where: { id } });
  if (!before) back("/productos", { error: "No existe ese producto" });
  if (repoUrl) {
    // 1 a 1: un repositorio no puede ser de dos productos (GitHub no distingue mayúsculas).
    const others = await db.product.findMany({ where: { id: { not: id }, repoUrl: { not: null } }, select: { name: true, repoUrl: true } });
    const taken = others.find((o) => sameRepo(o.repoUrl, repoUrl));
    if (taken) back(path, { error: `Ese repositorio ya es de ${taken.name}. Cada producto tiene su propio repositorio.` });
  }
  const after = { name: r.data.name, description: r.data.description, repoUrl, repoBranch: r.data.repoBranch, active: r.data.active === "on" };
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(after) as (keyof typeof after)[]) if (before[k] !== after[k]) changes[k] = { from: before[k], to: after[k] };
  if (!Object.keys(changes).length) back(path, { msg: "Sin cambios." });
  try {
    await db.product.update({ where: { id }, data: after });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") back(path, { error: "Ese repositorio ya es de otro producto." });
    throw e;
  }
  await audit(owner.actor, "product.update", "Product", id, { meta: { product: before.code, changes } as Prisma.InputJsonValue });
  revalidatePath("/productos");
  revalidatePath(path);
  back(path, { msg: "Producto actualizado." });
}

const priceSchema = z.object({
  productId: z.string().min(1),
  country: z.enum(["AR", "MX"]),
  currency: z.enum(["ARS", "MXN", "USD"]),
  monthlyAmount: z
    .string()
    .trim()
    .transform((s) => Number(s.replace(",", ".")))
    .pipe(z.number({ error: "Poné un importe válido" }).positive("El precio tiene que ser mayor a cero").max(100_000_000)),
  active: z.literal("on").optional(),
});

export async function savePriceAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = String(fd.get("productId") ?? "");
  const path = `/productos/${id}`;
  const r = priceSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) back(path, { error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const product = await db.product.findUnique({ where: { id }, select: { id: true, code: true, name: true } });
  if (!product) back("/productos", { error: "No existe ese producto" });
  const d = r.data;
  const amount = new Prisma.Decimal(d.monthlyAmount).toDecimalPlaces(2);
  const active = d.active === "on";
  const before = await db.productPrice.findUnique({ where: { productId_country: { productId: id, country: d.country } } });
  if (before && before.currency === d.currency && before.monthlyAmount.equals(amount) && before.active === active) back(path, { msg: "Sin cambios." });
  const price = await db.productPrice.upsert({
    where: { productId_country: { productId: id, country: d.country } },
    create: { productId: id, country: d.country, currency: d.currency, monthlyAmount: amount, active },
    update: { currency: d.currency, monthlyAmount: amount, active },
  });
  await audit(owner.actor, before ? "product.price.update" : "product.price.create", "ProductPrice", price.id, {
    meta: {
      product: product.code,
      productId: id,
      country: d.country,
      from: before ? { amount: before.monthlyAmount.toFixed(2), currency: before.currency, active: before.active } : null,
      to: { amount: amount.toFixed(2), currency: d.currency, active },
    },
  });
  revalidatePath(path);
  revalidatePath("/productos");
  back(path, {
    msg: `${product.name} en ${COUNTRY_LABEL[d.country]}: ${formatMoney(amount, d.currency)} por mes${active ? "" : " (desactivado)"}. Las suscripciones existentes no cambian.`,
  });
}

/** Lleva una suscripción al precio de lista actual. Las facturas ya emitidas no cambian. */
export async function applyListPriceAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("subscriptionId"));
  const sub = await db.subscription.findUnique({
    where: { id },
    include: { customer: { select: { id: true, country: true } }, product: { select: { id: true, name: true } } },
  });
  if (!sub) back("/clientes", { error: "No existe esa suscripción" });
  const path = `/clientes/${sub.customerId}`;
  if (sub.status === "CANCELADA") back(path, { error: "La suscripción está dada de baja." });
  const list = await listPriceFor(sub.productId, sub.customer.country);
  if (!list) back(path, { error: `${sub.product.name} no tiene precio de lista vigente para ${COUNTRY_LABEL[sub.customer.country]}.` });
  const price = cycleAmount(list.monthlyAmount, sub.cycle);
  if (price.equals(sub.price) && list.currency === sub.currency) back(path, { msg: "Ya tiene el precio de lista." });
  await db.subscription.update({ where: { id }, data: { price, currency: list.currency } });
  await audit(owner.actor, "subscription.price.apply", "Subscription", id, {
    customerId: sub.customerId,
    meta: { product: sub.product.name, from: { price: sub.price.toFixed(2), currency: sub.currency }, to: { price: price.toFixed(2), currency: list.currency } },
  });
  revalidatePath(path);
  back(path, {
    msg: `${sub.product.name}: precio actualizado de ${formatMoney(sub.price, sub.currency)} a ${formatMoney(price, list.currency)}. Se aplica desde la próxima factura.`,
  });
}
