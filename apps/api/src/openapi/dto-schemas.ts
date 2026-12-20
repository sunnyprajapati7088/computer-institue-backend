/**
 * Response shapes for the OpenAPI document. Each schema is checked against the DTO type in @vc/shared
 * (`satisfies z.ZodType<Dto>`), so the document cannot silently drift from the shared contract.
 * `named()` registers the schema as `#/components/schemas/<Name>`.
 */
import {
  ENQUIRY_STATUSES,
  ENQUIRY_SUBJECTS,
  STAMP_ORDER_STATUSES,
  ADMISSION_STATUSES,
  ATTEMPT_STATUSES,
  COURSE_CATEGORIES,
  GENDERS,
  ROLES,
} from '@vc/shared';
import type {
  AdminCertificateRowDto,
  AdminCourseDto,
  AdminEnquiryDto,
  AdminExamDto,
  AdminGalleryImageDto,
  AdminJansevaServiceDto,
  AdminNotificationRowDto,
  AdminQuestionDto,
  AdminResultRowDto,
  AdminSettingsDto,
  AdminStampOrderDto,
  AdminStampTypeDto,
  AdminStatsDto,
  AdminStudentDetailDto,
  AdminStudentRowDto,
  AdminUserDto,
  AuditLogDto,
  ContactSettingsDto,
  NotificationDto,
  NotificationListDto,
  QuestionImportResultDto,
  AttemptDto,
  AttemptSummaryDto,
  ExamQuestionDto,
  ExamSummaryDto,
  ResultDto,
  SaveAnswersResultDto,
  AdminAdmissionRowDto,
  AdmissionDetailDto,
  AdmissionDto,
  BankDetailsDto,
  Paginated,
  CertificateDetailDto,
  CertificateDto,
  CertificateVerifyDto,
  DashboardDto,
  OutboxEmailDto,
  PhotoDto,
  ProfileDto,
  RegisterStartedDto,
  CourseDto,
  GalleryImageDto,
  OkResponse,
  PublicSettingsDto,
  StampOrderCreatedDto,
  JansevaServiceDto,
  MeDto,
  StampTypeDto,
} from '@vc/shared';
import { z } from 'zod';
import { named } from './schemas.js';

export const courseDtoSchema = named(
  'CourseDto',
  z.object({
    slug: z.string(),
    name: z.string(),
    nameHi: z.string(),
    category: z.enum(COURSE_CATEGORIES),
    durationMonths: z.number().int(),
    fee: z.number().int().meta({ description: 'Whole rupees' }),
    popular: z.boolean(),
    description: z.string(),
    syllabus: z.array(z.string()),
  }) satisfies z.ZodType<CourseDto>,
);

export const jansevaServiceDtoSchema = named(
  'JansevaServiceDto',
  z.object({
    slug: z.string(),
    group: z.string().meta({ description: 'Group key, e.g. "aadhaar"' }),
    groupName: z.string(),
    groupNameHi: z.string(),
    name: z.string(),
    description: z.string(),
  }) satisfies z.ZodType<JansevaServiceDto>,
);

export const stampTypeDtoSchema = named(
  'StampTypeDto',
  z.object({
    id: z.string(),
    name: z.string(),
    size: z.string(),
    price: z.number().int().meta({ description: 'Whole rupees' }),
    description: z.string(),
  }) satisfies z.ZodType<StampTypeDto>,
);

export const meDtoSchema = named(
  'MeDto',
  z.object({
    id: z.string(),
    email: z.string(),
    role: z.enum(ROLES),
    regNo: z.string().optional(),
    fullName: z.string().optional(),
    photoUrl: z.string().optional(),
  }) satisfies z.ZodType<MeDto>,
);

export const csrfResponseSchema = named(
  'CsrfResponse',
  z.object({ csrfToken: z.string() }),
);

export const healthSchema = named(
  'HealthDto',
  z.object({
    status: z.literal('ok'),
    db: z.enum(['ok', 'down']),
    time: z.string().meta({ description: 'Server time, ISO 8601' }),
    instance: z.string().meta({
      description: 'Random id of this API process (changes on restart)',
    }),
    dbLocal: z.boolean().meta({
      description:
        'True when the database is on this machine; write tests refuse to run otherwise',
    }),
    mailLocal: z.boolean().meta({
      description:
        'True when emails are only kept in the local outbox (MAIL_DRIVER=outbox); write tests refuse to run otherwise',
    }),
    filesLocal: z.boolean().meta({
      description:
        'True when uploads stay in memory on this machine (not Cloudinary); write tests refuse to run otherwise',
    }),
  }),
);

