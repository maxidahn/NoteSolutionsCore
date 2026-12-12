// Parte sin base de datos del alta de una instalación: la receta, los pasos, los nombres y las claves.
// La receta es un espejo de deploy/railway/instalacion.json del repositorio Payroll-base:
// si allá cambia un servicio o una variable, hay que cambiarlo acá también.
import { createHmac, randomBytes } from "node:crypto";

export type RecipeService = {
  name: string;
  dockerfile: string;
  watch?: string[];
  volume?: string;
  variables: Record<string, string>;
  public?: { port: number; health: string; preDeploy: string[] };
};

export const PAYROLL_RECIPE: RecipeService[] = [
  {
    name: "db",
    dockerfile: "deploy/db/Dockerfile",
    watch: ["deploy/db/**"],
    volume: "/var/lib/postgresql/data",
    variables: { POSTGRES_PASSWORD: "${{shared.POSTGRES_PASSWORD}}", PGPASSWORD: "${{shared.POSTGRES_PASSWORD}}" },
  },
  {
    name: "auth",
    dockerfile: "deploy/auth/Dockerfile",
    watch: ["deploy/auth/**"],
    variables: {
      GOTRUE_DB_DATABASE_URL: "postgres://supabase_auth_admin:${{shared.POSTGRES_PASSWORD}}@db.railway.internal:5432/postgres",
      GOTRUE_JWT_SECRET: "${{shared.JWT_SECRET}}",
      API_EXTERNAL_URL: "${{shared.URL_PUBLICA}}/auth/v1",
      GOTRUE_SITE_URL: "${{shared.URL_PUBLICA}}",
    },
  },
  {
    name: "rest",
    dockerfile: "deploy/rest/Dockerfile",
    watch: ["deploy/rest/**"],
    variables: {
      PGRST_DB_URI: "postgres://authenticator:${{shared.POSTGRES_PASSWORD}}@db.railway.internal:5432/postgres",
      PGRST_JWT_SECRET: "${{shared.JWT_SECRET}}",
    },
  },
  {
    name: "storage",
    dockerfile: "deploy/storage/Dockerfile",
    watch: ["deploy/storage/**"],
    volume: "/var/lib/storage",
    variables: {
      ANON_KEY: "${{shared.ANON_KEY}}",
      SERVICE_KEY: "${{shared.SERVICE_ROLE_KEY}}",
      AUTH_JWT_SECRET: "${{shared.JWT_SECRET}}",
      DATABASE_URL: "postgres://supabase_storage_admin:${{shared.POSTGRES_PASSWORD}}@db.railway.internal:5432/postgres",
      STORAGE_PUBLIC_URL: "${{shared.URL_PUBLICA}}",
    },
  },
  {
    name: "realtime",
    dockerfile: "deploy/realtime/Dockerfile",
    watch: ["deploy/realtime/**"],
    variables: {
      PORT: "4000",
      DB_HOST: "db.railway.internal",
      DB_PASSWORD: "${{shared.POSTGRES_PASSWORD}}",
      DB_ENC_KEY: "${{shared.REALTIME_DB_ENC_KEY}}",
      API_JWT_SECRET: "${{shared.JWT_SECRET}}",
      METRICS_JWT_SECRET: "${{shared.JWT_SECRET}}",
      SECRET_KEY_BASE: "${{shared.REALTIME_SECRET_KEY_BASE}}",
    },
  },
  {
    name: "functions",
    dockerfile: "deploy/functions/Dockerfile",
    watch: ["supabase/functions/**", "supabase/config.toml", "deploy/functions/**"],
    variables: {
      JWT_SECRET: "${{shared.JWT_SECRET}}",
      SUPABASE_URL: "http://web.railway.internal:8080",
      SUPABASE_ANON_KEY: "${{shared.ANON_KEY}}",
      SUPABASE_SERVICE_ROLE_KEY: "${{shared.SERVICE_ROLE_KEY}}",
      APP_URL: "${{shared.URL_PUBLICA}}",
      PLATFORM_SECRET: "${{shared.PLATFORM_SECRET}}",
    },
  },
  {
    name: "web",
    dockerfile: "deploy/web/Dockerfile",
    public: { port: 8080, health: "/_salud", preDeploy: ["migrar"] },
    variables: {
      PORT: "8080",
      ANON_KEY: "${{shared.ANON_KEY}}",
      AUTH_URL: "auth.railway.internal:9999",
      REST_URL: "rest.railway.internal:3000",
      STORAGE_URL: "storage.railway.internal:5000",
      FUNCTIONS_URL: "functions.railway.internal:9000",
      REALTIME_URL: "realtime.railway.internal:4000",
      MIGRACION_DB_URL: "postgres://postgres:${{shared.POSTGRES_PASSWORD}}@db.railway.internal:5432/postgres",
      URL_INTERNA: "http://web.railway.internal:8080",
      SERVICE_ROLE_KEY: "${{shared.SERVICE_ROLE_KEY}}",
    },
  },
];

