import type { Country, ProductPrice } from "@prisma/client";
import { db } from "./db";
import { PRODUCT_DEFAULTS } from "./products";

/** Asegura que existan los productos del catálogo (idempotente). */
export async function ensureProducts(): Promise<void> {
  for (const p of PRODUCT_DEFAULTS) {
    await db.product.upsert({ where: { code: p.code }, update: {}, create: p });
  }
}

/** Precio de lista vigente de un producto en un país (null si no hay o está desactivado). */
export async function listPriceFor(productId: string, country: Country): Promise<ProductPrice | null> {
  return db.productPrice.findFirst({ where: { productId, country, active: true } });
}
