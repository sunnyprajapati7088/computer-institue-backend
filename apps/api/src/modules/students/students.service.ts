import { Injectable } from '@nestjs/common';
import type {
  DashboardDto,
  PhotoDto,
  ProfileDto,
  changePasswordSchema,
  updateProfileSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { AadhaarCryptoService } from '../../common/crypto/aadhaar-crypto.service.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  ADMISSION_SUMMARY_SELECT,
  toAdmissionDto,
} from '../admissions/admission-dto.js';
import { STUDENT_PHOTO_FOLDER, toDateOnly } from '../auth/auth.service.js';
import { PasswordService } from '../auth/password.service.js';
import { SessionService, type IssuedSession } from '../auth/session.service.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';

export type UpdateProfileInput = z.output<typeof updateProfileSchema>;
export type ChangePasswordInput = z.output<typeof changePasswordSchema>;

const STUDENT_SELECT = {
  id: true,
  regNo: true,
  fullName: true,
  fatherName: true,
  motherName: true,
  dob: true,
  gender: true,
  mobile: true,
  address: true,
  district: true,
  state: true,
  pincode: true,
  aadhaarLast4: true,
  photoKey: true,
  createdAt: true,
  user: { select: { email: true } },
} as const;

/**
 * The signed-in student's own data. Every query is keyed by the session's user id (never by a
 * client-supplied id), so one student can never read or change another's record.
 */
@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly aadhaar: AadhaarCryptoService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
  ) {}

  private async own(user: AuthUser) {
    const row = await this.prisma.student.findUnique({
      where: { userId: user.id },
      select: STUDENT_SELECT,
    });
    if (!row?.regNo)
      throw new ApiException('NOT_FOUND', 'Student profile not found.');
    return { ...row, regNo: row.regNo };
  }

  private toProfile(
    row: Awaited<ReturnType<StudentsService['own']>>,
  ): ProfileDto {
    return {
      regNo: row.regNo,
      email: row.user.email,
      fullName: row.fullName,
      fatherName: row.fatherName,
      ...(row.motherName ? { motherName: row.motherName } : {}),
      dob: row.dob.toISOString().slice(0, 10),
      gender: row.gender,
      mobile: row.mobile,
      address: row.address,
      district: row.district,
      state: row.state,
      pincode: row.pincode,
      aadhaarMasked: this.aadhaar.mask(row.aadhaarLast4),
      ...(row.photoKey ? { photoUrl: this.files.signedUrl(row.photoKey) } : {}),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async profile(user: AuthUser): Promise<ProfileDto> {
    return this.toProfile(await this.own(user));
  }

  async updateProfile(
    user: AuthUser,
    input: UpdateProfileInput,
  ): Promise<ProfileDto> {
    const { id } = await this.own(user);
    await this.prisma.student.update({
      where: { id },
      data: {
        fullName: input.fullName,
        fatherName: input.fatherName,
        motherName: input.motherName || null,
        dob: toDateOnly(input.dob),
        gender: input.gender,
        mobile: input.mobile,
        address: input.address,
        district: input.district,
      },
    });
    return this.profile(user);
  }

  /** Stores the new photo privately, then deletes the old one. */
  async replacePhoto(
    user: AuthUser,
    file: UploadedFileLike,
  ): Promise<PhotoDto> {
    const { id, photoKey: oldKey } = await this.own(user);
    const stored = await this.files.storeImage(
      file,
      STUDENT_PHOTO_FOLDER,
      'private',
    );
    try {
      await this.prisma.student.update({
        where: { id },
        data: { photoKey: stored.key },
      });
    } catch (err) {
      await this.files.deleteQuietly(stored.key, 'private');
      throw err;
    }
    if (oldKey) await this.files.deleteQuietly(oldKey, 'private');
    return { photoUrl: this.files.signedUrl(stored.key) };
  }

  /**
   * Checks the current password, stores the new one, ends every OTHER session and rotates the current
   * one (new cookie). Returns the new session for the controller to set.
   */
  async changePassword(
    user: AuthUser,
    input: ChangePasswordInput,
    currentToken: string | undefined,
  ): Promise<IssuedSession | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (!(await this.passwords.verify(input.current, row?.passwordHash))) {
      const message = 'Your current password is not correct.';
      throw new ApiException('VALIDATION_FAILED', message, {
        current: message,
      });
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await this.passwords.hash(input.next),
        failedLogins: 0,
        lockedUntil: null,
      },
    });
    await this.sessions.revokeAllForUser(user.id, user.sessionId);
    const rotated = currentToken
      ? await this.sessions.rotate(currentToken)
      : null;
    await this.mail.sendPasswordChanged(user.email);
    return rotated;
  }

  async dashboard(user: AuthUser): Promise<DashboardDto> {
    const row = await this.own(user);
    // Contract (Phase 3): total = admissions not REJECTED; active = APPROVED; completed = COMPLETED.
    const [
      totalCourses,
      activeCourses,
      completedCourses,
      certificates,
      unreadNotifications,
    ] = await Promise.all([
      this.prisma.admission.count({
        where: { studentId: row.id, status: { not: 'REJECTED' } },
      }),
      this.prisma.admission.count({
        where: { studentId: row.id, status: 'APPROVED' },
      }),
      this.prisma.admission.count({
        where: { studentId: row.id, status: 'COMPLETED' },
      }),
      // Phase 5: AVAILABLE only (released by the server clock and not revoked).
      this.prisma.certificate.count({
        where: {
          studentId: row.id,
          revokedAt: null,
          availableAt: { lte: new Date() },
        },
      }),
      // Phase 6: unread notifications badge.
      this.prisma.notification.count({
        where: { studentId: row.id, readAt: null },
      }),
    ]);
    const latest = await this.prisma.admission.findFirst({
      where: { studentId: row.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: ADMISSION_SUMMARY_SELECT,
    });
    return {
      counts: { totalCourses, activeCourses, completedCourses, certificates },
      profile: {
        regNo: row.regNo,
        fullName: row.fullName,
        email: row.user.email,
        mobile: row.mobile,
        ...(row.photoKey
          ? { photoUrl: this.files.signedUrl(row.photoKey) }
          : {}),
        aadhaarMasked: this.aadhaar.mask(row.aadhaarLast4),
      },
      ...(latest ? { latestAdmission: toAdmissionDto(latest) } : {}),
      unreadNotifications,
    };
  }
}
