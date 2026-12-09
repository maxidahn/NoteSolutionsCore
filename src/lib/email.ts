// Envío de mails: Resend si hay RESEND_API_KEY; si no, se escribe en la consola (desarrollo).
import { env } from "./env";

export async function sendEmail(p: { to: string; subject: string; html: string; text: string; devHint?: string }): Promise<"sent" | "logged" | "failed"> {
  if (!env.resendApiKey) {
    console.log(`[email:logged] to=${p.to} subject="${p.subject}"${p.devHint ? ` ${p.devHint}` : ""}`);
    return "logged";
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.resendApiKey}` },
      body: JSON.stringify({ from: env.emailFrom, to: [p.to], subject: p.subject, html: p.html, text: p.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.error("[email] Resend respondió", res.status);
    return res.ok ? "sent" : "failed";
  } catch (e) {
    console.error("[email] falló", e);
    return "failed";
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