export const cronResultSchema = named(
  'CronResult',
  z.object({
    ok: z.literal(true),
    deleted: z.object({
      otpCodes: z.number().int(),
      sessions: z.number().int(),
      rateLimits: z.number().int(),
    }),
    certificates: z.object({
      issued: z.number().int().meta({
        description: 'Missing certificates created for passed attempts',
      }),
      readyNotified: z.number().int().meta({
        description:
          'Students told (in-app + email) that a certificate became available',
      }),
      readyEmailFailed: z.number().int().meta({
        description:
          'Ready emails the provider refused (not retried; the in-app notification exists)',
      }),
    }),
  }),
);

export const okResponseSchema = named(
  'OkResponse',
  z.object({ ok: z.literal(true) }) satisfies z.ZodType<OkResponse>,
);

export const stampOrderCreatedSchema = named(
  'StampOrderCreatedDto',
  z.object({
    orderNo: z.string().meta({ description: 'e.g. VCS/STM/2026/0001' }),
  }) satisfies z.ZodType<StampOrderCreatedDto>,
);

export const galleryImageDtoSchema = named(
  'GalleryImageDto',
  z.object({
    id: z.string(),
    url: z.string().meta({ description: 'Public CDN URL' }),
    caption: z.string(),
    captionHi: z.string().optional(),
  }) satisfies z.ZodType<GalleryImageDto>,
);

export const publicSettingsSchema = named(
  'PublicSettingsDto',
  z.record(z.string(), z.string()).meta({
    description:
      'Allow-listed settings: phones, whatsapp, address.*, hours.* (flattened to strings)',
  }) satisfies z.ZodType<PublicSettingsDto>,
);

export const certificateVerifySchema = named(
  'CertificateVerifyDto',
  z.discriminatedUnion('status', [
    z.object({
      status: z.literal('VALID'),
      certNo: z.string(),
      studentName: z.string(),
      courseName: z.string(),
      grade: z.string(),
      issuedOn: z
        .string()
        .meta({ description: 'Issue date (IST), YYYY-MM-DD' }),
    }),
    z.object({ status: z.literal('REVOKED'), certNo: z.string() }),
    z.object({ status: z.literal('NOT_FOUND') }),
  ]) satisfies z.ZodType<CertificateVerifyDto>,
);

export const registerStartedSchema = named(
  'RegisterStartedDto',
  z.object({
    email: z.string(),
    expiresInSec: z
      .number()
      .int()
      .meta({ description: 'Seconds until the emailed code expires' }),
    resendAfterSec: z
      .number()
      .int()
      .meta({ description: 'Seconds before a new code may be requested' }),
  }) satisfies z.ZodType<RegisterStartedDto>,
);

export const profileDtoSchema = named(
  'ProfileDto',
  z.object({
    regNo: z.string().meta({ description: 'e.g. VCS26-000123' }),
    email: z.string(),
    fullName: z.string(),
    fatherName: z.string(),
    motherName: z.string().optional(),
    dob: z.string().meta({ description: 'YYYY-MM-DD' }),
    gender: z.enum(GENDERS),
    mobile: z.string(),
    address: z.string(),
    district: z.string(),
    state: z.string(),
    pincode: z.string(),
    aadhaarMasked: z.string().meta({
      description: '"XXXX XXXX 1234"; the full number is never returned',
    }),
    photoUrl: z
      .string()
      .optional()
      .meta({ description: 'Signed, short-lived URL of the private photo' }),
    createdAt: z.string(),
  }) satisfies z.ZodType<ProfileDto>,
);

export const photoDtoSchema = named(
  'PhotoDto',
  z.object({ photoUrl: z.string() }) satisfies z.ZodType<PhotoDto>,
);

