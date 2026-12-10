import Link from "next/link";
import { GitBranch } from "lucide-react";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { ensureProducts } from "@/lib/catalog";
import { formatMoney } from "@/lib/format";
import { COUNTRIES, COUNTRY_LABEL } from "@/lib/pricing";
import { Badge, Empty, Flash, flashFrom, PageHeader } from "@/components/ui";

export const metadata = { title: "Productos" };

export default async function ProductosPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const flash = await flashFrom(searchParams);
  await ensureProducts();
  const products = await db.product.findMany({
    orderBy: { name: "asc" },
    include: {
      prices: true,
      _count: { select: { subscriptions: { where: { status: { not: "CANCELADA" } } } } },
    },
  });

  return (
    <>
      <PageHeader title="Productos" subtitle="Librería de productos: precio de lista mensual por país y repositorio de cada uno." />
      <Flash {...flash} />
      {products.length === 0 ? (
        <Empty>No hay productos.</Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {products.map((p) => (
            <li key={p.id}>
              <Link
                href={`/productos/${p.id}`}
                data-testid={`producto-${p.code}`}
                className="flex h-full flex-col gap-3 rounded-2xl border border-line bg-white p-4 shadow-sm hover:border-brand/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-semibold">{p.name}</span>
                  <span className="flex gap-1.5">
                    <Badge tone="muted">{p.mode === "SHARED" ? "Instalación compartida" : "Una instalación por cliente"}</Badge>
                    {!p.active && <Badge tone="bad">Desactivado</Badge>}
                  </span>
                </div>
                {p.description && <p className="text-sm text-muted">{p.description}</p>}
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {COUNTRIES.map((country) => {
                    const pr = p.prices.find((x) => x.country === country);
                    return (
                      <div key={country} className="rounded-xl bg-canvas px-3 py-2">
                        <dt className="text-xs text-muted">{COUNTRY_LABEL[country]}</dt>
                        <dd className={pr?.active ? "font-semibold" : "text-muted"}>
                          {pr ? `${formatMoney(pr.monthlyAmount, pr.currency)} / mes${pr.active ? "" : " (desactivado)"}` : "Sin precio"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span className="flex min-w-0 items-center gap-1">
                    <GitBranch className="size-3.5 shrink-0" />
                    <span className="truncate">{p.repoUrl ? p.repoUrl.replace("https://github.com/", "") : "Sin repositorio"}</span>
                  </span>
                  <span>
                    {p._count.subscriptions} {p._count.subscriptions === 1 ? "cliente activo" : "clientes activos"}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
