import { Prisma } from "@prisma/client";

/** Convierte Decimal y Date a texto para responder JSON. */
export function plain<T>(v: T): unknown {
  return JSON.parse(
    JSON.stringify(v, (_k, val) => (val instanceof Prisma.Decimal ? val.toString() : val)),
  );
}
