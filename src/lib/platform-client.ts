// Cliente de la API de plataforma de los productos. Firma exactamente como la verifican:
//   X-Platform-Timestamp: segundos Unix
//   X-Platform-Signature: hex(HMAC-SHA256(secret, `${ts}\n${METHOD}\n${pathname}\n${sha256hex(body)}`))
//   Idempotency-Key: obligatoria en POST, PATCH y DELETE
import { createHash, createHmac, randomUUID } from "node:crypto";

export function sha256Hex(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sign(secret: string, p: { timestamp: number; method: string; pathname: string; body: string }): string {
  return createHmac("sha256", secret)
    .update(`${p.timestamp}\n${p.method.toUpperCase()}\n${p.pathname}\n${sha256Hex(p.body)}`)
    .digest("hex");
}

export class PlatformCallError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export type PlatformResponse<T> = { status: number; replay: boolean; data: T };

export class PlatformClient {
  constructor(
    private baseUrl: string,
    private secret: string,
    private timeoutMs = 15_000,
  ) {}

  async call<T = Record<string, unknown>>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    pathname: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<PlatformResponse<T>> {
    const raw = body === undefined ? "" : JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1000);
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-platform-timestamp": String(timestamp),
      "x-platform-signature": sign(this.secret, { timestamp, method, pathname, body: raw }),
    };
    if (method !== "GET") headers["idempotency-key"] = idempotencyKey ?? randomUUID();
    let res: Response;
    try {
      res = await fetch(this.baseUrl.replace(/\/$/, "") + pathname, {
        method,
        headers,
        body: raw || undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      throw new PlatformCallError(0, "network", `No responde el producto: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { message: text.slice(0, 200) };
    }
    if (!res.ok) {
      const d = (data ?? {}) as { error?: string; message?: string };
      throw new PlatformCallError(res.status, d.error ?? "error", d.message ?? `Respuesta ${res.status}`);
    }
    return { status: res.status, replay: res.headers.get("idempotent-replay") === "true", data: data as T };
  }
}

/** Clave de idempotencia estable: misma operación con el mismo contenido → misma clave. */
export function idempotencyKey(parts: (string | number)[], body: unknown): string {
  const prefix = parts.join(":").replace(/[^A-Za-z0-9_.:-]/g, "-").slice(0, 100);
  return `${prefix}:${sha256Hex(JSON.stringify(body ?? null)).slice(0, 16)}`;
}