export const outboxEmailSchema = named(
  'OutboxEmailDto',
  z.object({
    to: z.string(),
    subject: z.string(),
    text: z.string(),
    createdAt: z.string(),
    attachments: z
      .array(
        z.object({
          filename: z.string(),
          contentType: z.string(),
          size: z.number().int().meta({ description: 'Bytes' }),
        }),
      )
      .optional()
      .meta({
        description:
          'Only when the email had attachments: metadata only, never the bytes',
      }),
  }) satisfies z.ZodType<OutboxEmailDto>,
);

export const admissionDtoSchema = named(
  'AdmissionDto',
  z.object({
    id: z.string(),
    admissionNo: z.string(),
    courseSlug: z.string(),
    courseName: z.string(),
    status: z.enum(ADMISSION_STATUSES),
    createdAt: z.string(),
    remarks: z.string().optional().meta({
      description: 'Admin note on approval, or the reason on rejection',
    }),
    reviewedAt: z.string().optional(),
  }) satisfies z.ZodType<AdmissionDto>,
);

const admissionFields = admissionDtoSchema.shape;

export const bankDetailsDtoSchema = named(
  'BankDetailsDto',
  z.object({
    accountName: z.string(),
    bankName: z.string(),
    accountNo: z.string(),
    ifsc: z.string(),
    branch: z.string().optional(),
    upiId: z.string().optional(),
  }) satisfies z.ZodType<BankDetailsDto>,
);

export const attemptSummaryDtoSchema = named(
  'AttemptSummaryDto',
  z.object({
    id: z.string(),
    status: z.enum(ATTEMPT_STATUSES),
    startedAt: z.string(),
    deadlineAt: z.string(),
    score: z.number().int().optional().meta({ description: 'Once finished' }),
    total: z.number().int(),
    percent: z.number().optional(),
    grade: z.string().optional(),
    passed: z.boolean().optional(),
    submittedAt: z.string().optional(),
  }) satisfies z.ZodType<AttemptSummaryDto>,
);

// ---------- Phase 5: certificates ----------

export const certificateDtoSchema = named(
  'CertificateDto',
  z.object({
    id: z.string(),
    certNo: z.string().meta({ description: 'e.g. VCS-2026-7K3QX9' }),
    courseSlug: z.string(),
    courseName: z.string(),
    grade: z.string(),
    marks: z.string().meta({ description: '"score/total", e.g. "18/20"' }),
    percent: z.number(),
    resultAt: z.string(),
    availableAt: z.string().meta({
      description:
        'result_at + 7 days; released when the server clock passes it',
    }),
    status: z.enum(['PENDING', 'AVAILABLE', 'REVOKED']).meta({
      description: 'Server-computed with the server clock',
    }),
    available: z
      .boolean()
      .meta({ description: 'Kept for older clients: status === "AVAILABLE"' }),
    revokedAt: z.string().optional(),
    revokeReason: z
      .string()
      .optional()
      .meta({ description: 'Shown to the student too' }),
  }) satisfies z.ZodType<CertificateDto>,
);

export const certificateDetailDtoSchema = named(
  'CertificateDetailDto',
  z.object({
    ...certificateDtoSchema.shape,
    student: z.object({
      fullName: z.string(),
      fatherName: z.string(),
      regNo: z.string(),
      photoUrl: z
        .string()
        .optional()
        .meta({ description: 'Signed, short-lived URL of the private photo' }),
    }),
    course: z.object({
      slug: z.string(),
      name: z.string(),
      nameHi: z.string(),
      durationMonths: z.number().int(),
    }),
    issuedOn: z.string().meta({
      description: 'Issue date printed on the certificate (IST), YYYY-MM-DD',
    }),
    verifyUrl: z.string().meta({
      description:
        'Absolute URL encoded in the QR code: <first WEB_ORIGIN>/certificate-verification?id=<certNo>',
    }),
  }) satisfies z.ZodType<CertificateDetailDto>,
);

