import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getOwner } from "@/lib/auth";
import { btn, Card, Flash, input } from "@/components/ui";
import { requestLinkAction } from "./actions";
import { COMPANY_INITIALS, COMPANY_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: "Ingresar" };

export default async function IngresarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  if (await getOwner()) redirect("/");
  const sp = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <div className="mb-6 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-brand text-lg font-bold text-white">{COMPANY_INITIALS}</div>
        <h1 className="mt-3 text-xl font-bold">{COMPANY_NAME}</h1>
        <p className="text-sm font-medium">Admin central</p>
        <p className="mt-1 text-sm text-muted">Clientes, suscripciones, cobros y aprobaciones.</p>
      </div>
      <Flash error={sp.error} msg={sp.enviado ? "Si el mail tiene acceso, te llegó un link para entrar." : undefined} />
      <Card>
        <form action={requestLinkAction} className="flex flex-col gap-3">
          <label className="text-sm font-medium" htmlFor="email">Mail</label>
          <input id="email" name="email" type="email" required autoComplete="email" className={input} placeholder="nombre@empresa.com" />
          <button className={btn.primary} type="submit">Enviarme el link</button>
        </form>
      </Card>
    </main>
  );
}
