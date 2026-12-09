// Descarga la copia completa de los datos del cliente en el producto (para entregársela al dar de baja).
// Solo el dueño, y queda en la bitácora.
import { requireOwner } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { isoDay } from "@/lib/dates";
import { adapterFor } from "@/lib/products";

export const dynamic = "force-dynamic";

function fail(status: number, message: string) {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const owner = await requireOwner();
  const { id } = await params;
  const subId = new URL(req.url).searchParams.get("sub") ?? "";
  const sub = await db.subscription.findFirst({
    where: { id: subId, customerId: id },
    include: { product: true, customer: true },
  });
  if (!sub) return fail(404, "No existe esa suscripción");
  if (sub.dataDeletedAt) return fail(410, "Los datos de este cliente ya se borraron");

  let data: Record<string, unknown> | null;
  try {
    data = await adapterFor(sub.product).exportData(sub);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await audit(owner.actor, "subscription.export.error", "Subscription", sub.id, { customerId: sub.customerId, meta: { error: error.slice(0, 300) } });
    return fail(502, `No se pudo exportar: ${error}`);
  }
  if (!data) return fail(409, `${sub.product.name} no permite exportar desde HQ`);

  const body = JSON.stringify(data, null, 2);
  await audit(owner.actor, "subscription.export", "Subscription", sub.id, {
    customerId: sub.customerId,
    meta: { product: sub.product.code, remoteOrgId: sub.remoteOrgId, bytes: Buffer.byteLength(body) },
  });
  const slug = sub.customer.name.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "cliente";
  return new Response(body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${slug}-${sub.product.code.toLowerCase()}-${isoDay(new Date())}.json"`,
      "cache-control": "no-store",
    },
  });
}