export const admissionDetailDtoSchema = named(
  'AdmissionDetailDto',
  z.object({
    ...admissionFields,
    qualification: z.string(),
    signatureUrl: z.string().optional().meta({
      description: 'Signed, short-lived URL of the private signature',
    }),
    student: z.object({
      regNo: z.string(),
      fullName: z.string(),
      fatherName: z.string(),
      motherName: z.string().optional(),
      dob: z.string().meta({ description: 'YYYY-MM-DD' }),
      gender: z.string(),
      mobile: z.string(),
      email: z.string(),
      address: z.string(),
      district: z.string(),
      state: z.string(),
      pincode: z.string(),
      aadhaarMasked: z.string(),
      photoUrl: z.string().optional(),
    }),
    course: z.object({
      slug: z.string(),
      name: z.string(),
      nameHi: z.string(),
      durationMonths: z.number().int(),
      fee: z.number().int().meta({ description: 'Whole rupees' }),
    }),
    bank: bankDetailsDtoSchema
      .optional()
      .meta({ description: 'Absent until the owner adds bank details' }),
    attempt: attemptSummaryDtoSchema
      .optional()
      .meta({ description: 'The exam attempt for this admission, if any' }),
    certificate: certificateDtoSchema.optional().meta({
      description:
        "The certificate earned with this admission's attempt, if any",
    }),
  }) satisfies z.ZodType<AdmissionDetailDto>,
);

export const adminAdmissionRowDtoSchema = named(
  'AdminAdmissionRowDto',
  z.object({
    ...admissionFields,
    regNo: z.string(),
    studentName: z.string(),
    email: z.string(),
    mobile: z.string(),
  }) satisfies z.ZodType<AdminAdmissionRowDto>,
);

export const adminAdmissionPageSchema = named(
  'AdminAdmissionPage',
  z.object({
    items: z.array(adminAdmissionRowDtoSchema),
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
  }) satisfies z.ZodType<Paginated<AdminAdmissionRowDto>>,
);

export const dashboardDtoSchema = named(
  'DashboardDto',
  z.object({
    counts: z.object({
      totalCourses: z.number().int(),
      activeCourses: z.number().int(),
      completedCourses: z.number().int(),
      certificates: z.number().int(),
    }),
    profile: z.object({
      regNo: z.string(),
      fullName: z.string(),
      email: z.string(),
      mobile: z.string(),
      photoUrl: z.string().optional(),
      aadhaarMasked: z.string(),
    }),
    latestAdmission: admissionDtoSchema.optional(),
    unreadNotifications: z
      .number()
      .int()
      .meta({ description: 'Phase 6: my unread notifications' }),
  }) satisfies z.ZodType<DashboardDto>,
);

// ---------- Phase 4: exams & results (no schema has a correct answer field) ----------

export const examQuestionDtoSchema = named(
  'ExamQuestionDto',
  z.object({
    id: z.string(),
    position: z
      .number()
      .int()
      .meta({ description: '1-based order in this attempt' }),
    text: z.string(),
    textHi: z.string().optional(),
    options: z.array(z.string()),
    selectedIndex: z
      .number()
      .int()
      .nullable()
      .meta({ description: "The student's saved choice (0-3) or null" }),
  }) satisfies z.ZodType<ExamQuestionDto>,
);

export const resultDtoSchema = named(
  'ResultDto',
  z.object({
    attemptId: z.string(),
    courseSlug: z.string(),
    courseName: z.string(),
    score: z.number().int(),
    total: z.number().int(),
    percent: z.number().meta({ description: '0-100, two decimals at most' }),
    grade: z.string().meta({ description: 'A+ / A / B / C / F' }),
    passed: z.boolean(),
    passPercent: z.number().int(),
    status: z.enum(ATTEMPT_STATUSES).meta({
      description:
        'SUBMITTED, or EXPIRED (time ran out; saved answers were marked)',
    }),
    submittedAt: z.string().meta({ description: 'For EXPIRED: the deadline' }),
  }) satisfies z.ZodType<ResultDto>,
);

export const attemptDtoSchema = named(
  'AttemptDto',
  z.object({
    id: z.string(),
    examId: z.string(),
    courseName: z.string(),
    status: z.enum(ATTEMPT_STATUSES),
    startedAt: z.string(),
    deadlineAt: z.string().meta({ description: 'Server time' }),
    serverNow: z.string().meta({
      description:
        'Server time of this response; show the countdown as deadlineAt - serverNow',
    }),
    durationMin: z.number().int(),
    questions: z.array(examQuestionDtoSchema).meta({
      description:
        'IN_PROGRESS only (empty once finished). Never includes the correct answer.',
    }),
    result: resultDtoSchema
      .optional()
      .meta({ description: 'Once SUBMITTED or EXPIRED' }),
  }) satisfies z.ZodType<AttemptDto>,
);

