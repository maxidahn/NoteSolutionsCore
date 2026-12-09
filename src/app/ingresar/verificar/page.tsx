import type { Metadata } from "next";
import { btn, Card } from "@/components/ui";
import { verifyAction } from "../actions";

export const metadata: Metadata = { title: "Entrar" };

/** El token se consume recién al tocar el botón (los lectores de mail que abren links no lo gastan). */
export default async function VerificarPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <Card>
        <form action={verifyAction} className="flex flex-col gap-3 text-center">
          <h1 className="text-lg font-bold">Entrar a HQ</h1>
          <input type="hidden" name="token" value={token} />
          <button className={btn.primary} type="submit">Entrar</button>
        </form>
      </Card>
    </main>
  );
}
