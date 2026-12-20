import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  formatAdmissionNo,
  formatRegNo,
  formatStampOrderNo,
  generateCertNo,
} from './id-format.js';

type Db = PrismaService | Prisma.TransactionClient;

/** Calendar year in India (IST), so numbers issued on 31 Dec 23:30 IST belong to that year. */
export const istYear = (now = new Date()): number =>
  new Date(now.getTime() + 5.5 * 3600_000).getUTCFullYear();

/**
 * Human-readable, collision-safe numbers.
 * Sequences use one atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on the counters table,
 * so concurrent requests never get the same value (row lock on the counter key).
 * Pass the transaction client to roll the number back together with the record that failed.
 */
@Injectable()
export class IdGeneratorService {
  constructor(private readonly prisma: PrismaService) {}

  async nextValue(key: string, db: Db = this.prisma): Promise<number> {
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO "counters" ("key", "value") VALUES (${key}, 1)
      ON CONFLICT ("key") DO UPDATE SET "value" = "counters"."value" + 1
      RETURNING "value"`;
    return Number(rows[0]!.value);
  }

  async nextRegNo(db?: Db, now = new Date()): Promise<string> {
    const year = istYear(now);
    return formatRegNo(year, await this.nextValue(`reg:${year}`, db));
  }

  async nextAdmissionNo(db?: Db, now = new Date()): Promise<string> {
    const year = istYear(now);
    return formatAdmissionNo(year, await this.nextValue(`adm:${year}`, db));
  }

  async nextStampOrderNo(db?: Db, now = new Date()): Promise<string> {
    const year = istYear(now);
    return formatStampOrderNo(year, await this.nextValue(`stamp:${year}`, db));
  }

  /**
   * Runs `create(certNo)` with a fresh random certificate number, retrying on a unique
   * violation of cert_no (31^6 ≈ 887M combinations, so a retry is very rare).
   */
  async withUniqueCertNo<T>(
    create: (certNo: string) => Promise<T>,
    now = new Date(),
    maxTries = 5,
  ): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await create(generateCertNo(istYear(now)));
      } catch (err) {
        if (i >= maxTries || !isUniqueViolation(err, 'cert_no')) throw err;
      }
    }
  }
}