export const examSummaryDtoSchema = named(
  'ExamSummaryDto',
  z.object({
    examId: z.string(),
    admissionId: z.string(),
    admissionNo: z.string(),
    courseSlug: z.string(),
    courseName: z.string(),
    durationMin: z.number().int(),
    questionCount: z.number().int(),
    passPercent: z.number().int(),
    state: z.enum(['AVAILABLE', 'IN_PROGRESS', 'FINISHED', 'UNAVAILABLE']),
    attemptId: z.string().optional(),
    deadlineAt: z.string().optional().meta({ description: 'IN_PROGRESS' }),
    result: resultDtoSchema.optional().meta({ description: 'FINISHED' }),
  }) satisfies z.ZodType<ExamSummaryDto>,
);

export const saveAnswersResultSchema = named(
  'SaveAnswersResultDto',
  z.object({
    savedAt: z.string(),
    serverNow: z.string(),
  }) satisfies z.ZodType<SaveAnswersResultDto>,
);

// ---------- Phase 6: admin panel ----------

const pageOf = <T extends z.ZodType>(name: string, item: T) =>
  named(
    name,
    z.object({
      items: z.array(item),
      page: z.number().int(),
      limit: z.number().int(),
      total: z.number().int(),
    }),
  );

const int = () => z.number().int();

export const adminStatsDtoSchema = named(
  'AdminStatsDto',
  z.object({
    admissions: z.object({
      pending: int(),
      approved: int(),
      completed: int(),
      rejected: int(),
    }),
    students: z.object({ total: int(), newThisMonth: int() }),
    exams: z.object({
      inProgress: int(),
      finishedThisMonth: int(),
      passedThisMonth: int(),
    }),
    certificates: z.object({
      pending: int(),
      available: int(),
      revoked: int(),
    }),
    enquiries: z.object({ new: int() }),
    stampOrders: z
      .object({ open: int() })
      .meta({ description: 'open = NEW + CONFIRMED + READY' }),
    content: z.object({ activeCourses: int(), examsWithoutQuestions: int() }),
  }) satisfies z.ZodType<AdminStatsDto>,
);

export const adminStudentRowDtoSchema = named(
  'AdminStudentRowDto',
  z.object({
    id: z.string(),
    regNo: z.string(),
    fullName: z.string(),
    email: z.string(),
    mobile: z.string(),
    district: z.string(),
    createdAt: z.string(),
    admissions: int(),
    locked: z.boolean(),
  }) satisfies z.ZodType<AdminStudentRowDto>,
);
export const adminStudentPageSchema = pageOf(
  'AdminStudentPage',
  adminStudentRowDtoSchema,
) satisfies z.ZodType<Paginated<AdminStudentRowDto>>;

export const adminStudentDetailDtoSchema = named(
  'AdminStudentDetailDto',
  z.object({
    ...adminStudentRowDtoSchema.shape,
    fatherName: z.string(),
    motherName: z.string().optional(),
    dob: z.string().meta({ description: 'YYYY-MM-DD' }),
    gender: z.string(),
    address: z.string(),
    state: z.string(),
    pincode: z.string(),
    aadhaarMasked: z.string(),
    photoUrl: z
      .string()
      .optional()
      .meta({ description: 'Signed, short-lived URL' }),
    emailVerifiedAt: z.string().optional(),
    admissionsList: z.array(admissionDtoSchema),
    results: z.array(resultDtoSchema),
    certificates: z.array(certificateDtoSchema),
  }) satisfies z.ZodType<AdminStudentDetailDto>,
);

export const adminResultRowDtoSchema = named(
  'AdminResultRowDto',
  z.object({
    ...resultDtoSchema.shape,
    attemptId: z.string(),
    admissionId: z.string(),
    admissionNo: z.string(),
    studentId: z.string(),
    regNo: z.string(),
    studentName: z.string(),
  }) satisfies z.ZodType<AdminResultRowDto>,
);
export const adminResultPageSchema = pageOf(
  'AdminResultPage',
  adminResultRowDtoSchema,
) satisfies z.ZodType<Paginated<AdminResultRowDto>>;

