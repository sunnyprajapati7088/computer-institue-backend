import { Injectable, Logger } from '@nestjs/common';
import {
  OTP_RULES,
  REG_NO_PATTERN,
  type MeDto,
  type RegisterStartedDto,
  type loginSchema,
  type registerSchema,
  type resetPasswordSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { AadhaarCryptoService } from '../../common/crypto/aadhaar-crypto.service.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';
import { afterFailedLogin, lockedForSec } from './lockout.js';
import { OtpService, otpError } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { SessionService, type IssuedSession } from './session.service.js';

export const STUDENT_PHOTO_FOLDER = 'vc/students';

export type RegisterInput = z.output<typeof registerSchema>;
export type LoginInput = z.output<typeof loginSchema>;
export type ResetInput = z.output<typeof resetPasswordSchema>;

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

const INVALID_LOGIN = 'Incorrect email / Registration ID or password.';
const LOCKED = (min: number) =>
  `Too many wrong passwords. Your account is locked; please try again in ${min} minute${min === 1 ? '' : 's'} or reset your password.`;
const EMAIL_TAKEN =
  'An account with this email already exists. Please log in or reset your password.';
const AADHAAR_TAKEN =
  'This Aadhaar number is already registered. Please log in to your existing account or contact the institute.';
const MAIL_FAILED =
  'We could not send the email right now. Please try again in a minute.';
const MAIL_OFF =
  'Online registration is not open yet. Please visit or call the institute to register.';

/** YYYY-MM-DD → Date at UTC midnight (the column is a DATE). */
export const toDateOnly = (ymd: string): Date =>
  new Date(`${ymd}T00:00:00.000Z`);

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly otp: OtpService,
    private readonly mail: MailService,
    private readonly files: FilesService,
    private readonly aadhaar: AadhaarCryptoService,
    private readonly ids: IdGeneratorService,
  ) {}

  async me(user: Pick<AuthUser, 'id'>): Promise<MeDto> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        email: true,
        role: true,
        student: { select: { regNo: true, fullName: true, photoKey: true } },
      },
    });
    if (!row)
      throw new ApiException('UNAUTHENTICATED', 'Please log in to continue.');
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      ...(row.student?.regNo ? { regNo: row.student.regNo } : {}),
      ...(row.student ? { fullName: row.student.fullName } : {}),
      ...(row.student?.photoKey
        ? { photoUrl: this.files.signedUrl(row.student.photoKey) }
        : {}),
    };
  }

  // ---------- registration ----------

  /**
   * Creates (or replaces) an unverified student account with its photo, then emails a code.
   * A pending account with the same email is overwritten (new data, password and photo; old photo deleted).
   * If a code was sent less than a minute ago it stays valid and no new email is sent.
   */
  async register(
    input: RegisterInput,
    photo: UploadedFileLike,
  ): Promise<RegisterStartedDto> {
    this.assertMailOn();
    const email = input.email;
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        role: true,
        emailVerifiedAt: true,
        student: { select: { id: true, photoKey: true } },
      },
    });
    if (existing && (existing.emailVerifiedAt || existing.role !== 'STUDENT'))
      throw new ApiException('CONFLICT', EMAIL_TAKEN, { email: EMAIL_TAKEN });

    const protectedAadhaar = this.aadhaar.protect(input.aadhaar);
    await this.assertAadhaarFree(protectedAadhaar.aadhaarHash, existing?.id);

    const passwordHash = await this.passwords.hash(input.password);
    const stored = await this.files.storeImage(
      photo,
      STUDENT_PHOTO_FOLDER,
      'private',
    );
    const now = new Date();
    const studentData = {
      fullName: input.fullName,
      fatherName: input.fatherName,
      motherName: input.motherName || null,
      dob: toDateOnly(input.dob),
      gender: input.gender,
      mobile: input.mobile,
      address: input.address,
      district: input.district,
      state: input.state,
      pincode: input.pincode,
      ...protectedAadhaar,
      aadhaarConsentAt: now,
      photoKey: stored.key,
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        if (existing) {
          await tx.user.update({
            where: { id: existing.id },
            data: { passwordHash, failedLogins: 0, lockedUntil: null },
          });
          await tx.student.upsert({
            where: { userId: existing.id },
            create: { userId: existing.id, ...studentData },
            update: studentData,
          });
          // A pending account has no sessions, but make sure.
          await tx.session.deleteMany({ where: { userId: existing.id } });
        } else {
          await tx.user.create({
            data: {
              email,
              passwordHash,
              role: 'STUDENT',
              student: { create: studentData },
            },
          });
        }
      });
    } catch (err) {
      await this.files.deleteQuietly(stored.key, 'private');
      if (isUniqueViolation(err, 'email'))
        throw new ApiException('CONFLICT', EMAIL_TAKEN, { email: EMAIL_TAKEN });
      throw err;
    }
    if (existing?.student?.photoKey)
      await this.files.deleteQuietly(existing.student.photoKey, 'private');

    // Re-registering within the resend window keeps the code already sent.
    const wait = await this.otp.resendWaitSec(email, 'REGISTER', now);
    if (wait > 0) {
      const last = await this.prisma.otpCode.findFirst({
        where: { email, purpose: 'REGISTER' },
        orderBy: { createdAt: 'desc' },
        select: { expiresAt: true },
      });
      return {
        email,
        expiresInSec: Math.max(
          0,
          Math.ceil(((last?.expiresAt.getTime() ?? 0) - now.getTime()) / 1000),
        ),
        resendAfterSec: wait,
      };
    }
    return this.sendRegistrationCode(email, now);
  }

  /** 200 with the same shape for unknown, verified and pending emails; only pending accounts get a new code. */
  async resendRegistration(email: string): Promise<RegisterStartedDto> {
    this.assertMailOn();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        emailVerifiedAt: true,
        role: true,
        student: { select: { id: true } },
      },
    });
    if (
      !user ||
      user.emailVerifiedAt ||
      user.role !== 'STUDENT' ||
      !user.student
    )
      return this.started(email);
    return this.sendRegistrationCode(email); // 429 inside the resend window
  }

  private started(email: string): RegisterStartedDto {
    return {
      email,
      expiresInSec: OTP_RULES.expiresMinutes * 60,
      resendAfterSec: OTP_RULES.resendAfterSeconds,
    };
  }

  /** Registration needs an emailed code: refuse it clearly (before any upload or OTP) while email is off. */
  private assertMailOn(): void {
    if (this.mail.driver === 'off') throw new ApiException('INTERNAL', MAIL_OFF);
  }

  private async sendRegistrationCode(
    email: string,
    now = new Date(),
  ): Promise<RegisterStartedDto> {
    const { code } = await this.otp.issue(email, 'REGISTER', now);
    try {
      await this.mail.sendRegistrationCode(email, code);
    } catch {
      await this.otp.discard(email, 'REGISTER'); // let the user retry at once
      throw new ApiException('INTERNAL', MAIL_FAILED);
    }
    return this.started(email);
  }

  private async assertAadhaarFree(
    aadhaarHash: string,
    exceptUserId?: string,
  ): Promise<void> {
    const taken = await this.prisma.student.findFirst({
      where: {
        aadhaarHash,
        regNo: { not: null },
        ...(exceptUserId ? { userId: { not: exceptUserId } } : {}),
      },
      select: { id: true },
    });
    if (taken)
      throw new ApiException('CONFLICT', AADHAAR_TAKEN, {
        aadhaar: AADHAAR_TAKEN,
      });
  }

  /** Checks the code, marks the email verified, issues the Reg No and signs the student in. */
  async verifyRegistration(
    email: string,
    code: string,
    client: ClientInfo,
  ): Promise<{ me: MeDto; session: IssuedSession }> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        emailVerifiedAt: true,
        student: { select: { id: true, aadhaarHash: true } },
      },
    });
    if (!user || user.emailVerifiedAt || !user.student) {
      // Spend a check anyway so a stray code row cannot be brute-forced and timing stays similar.
      const r = await this.otp.check(email, 'REGISTER', code, {
        consume: false,
      });
      throw otpError(r === 'ok' ? 'dead' : r);
    }
    const result = await this.otp.check(email, 'REGISTER', code, {
      consume: true,
    });
    if (result !== 'ok') throw otpError(result);

    const student = user.student;
    if (student.aadhaarHash)
      await this.assertAadhaarFree(student.aadhaarHash, user.id);
    try {
      await this.prisma.$transaction(async (tx) => {
        const regNo = await this.ids.nextRegNo(tx);
        await tx.user.update({
          where: { id: user.id },
          data: {
            emailVerifiedAt: new Date(),
            failedLogins: 0,
            lockedUntil: null,
          },
        });
        await tx.student.update({ where: { id: student.id }, data: { regNo } });
      });
    } catch (err) {
      if (isUniqueViolation(err, 'aadhaar_hash'))
        throw new ApiException('CONFLICT', AADHAAR_TAKEN, {
          aadhaar: AADHAAR_TAKEN,
        });
      throw err;
    }
    const session = await this.sessions.create(user.id, client);
    return { me: await this.me(user), session };
  }

  // ---------- login / logout ----------

  /**
   * Email or Reg No (case-insensitive) + password. Unknown user, wrong password and unverified email
   * all give the same 401 (and similar timing: argon2 runs every time). Lockout per LOGIN_RULES → 429.
   */
  async login(
    input: LoginInput,
    client: ClientInfo,
  ): Promise<{ me: MeDto; session: IssuedSession }> {
    const userId = input.userId.trim();
    const regNo = userId.toUpperCase();
    const where = REG_NO_PATTERN.test(regNo)
      ? { student: { regNo } }
      : { email: userId.toLowerCase() };
    const user = await this.prisma.user.findFirst({
      where,
      select: {
        id: true,
        passwordHash: true,
        emailVerifiedAt: true,
        failedLogins: true,
        lockedUntil: true,
      },
    });
    const now = new Date();
    const locked = lockedForSec(user?.lockedUntil, now);
    if (user && locked > 0) {
      throw ApiException.rateLimited(LOCKED(Math.ceil(locked / 60)), locked);
    }
    const ok = await this.passwords.verify(input.password, user?.passwordHash);
    if (!user || !user.emailVerifiedAt) {
      throw new ApiException('UNAUTHENTICATED', INVALID_LOGIN);
    }
    if (!ok) {
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: { increment: 1 } },
        select: { failedLogins: true },
      });
      const next = afterFailedLogin(updated.failedLogins, now);
      if (next.lockedUntil) {
        await this.prisma.user.update({ where: { id: user.id }, data: next });
        this.logger.warn(
          'An account was locked after repeated wrong passwords.',
        );
      }
      throw new ApiException('UNAUTHENTICATED', INVALID_LOGIN);
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLogins: 0,
        lockedUntil: null,
        ...(this.passwords.needsRehash(user.passwordHash)
          ? { passwordHash: await this.passwords.hash(input.password) }
          : {}),
      },
    });
    const session = await this.sessions.create(user.id, {
      ...client,
      remember: input.remember,
    });
    return { me: await this.me(user), session };
  }

  // ---------- password reset ----------

  /** Always resolves; sends a code only to verified accounts and silently respects the resend interval. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { emailVerifiedAt: true },
    });
    if (!user?.emailVerifiedAt) return;
    if ((await this.otp.resendWaitSec(email, 'RESET_PASSWORD')) > 0) return;
    const { code } = await this.otp.issue(email, 'RESET_PASSWORD');
    try {
      await this.mail.sendResetCode(email, code);
    } catch {
      await this.otp.discard(email, 'RESET_PASSWORD');
    }
  }

  /** Step 2: checks the code without using it up (wrong guesses still count). */
  async verifyResetCode(email: string, code: string): Promise<void> {
    const r = await this.otp.check(email, 'RESET_PASSWORD', code, {
      consume: false,
    });
    if (r !== 'ok') throw otpError(r);
  }

  /** Step 3: uses the code, sets the new password, ends every session and unlocks the account. */
  async resetPassword(input: ResetInput): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, emailVerifiedAt: true },
    });
    const r = await this.otp.check(input.email, 'RESET_PASSWORD', input.code, {
      consume: true,
    });
    if (r !== 'ok') throw otpError(r);
    if (!user?.emailVerifiedAt) throw otpError('dead');
    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, failedLogins: 0, lockedUntil: null },
    });
    await this.sessions.revokeAllForUser(user.id);
    await this.mail.sendPasswordChanged(input.email);
  }
}
