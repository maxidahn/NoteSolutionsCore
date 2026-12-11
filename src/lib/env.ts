// Variables de entorno (solo servidor). Ningún secreto se guarda en la base ni se le devuelve a un agente.
import { COMPANY_NAME } from "./brand";
export const env = {
  appUrl: (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  /** Mails que pueden entrar a HQ, separados por coma. Nunca se escriben en el código. */
  ownerEmails: (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  resendApiKey: process.env.RESEND_API_KEY || undefined,
  emailFrom: process.env.EMAIL_FROM || `${COMPANY_NAME} <avisos@example.com>`,
  cronSecret: process.env.CRON_SECRET || "",
  /** Secreto de firma de los webhooks de la app de Shopify. Sin él, /api/webhooks/shopify responde 404. */
  shopifyWebhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET || "",
  /** Dominio *.myshopify.com de la tienda. Si está, se rechazan avisos de otra tienda. */
  shopifyShopDomain: (process.env.SHOPIFY_SHOP_DOMAIN ?? "").trim().toLowerCase(),
  /** Solo en desarrollo: permite simular la fecha en la tarea diaria (?today=AAAA-MM-DD). */
  allowTimeTravel: process.env.NODE_ENV !== "production" || process.env.ALLOW_TIME_TRAVEL === "true",
};

/** Lee una variable por nombre (para secretos referenciados desde Product.secretEnv). */
export function readEnv(name: string | null | undefined): string | undefined {
  if (!name || !/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) return undefined;
  return process.env[name] || undefined;
}