export const adminCertificateRowDtoSchema = named(
  'AdminCertificateRowDto',
  z.object({
    ...certificateDtoSchema.shape,
    studentId: z.string(),
    regNo: z.string(),
    studentName: z.string(),
    admissionId: z.string().optional(),
  }) satisfies z.ZodType<AdminCertificateRowDto>,
);
export const adminCertificatePageSchema = pageOf(
  'AdminCertificatePage',
  adminCertificateRowDtoSchema,
) satisfies z.ZodType<Paginated<AdminCertificateRowDto>>;

export const adminEnquiryDtoSchema = named(
  'AdminEnquiryDto',
  z.object({
    id: z.string(),
    name: z.string(),
    phone: z.string(),
    email: z.string(),
    subject: z.enum(ENQUIRY_SUBJECTS),
    message: z.string(),
    status: z.enum(ENQUIRY_STATUSES),
    createdAt: z.string(),
    updatedAt: z.string(),
  }) satisfies z.ZodType<AdminEnquiryDto>,
);
export const adminEnquiryPageSchema = pageOf(
  'AdminEnquiryPage',
  adminEnquiryDtoSchema,
) satisfies z.ZodType<Paginated<AdminEnquiryDto>>;

export const adminStampOrderDtoSchema = named(
  'AdminStampOrderDto',
  z.object({
    id: z.string(),
    orderNo: z.string(),
    customerName: z.string(),
    mobile: z.string(),
    email: z.string().optional(),
    stampType: z.string(),
    size: z.string().optional(),
    quantity: int(),
    requiredText: z.string(),
    address: z.string(),
    referenceImageUrl: z.string().optional().meta({
      description: 'Short-lived signed URL of the private reference image',
    }),
    status: z.enum(STAMP_ORDER_STATUSES),
    price: int().optional().meta({ description: 'Whole rupees' }),
    createdAt: z.string(),
    updatedAt: z.string(),
  }) satisfies z.ZodType<AdminStampOrderDto>,
);
export const adminStampOrderPageSchema = pageOf(
  'AdminStampOrderPage',
  adminStampOrderDtoSchema,
) satisfies z.ZodType<Paginated<AdminStampOrderDto>>;

export const notificationSentSchema = named(
  'NotificationSentDto',
  z.object({ sent: int().meta({ description: 'Rows created (recipients)' }) }),
);

export const adminNotificationRowDtoSchema = named(
  'AdminNotificationRowDto',
  z.object({
    title: z.string(),
    body: z.string(),
    audience: z.enum(['ALL', 'STUDENT']),
    studentName: z.string().optional(),
    regNo: z.string().optional(),
    recipients: int(),
    sentAt: z.string(),
  }) satisfies z.ZodType<AdminNotificationRowDto>,
);
export const adminNotificationPageSchema = pageOf(
  'AdminNotificationPage',
  adminNotificationRowDtoSchema,
) satisfies z.ZodType<Paginated<AdminNotificationRowDto>>;

export const notificationDtoSchema = named(
  'NotificationDto',
  z.object({
    id: z.string(),
    title: z.string(),
    body: z.string(),
    createdAt: z.string(),
    readAt: z.string().optional(),
  }) satisfies z.ZodType<NotificationDto>,
);
export const notificationListSchema = named(
  'NotificationListDto',
  z.object({
    items: z.array(notificationDtoSchema),
    page: int(),
    limit: int(),
    total: int(),
    unread: int(),
  }) satisfies z.ZodType<NotificationListDto>,
);

export const adminCourseDtoSchema = named(
  'AdminCourseDto',
  z.object({
    ...courseDtoSchema.shape,
    id: z.string(),
    isActive: z.boolean(),
    sort: int(),
    examId: z.string().optional(),
    admissions: int(),
  }) satisfies z.ZodType<AdminCourseDto>,
);

export const adminExamDtoSchema = named(
  'AdminExamDto',
  z.object({
    id: z.string(),
    courseSlug: z.string(),
    courseName: z.string(),
    courseActive: z.boolean(),
    durationMin: int(),
    questionCount: int(),
    passPercent: int(),
    isActive: z.boolean(),
    activeQuestions: int(),
    totalQuestions: int(),
    attempts: int(),
  }) satisfies z.ZodType<AdminExamDto>,
);

