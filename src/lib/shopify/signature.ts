// Firma de los webhooks de Shopify: X-Shopify-Hmac-Sha256 = base64(HMAC-SHA256(secreto de la app, cuerpo crudo)).
import { createHmac, timingSafeEqual } from "node:crypto";

export function shopifyHmac(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

/** Compara en tiempo constante. Sin secreto o sin encabezado, nunca da válido. */
export function verifyShopifyHmac(secret: string, rawBody: string, header: string | null): boolean {
  if (!secret || !header) return false;
  const expected = Buffer.from(shopifyHmac(secret, rawBody), "utf8");
  const got = Buffer.from(header.trim(), "utf8");
  return expected.length === got.length && timingSafeEqual(expected, got);
}
