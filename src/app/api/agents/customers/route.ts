import { db } from "@/lib/db";
import { agentRoute } from "@/lib/agents/auth";

export const dynamic = "force-dynamic";

export const GET = agentRoute("customers:read", async ({ req }) => {
  const q = req.nextUrl.searchParams.get("q")?.trim().slice(0, 80);
  const customers = await db.customer.findMany({
    where: q
      ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { contactEmail: { contains: q, mode: "insensitive" } }, { taxId: { contains: q } }] }
      : undefined,
    select: {
      id: true,
      name: true,
      country: true,
      contactName: true,
      contactEmail: true,
      subscriptions: { select: { id: true, status: true, plan: true, product: { select: { code: true } } } },
    },
    orderBy: { name: "asc" },
    take: 50,
  });
  return { customers };
});
