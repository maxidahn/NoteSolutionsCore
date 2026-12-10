// Avisos (webhooks) de la app de Shopify. Ver src/lib/shopify y "Shopify" en el README.
// 1) Firma HMAC del cuerpo crudo con SHOPIFY_WEBHOOK_SECRET (sin secreto: 404). 2) Tienda esperada.
// 3) Deduplica por X-Shopify-Webhook-Id. 4) Responde 200 enseguida y procesa después de responder.
import { NextResponse, after, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { verifyShopifyHmac } from "@/lib/shopify/signature";
import { isHandledTopic, summarize } from "@/lib/shopify/order";
import { processEvent } from "@/lib/shopify/process";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY = 1_000_000;

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!env.shopifyWebhookSecret) return reply(404, { error: "not_found" });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply(413, { error: "too_large" });
  if (!verifyShopifyHmac(env.shopifyWebhookSecret, raw, request.headers.get("x-shopify-hmac-sha256")))
    return reply(401, { error: "unauthorized" });

  const shop = (request.headers.get("x-shopify-shop-domain") ?? "").trim().toLowerCase();
  if (env.shopifyShopDomain && shop !== env.shopifyShopDomain) return reply(403, { error: "wrong_shop" });
  const webhookId = (request.headers.get("x-shopify-webhook-id") ?? "").trim();
  const topic = (request.headers.get("x-shopify-topic") ?? "").trim();
  if (!webhookId || !topic) return reply(400, { error: "missing_headers" });

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return reply(400, { error: "bad_json" });
  }

  // Solo se guarda lo necesario para procesar; si el aviso no tiene la forma esperada, queda como error visible.
  let summary: Prisma.InputJsonValue | undefined;
  let error: string | null = null;
  if (isHandledTopic(topic)) {
    try {
      summary = summarize(topic, payload) as unknown as Prisma.InputJsonValue;
    } catch (e) {
      error = `Aviso con forma inesperada: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`;
    }
  }
  const s = summary as { orderId?: string; orderName?: string } | undefined;

  let eventId: string;
  try {
    const ev = await db.shopifyEvent.create({
      data: {
        webhookId: webhookId.slice(0, 120),
        topic: topic.slice(0, 60),
        shopDomain: shop.slice(0, 120),
        orderId: s?.orderId ?? null,
        orderName: s?.orderName ?? null,
        summary,
        status: !isHandledTopic(topic) ? "IGNORADO" : error ? "ERROR" : "RECIBIDO",
        result: !isHandledTopic(topic) ? "Tema no atendido" : null,
        error,
        processedAt: !isHandledTopic(topic) || error ? new Date() : null,
      },
    });
    eventId = ev.id;
  } catch (e) {
    // Shopify reintenta con el mismo id: ya lo tenemos.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return reply(200, { ok: true, duplicate: true });
    throw e;
  }

  if (isHandledTopic(topic) && !error) after(() => processEvent(eventId).then(() => undefined));
  return reply(200, { ok: true });
}
