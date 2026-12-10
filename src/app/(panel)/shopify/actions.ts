"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { processEvent } from "@/lib/shopify/process";

const PATH = "/shopify";

function back(p: { msg?: string; error?: string }): never {
  redirect(`${PATH}?${p.error ? `error=${encodeURIComponent(p.error)}` : `msg=${encodeURIComponent(p.msg ?? "Listo")}`}`);
}

const skuSchema = z.object({
  sku: z.string().trim().min(1, "Poné el SKU").max(80).regex(/^[A-Za-z0-9._\-]+$/, "El SKU solo puede tener letras, números, punto, guion y guion bajo"),
  productCode: z.enum(["ALDIA", "PAYROLL"]),
  plan: z.string().trim().min(1, "Poné el plan").max(40),
  months: z.coerce.number().int().min(1, "Meses entre 1 y 36").max(36, "Meses entre 1 y 36"),
  maxProperties: z
    .string()
    .trim()
    .transform((s) => (s ? Number(s) : null))
    .pipe(z.number().int().min(1).max(100_000).nullable()),
});

/** Crea o actualiza (por SKU) qué licencia da un producto de Shopify. */
export async function saveSkuAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const r = skuSchema.safeParse(Object.fromEntries(fd));
  if (!r.success) back({ error: r.error.issues[0]?.message ?? "Datos inválidos" });
  const d = r.data;
  const row = await db.shopifySku.upsert({
    where: { sku: d.sku },
    create: { ...d, active: true },
    update: { productCode: d.productCode, plan: d.plan, months: d.months, maxProperties: d.maxProperties, active: true },
  });
  await audit(owner.actor, "shopify.sku.save", "ShopifySku", row.id, { meta: { ...d } });
  revalidatePath(PATH);
  back({ msg: `SKU ${d.sku} guardado` });
}

export async function toggleSkuAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("skuId"));
  const row = await db.shopifySku.findUnique({ where: { id } });
  if (!row) back({ error: "No existe ese SKU" });
  await db.shopifySku.update({ where: { id }, data: { active: !row.active } });
  await audit(owner.actor, row.active ? "shopify.sku.disable" : "shopify.sku.enable", "ShopifySku", id, { meta: { sku: row.sku } });
  revalidatePath(PATH);
  back({ msg: `SKU ${row.sku} ${row.active ? "desactivado" : "activado"}` });
}

/** Vuelve a procesar un aviso (por ejemplo, después de mapear un SKU). Un pedido ya aplicado no suma dos veces. */
export async function reprocessEventAction(fd: FormData): Promise<void> {
  const owner = await requireOwner();
  const id = z.string().min(1).parse(fd.get("eventId"));
  const ev = await db.shopifyEvent.findUnique({ where: { id }, select: { status: true, summary: true, orderName: true } });
  if (!ev) back({ error: "No existe ese aviso" });
  if (!ev.summary) back({ error: "Ese aviso no se puede reprocesar: llegó con una forma inesperada" });
  if (ev.status === "PROCESADO" || ev.status === "IGNORADO") back({ error: "Ese aviso ya está resuelto" });
  await audit(owner.actor, "shopify.event.reprocess", "ShopifyEvent", id, { meta: { orderName: ev.orderName } });
  const out = await processEvent(id);
  revalidatePath(PATH);
  if (out.status === "ERROR") back({ error: `Sigue con error: ${out.error}` });
  back({ msg: out.result ?? "Procesado" });
}
