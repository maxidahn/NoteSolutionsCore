import { db } from "./db";
import { PRODUCT_DEFAULTS } from "./products";

/** Asegura que existan los productos del catálogo (idempotente). */
export async function ensureProducts(): Promise<void> {
  for (const p of PRODUCT_DEFAULTS) {
    await db.product.upsert({ where: { code: p.code }, update: {}, create: p });
  }
}
