// Tarea diaria. La dispara el servicio cron de Railway con Authorization: Bearer <CRON_SECRET>.
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { parseDay } from "@/lib/dates";
import { runDaily } from "@/lib/cron";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  if (!env.cronSecret) return false;
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization")?.trim() ?? "");
  if (!m) return false;
  const a = createHash("sha256").update(m[1]).digest();
  const b = createHash("sha256").update(env.cronSecret).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
  const todayParam = req.nextUrl.searchParams.get("today");
  if (todayParam && !env.allowTimeTravel)
    return NextResponse.json({ ok: false, error: "Simular la fecha no está permitido acá" }, { status: 400 });
  const today = todayParam ? parseDay(todayParam) : null;
  if (todayParam && !today) return NextResponse.json({ ok: false, error: "Fecha inválida" }, { status: 400 });
  const result = await runDaily(today ?? undefined);
  return NextResponse.json(result, { status: result.ok ? 200 : 207 });
}