/** Pasos del alta, en orden. Cada uno se puede repetir sin duplicar nada. */
export const PASOS = [
  { key: "proyecto", label: "Crear el proyecto" },
  { key: "servicios", label: "Crear los servicios" },
  { key: "configuracion", label: "Configurar los servicios" },
  { key: "volumenes", label: "Crear los discos de datos" },
  { key: "dominio", label: "Asignar la dirección web" },
  { key: "variables", label: "Generar las claves" },
  { key: "publicar", label: "Publicar la aplicación" },
  { key: "esperar", label: "Esperar a que arranque" },
  { key: "salud", label: "Comprobar que responde" },
  { key: "alta", label: "Crear al administrador" },
  { key: "bienvenida", label: "Enviar el correo de bienvenida" },
] as const;

export type Paso = (typeof PASOS)[number]["key"];

export function pasoIndex(step: string): number {
  const i = PASOS.findIndex((p) => p.key === step);
  return i < 0 ? 0 : i;
}

export function siguientePaso(step: Paso): Paso | null {
  return PASOS[pasoIndex(step) + 1]?.key ?? null;
}

/** "Café Ñandú S.A." → "cafe-nandu-s-a" */
export function slug(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28)
      .replace(/-$/, "") || "cliente"
  );
}

/** Nombre del proyecto en Railway: legible y único por suscripción (así un reintento encuentra el mismo). */
export function projectName(productCode: string, customerName: string, subscriptionId: string): string {
  return `${productCode.toLowerCase()}-${slug(customerName)}-${subscriptionId.slice(-6).toLowerCase()}`;
}

/** "https://github.com/maxidahn/Payroll-base(.git)" → "maxidahn/Payroll-base" */
export function repoFullName(repoUrl: string | null | undefined): string | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(repoUrl?.trim() ?? "");
  return m ? m[1] : null;
}

/**
 * Clave de plataforma de UNA instalación. Sale del secreto maestro del producto y del id de la
 * suscripción: HQ la puede recalcular siempre y no hace falta guardarla en ningún lado.
 */
export function platformSecretFor(master: string, subscriptionId: string): string {
  return createHmac("sha256", master).update(`instalacion:${subscriptionId}`).digest("hex");
}

const b64 = (v: string) => Buffer.from(v).toString("base64url");
const random = (bytes: number) => randomBytes(bytes).toString("base64url");

function serviceToken(role: string, secret: string, now: number): string {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  // Diez años: son credenciales de servicio de la instalación, no sesiones de personas.
  const body = b64(JSON.stringify({ role, iss: "supabase", iat: now, exp: now + 10 * 365 * 24 * 3600 }));
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}

/**
 * Variables compartidas de una instalación nueva. Las claves internas se generan acá, van directo
 * a Railway y HQ no se las queda. Igual que deploy/claves.mjs de Payroll-base.
 */
export function sharedVariables(p: { platformSecret: string; publicUrl: string; now?: Date }): Record<string, string> {
  const now = Math.floor((p.now ?? new Date()).getTime() / 1000);
  const jwtSecret = random(48);
  return {
    POSTGRES_PASSWORD: random(32),
    JWT_SECRET: jwtSecret,
    ANON_KEY: serviceToken("anon", jwtSecret, now),
    SERVICE_ROLE_KEY: serviceToken("service_role", jwtSecret, now),
    REALTIME_SECRET_KEY_BASE: random(64),
    REALTIME_DB_ENC_KEY: random(12), // exactamente 16 caracteres
    PLATFORM_SECRET: p.platformSecret,
    URL_PUBLICA: p.publicUrl,
  };
}

/** Fin del día en el país del cliente, como lo espera la puerta de plataforma. */
export function endOfDay(day: Date | null | undefined, country: "AR" | "MX"): string | null {
  if (!day) return null;
  return `${day.toISOString().slice(0, 10)}T23:59:59${country === "AR" ? "-03:00" : "-06:00"}`;
}
