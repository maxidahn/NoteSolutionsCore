// Librería de productos para agentes: solo lectura (nombre y precios de lista vigentes por país).
// Sin datos técnicos (URL de API, variable del secreto). La edición es solo del dueño, en el panel.
import { db } from "@/lib/db";
import { agentRoute } from "@/lib/agents/auth";

export const dynamic = "force-dynamic";

export const GET = agentRoute("products:read", async () => {
  const products = await db.product.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: {
      code: true,
      name: true,
      description: true,
      mode: true,
      prices: { where: { active: true }, select: { country: true, currency: true, monthlyAmount: true }, orderBy: { country: "asc" } },
    },
  });
  return {
    products: products.map((p) => ({
      ...p,
      prices: p.prices.map((pr) => ({ country: pr.country, currency: pr.currency, monthlyAmount: pr.monthlyAmount.toString() })),
    })),
  };
});
