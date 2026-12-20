import type { Paginated, adminListQuerySchema } from '@vc/shared';
import type { z } from 'zod';
import { ApiException } from '../../common/errors/api-exception.js';
import { Prisma } from '../../generated/prisma/client.js';

export type ListQuery = z.output<typeof adminListQuerySchema>;

export { isUuid } from '../admissions/admission-dto.js';

/** skip/take for a page. */
export const pageArgs = (q: { page: number; limit: number }) => ({
  skip: (q.page - 1) * q.limit,
  take: q.limit,
});

export const toPage = <T>(
  items: T[],
  q: { page: number; limit: number },
  total: number,
): Paginated<T> => ({ items, page: q.page, limit: q.limit, total });

export const notFound = (what: string) =>
  new ApiException('NOT_FOUND', `${what} not found.`);

/** Case-insensitive "contains" filter. */
export const ilike = (q: string) => ({
  contains: q,
  mode: 'insensitive' as const,
});

/** Trimmed search text, or undefined when empty. */
export const searchOf = (q: string | undefined): string | undefined =>
  q?.trim() ? q.trim() : undefined;

/** Start of the current month in India time (UTC instant). */
export function istMonthStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000,
  );
}

/** Start of an IST calendar day "YYYY-MM-DD" as a UTC instant. */
export const istDayStart = (day: string): Date =>
  new Date(`${day}T00:00:00+05:30`);

export function isForeignKeyViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003'
  );
}

/** Names of the fields present in a PATCH body (for audit meta: names only, never values). */
export const changedFields = (body: object): string[] =>
  Object.entries(body)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k)
    .sort();

/** Largest export (rows) in one CSV: protects the free-tier server. */
export const CSV_EXPORT_MAX_ROWS = 20_000;
