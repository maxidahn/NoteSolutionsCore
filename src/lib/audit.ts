import type { ActorType, Prisma } from "@prisma/client";
import { db } from "./db";

export type Actor = { type: ActorType; name: string };

export const SYSTEM: Actor = { type: "SISTEMA", name: "Tarea diaria" };

export async function audit(
  actor: Actor,
  action: string,
  entity: string,
  entityId: string | null,
  opts: { customerId?: string | null; meta?: Prisma.InputJsonValue } = {},
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorType: actor.type,
      actor: actor.name,
      action,
      entity,
      entityId,
      customerId: opts.customerId ?? null,
      meta: opts.meta,
    },
  });
}
