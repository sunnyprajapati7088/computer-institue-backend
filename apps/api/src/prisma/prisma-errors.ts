import { Prisma } from '../generated/prisma/client.js';

/** True when the error is a unique-constraint violation (optionally on a given column). */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  if (
    !(err instanceof Prisma.PrismaClientKnownRequestError) ||
    err.code !== 'P2002'
  )
    return false;
  if (!column) return true;
  return JSON.stringify(err.meta ?? {}).includes(column);
}
