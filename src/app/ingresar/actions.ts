"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { consumeMagicToken, createMagicToken, createSession, destroySession, isOwnerEmail, MAGIC_MINUTES, recentMagicCount } from "@/lib/auth";
import { env } from "@/lib/env";
import { escapeHtml, sendEmail } from "@/lib/email";
import { COMPANY_NAME } from "@/lib/brand";

/** Respuesta siempre igual: no revela si el mail tiene acceso. */
export async function requestLinkAction(formData: FormData): Promise<void> {
  const parsed = z.string().trim().toLowerCase().pipe(z.email().max(254)).safeParse(formData.get("email"));
  if (!parsed.success) redirect("/ingresar?error=Ingresá un mail válido.");
  const email = parsed.data;
  const started = Date.now();
  if (isOwnerEmail(email) && (await recentMagicCount(email)) < 5) {
    const token = await createMagicToken(email);
    const url = `${env.appUrl}/ingresar/verificar?token=${encodeURIComponent(token)}`;
    await sendEmail({
      to: email,
      subject: `Tu link para entrar a ${COMPANY_NAME} HQ`,
      text: `Entrá a HQ con este link (vale ${MAGIC_MINUTES} minutos y un solo uso): ${url}`,
      html: `<p>Entrá a HQ con este link (vale ${MAGIC_MINUTES} minutos y un solo uso):</p><p><a href="${escapeHtml(url)}">Entrar a HQ</a></p>`,
      devHint: `link: ${url}`,
    });
  }
  const wait = 600 - (Date.now() - started);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  redirect("/ingresar?enviado=1");
}

export async function verifyAction(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const email = token.length > 20 && token.length < 100 ? await consumeMagicToken(token) : null;
  if (!email) redirect("/ingresar?error=El link no es válido o ya venció. Pedí uno nuevo.");
  await createSession(email);
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/ingresar");
}
