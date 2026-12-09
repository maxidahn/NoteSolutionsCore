// Ingreso del dueño: link mágico por mail, solo para los mails de OWNER_EMAILS. Sesión por cookie httpOnly.
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomBytes } from "node:crypto";
import { hashToken } from "./tokens";
import { db } from "../db";
import { env } from "../env";
import type { Actor } from "../audit";

export const SESSION_COOKIE = "hq_session";
export const LOGIN_PATH = "/ingresar";
const SESSION_DAYS = 30;
export const MAGIC_MINUTES = 20;

export { hashToken };

export function isOwnerEmail(email: string): boolean {
  return env.ownerEmails.includes(email.trim().toLowerCase());
}

export async function createMagicToken(email: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.magicToken.create({
    data: { email, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + MAGIC_MINUTES * 60_000) },
  });
  return token;
}

/** Valida y consume el token. Devuelve el mail o null. */
export async function consumeMagicToken(token: string): Promise<string | null> {
  const row = await db.magicToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!row || row.usedAt || row.expiresAt < new Date() || !isOwnerEmail(row.email)) return null;
  const upd = await db.magicToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  return upd.count === 1 ? row.email : null;
}

export async function recentMagicCount(email: string): Promise<number> {
  return db.magicToken.count({ where: { email, createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
}

export async function createSession(email: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({ data: { email, tokenHash: hashToken(token), expiresAt } });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.delete(SESSION_COOKIE);
}

export type Owner = { email: string; actor: Actor };

export const getOwner = cache(async (): Promise<Owner | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: hashToken(token) } });
  // Si el mail se saca de OWNER_EMAILS, la sesión deja de valer en el acto.
  if (!s || s.expiresAt < new Date() || !isOwnerEmail(s.email)) return null;
  return { email: s.email, actor: { type: "DUENO", name: s.email } };
});

/** Exige sesión del dueño. Usar al inicio de CADA page, layout y server action. */
export async function requireOwner(): Promise<Owner> {
  const owner = await getOwner();
  if (!owner) redirect(LOGIN_PATH);
  return owner;
}
