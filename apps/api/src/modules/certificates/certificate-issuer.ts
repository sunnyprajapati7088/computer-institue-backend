import { Injectable } from '@nestjs/common';
import { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { availableAtFor } from './certificate-status.js';

type Tx = Prisma.TransactionClient;

export interface IssuedCertificate {
  id: string;
  certNo: string;
  availableAt: Date;
}

/** What decides whether a finished attempt earns a certificate. */
export interface IssuableAttempt {
  status: string;
  score: number | null;
  total: number;
  percent: Prisma.Decimal | number | null;
  grade: string | null;
  passPercent: number | null;
  submittedAt: Date | null;
  examPassPercent: number;
}

/** A SUBMITTED/EXPIRED attempt with marks whose percent reaches the pass mark it was judged by. */
export function isPassedAttempt(a: IssuableAttempt): boolean {
  if (a.status !== 'SUBMITTED' && a.status !== 'EXPIRED') return false;
  if (a.score === null || a.percent === null || !a.grade || !a.submittedAt)
    return false;
  return Number(a.percent) >= (a.passPercent ?? a.examPassPercent);
}

/**
 * Creates the certificate of a passed attempt, exactly once (unique attempt_id). Must run inside a
 * transaction: the insert runs in a SAVEPOINT so a unique violation (random cert_no taken, or a
 * concurrent issue for the same attempt) does not abort the caller's transaction.
 */
@Injectable()
export class CertificateIssuer {
  constructor(private readonly ids: IdGeneratorService) {}

  /** Returns the new certificate, or null when the attempt did not pass or already has one. */
  async issueForAttempt(
    tx: Tx,
    attemptId: string,
  ): Promise<IssuedCertificate | null> {
    const a = await tx.examAttempt.findUnique({
      where: { id: attemptId },
      select: {
        status: true,
        score: true,
        total: true,
        percent: true,
        grade: true,
        passPercent: true,
        submittedAt: true,
        exam: { select: { courseId: true, passPercent: true } },
        admission: { select: { studentId: true } },
        certificate: { select: { id: true } },
      },
    });
    if (!a || a.certificate) return null;
    if (!isPassedAttempt({ ...a, examPassPercent: a.exam.passPercent }))
      return null;
    const resultAt = a.submittedAt!;
    const data = {
      attemptId,
      studentId: a.admission.studentId,
      courseId: a.exam.courseId,
      marks: `${a.score}/${a.total}`,
      grade: a.grade!,
      resultAt,
      availableAt: availableAtFor(resultAt),
    };
    try {
      return await this.ids.withUniqueCertNo(async (certNo) => {
        await tx.$executeRawUnsafe('SAVEPOINT cert_issue');
        try {
          const row = await tx.certificate.create({
            data: { ...data, certNo },
            select: { id: true, certNo: true, availableAt: true },
          });
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT cert_issue');
          return row;
        } catch (err) {
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT cert_issue');
          throw err;
        }
      }, resultAt);
    } catch (err) {
      if (isUniqueViolation(err, 'attempt_id')) return null;
      throw err;
    }
  }
}