export const adminQuestionDtoSchema = named(
  'AdminQuestionDto',
  z.object({
    id: z.string(),
    examId: z.string(),
    text: z.string(),
    textHi: z.string().optional(),
    options: z.array(z.string()).meta({ description: 'Exactly 4' }),
    correctIndex: int().meta({ description: '0..3' }),
    isActive: z.boolean(),
    used: int().meta({
      description:
        'Times drawn in an attempt (a used question can only be switched off)',
    }),
    createdAt: z.string(),
    updatedAt: z.string(),
  }) satisfies z.ZodType<AdminQuestionDto>,
);
export const adminQuestionPageSchema = pageOf(
  'AdminQuestionPage',
  adminQuestionDtoSchema,
) satisfies z.ZodType<Paginated<AdminQuestionDto>>;

export const questionImportResultSchema = named(
  'QuestionImportResultDto',
  z.object({
    dryRun: z.boolean(),
    rows: int().meta({ description: 'Data rows in the file' }),
    added: int(),
    skippedDuplicates: int(),
    preview: z.array(
      z.object({
        text: z.string(),
        options: z.array(z.string()),
        correctIndex: int(),
      }),
    ),
  }) satisfies z.ZodType<QuestionImportResultDto>,
);

export const adminJansevaServiceDtoSchema = named(
  'AdminJansevaServiceDto',
  z.object({
    ...jansevaServiceDtoSchema.shape,
    id: z.string(),
    nameHi: z.string().optional(),
    sort: int(),
    isActive: z.boolean(),
  }) satisfies z.ZodType<AdminJansevaServiceDto>,
);

export const adminStampTypeDtoSchema = named(
  'AdminStampTypeDto',
  z.object({
    ...stampTypeDtoSchema.shape,
    sort: int(),
    isActive: z.boolean(),
  }) satisfies z.ZodType<AdminStampTypeDto>,
);

export const adminGalleryImageDtoSchema = named(
  'AdminGalleryImageDto',
  z.object({
    ...galleryImageDtoSchema.shape,
    sort: int(),
    createdAt: z.string(),
  }) satisfies z.ZodType<AdminGalleryImageDto>,
);

export const contactSettingsDtoSchema = named(
  'ContactSettingsDto',
  z.object({
    phones: z.array(z.string()),
    whatsapp: z.string().meta({ description: '10 digits' }),
    address: z.object({
      line1: z.string(),
      town: z.string(),
      district: z.string(),
      state: z.string(),
      country: z.string(),
      pincode: z.string().optional(),
    }),
    hours: z.object({ short: z.string(), long: z.string() }),
  }) satisfies z.ZodType<ContactSettingsDto>,
);

export const adminSettingsDtoSchema = named(
  'AdminSettingsDto',
  z.object({
    bank: bankDetailsDtoSchema.optional(),
    contact: contactSettingsDtoSchema,
    updatedAt: z
      .record(z.string(), z.string())
      .meta({ description: 'Setting key → ISO time' }),
  }) satisfies z.ZodType<AdminSettingsDto>,
);

export const adminUserDtoSchema = named(
  'AdminUserDto',
  z.object({
    id: z.string(),
    email: z.string(),
    role: z.enum(['STAFF', 'ADMIN']),
    createdAt: z.string(),
    lastLoginAt: z.string().optional(),
    locked: z.boolean(),
    isMe: z.boolean(),
  }) satisfies z.ZodType<AdminUserDto>,
);

export const auditLogDtoSchema = named(
  'AuditLogDto',
  z.object({
    id: z.string(),
    action: z.string(),
    entity: z.string(),
    entityId: z.string().optional(),
    actorEmail: z.string().optional().meta({
      description: 'Absent for system jobs or a deleted user',
    }),
    meta: z.record(z.string(), z.unknown()).optional(),
    createdAt: z.string(),
  }) satisfies z.ZodType<AuditLogDto>,
);
export const auditLogPageSchema = pageOf(
  'AuditLogPage',
  auditLogDtoSchema,
) satisfies z.ZodType<Paginated<AuditLogDto>>;

export type HealthDto = z.infer<typeof healthSchema>;
export type CronResult = z.infer<typeof cronResultSchema>;
