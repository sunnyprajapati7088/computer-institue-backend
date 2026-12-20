import type { AdmissionStatus, AttemptStatus, CourseCategory, EnquiryStatus, EnquirySubject, Role, StampOrderStatus } from "./enums";

/** All API routes live under this prefix. The web app proxies /api/* to the API (same origin). */
export const API_PREFIX = "/api/v1";

/** Every error response has this shape. `fields` maps form field → message for 422 errors. */
export interface ApiError {
  error: { code: ApiErrorCode; message: string; fields?: Record<string, string> };
}

export type ApiErrorCode =
  | "BAD_REQUEST" // 400 (malformed JSON etc.)
  | "VALIDATION_FAILED" // 422
  | "UNAUTHENTICATED" // 401
  | "FORBIDDEN" // 403
  | "NOT_FOUND" // 404
  | "CONFLICT" // 409
  | "RATE_LIMITED" // 429
  | "PAYLOAD_TOO_LARGE" // 413
  | "UNSUPPORTED_MEDIA" // 415
  | "CSRF_FAILED" // 403
  | "INTERNAL"; // 500

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface OkResponse {
  ok: true;
}

/** CSRF: double-submit cookie. GET /auth/csrf issues it; send it back in the header on POST/PUT/PATCH/DELETE. */
export const CSRF_COOKIE = "vc_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const SESSION_COOKIE = "vc_session";

/* ---------- DTOs returned by the API ---------- */

export interface CsrfDto {
  csrfToken: string;
}

export interface HealthDto {
  status: "ok";
  db: "ok" | "down";
  time: string;
  /** Random id of this API process. Tests compare it through the web proxy and directly. */
  instance: string;
  /** True when DATABASE_URL points at this machine. Tests that write data refuse to run unless true. */
  dbLocal: boolean;
  /** True when emails are only kept in the local outbox (MAIL_DRIVER=outbox). Write tests refuse to run unless true. */
  mailLocal?: boolean;
  /** True when uploads stay on this machine (in-memory storage), false when they go to Cloudinary. */
  filesLocal: boolean;
}

export interface CourseDto {
  slug: string;
  name: string;
  nameHi: string;
  category: CourseCategory;
  durationMonths: number;
  fee: number;
  popular: boolean;
  description: string;
  syllabus: string[];
}

export interface JansevaServiceDto {
  slug: string;
  group: string;
  groupName: string;
  groupNameHi: string;
  name: string;
  description: string;
}

export interface StampTypeDto {
  id: string;
  name: string;
  size: string;
  price: number;
  description: string;
}

export interface GalleryImageDto {
  id: string;
  url: string;
  caption: string;
  captionHi?: string;
}

/** POST /stamp-orders → 201. */
export interface StampOrderCreatedDto {
  orderNo: string; // e.g. VCS/STM/2026/0001
}

/** POST /enquiries → 201 OkResponse. GET /settings/public → only non-secret, display-safe settings. */
export type PublicSettingsDto = Record<string, string>;

/** Stamp order reference image: multipart field name. */
export const STAMP_ORDER_IMAGE_FIELD = "referenceImage";

/* ---------- Phase 2: accounts ---------- */

/** Multipart field name for the student photo (register and POST /me/photo). jpeg/png/webp ≤ UPLOAD_LIMITS. */
export const STUDENT_PHOTO_FIELD = "photo";

/**
 * POST /auth/register (multipart: registerSchema fields + `photo`) → 201.
 * Creates or replaces an UNVERIFIED account and emails a 6-digit code. 409 CONFLICT if the email already
 * belongs to a verified account. POST /auth/register/resend {email} → 200 RegisterStartedDto (429 before resendAfterSec).
 */
export interface RegisterStartedDto {
  email: string;
  expiresInSec: number;
  resendAfterSec: number;
}

/**
 * POST /auth/register/verify {email, code} → 200 MeDto + session cookie (Reg No is generated here).
 * POST /auth/login {userId, password, remember} → 200 MeDto + session cookie;
 *   401 UNAUTHENTICATED (same message for unknown user / wrong password / unverified email);
 *   429 RATE_LIMITED while the account is locked.
 * POST /auth/logout → 200 OkResponse (clears cookie).
 * POST /auth/password/forgot {email} → 200 OkResponse ALWAYS (never reveals whether the email exists).
 * POST /auth/password/verify {email, code} → 200 OkResponse | 422 (wrong/expired code, fields.code).
 * POST /auth/password/reset {email, code, password, confirmPassword} → 200 OkResponse; ends every session of that user.
 * GET  /auth/me → 200 MeDto | 401.
 */

/** GET /me/profile and PATCH /me/profile (body: updateProfileSchema) → 200 ProfileDto. */
export interface ProfileDto {
  regNo: string;
  email: string;
  fullName: string;
  fatherName: string;
  motherName?: string;
  dob: string; // YYYY-MM-DD
  gender: "MALE" | "FEMALE" | "OTHER";
  mobile: string;
  address: string;
  district: string;
  state: string;
  pincode: string;
  aadhaarMasked: string; // "XXXX XXXX 1234"; the full number is never returned
  photoUrl?: string;
  createdAt: string; // ISO
}

/** POST /me/photo (multipart `photo`) → 200. */
export interface PhotoDto {
  photoUrl: string;
}

/** GET /dev/outbox?to=<email> → 200 OutboxEmailDto[] (newest first). Exists only with MAIL_DRIVER=outbox outside production; 404 otherwise. */
export interface OutboxEmailDto {
  to: string;
  subject: string;
  text: string;
  createdAt: string;
  /** Phase 5: attachment metadata only (never the bytes). */
  attachments?: { filename: string; contentType: string; size: number }[];
}

export interface MeDto {
  id: string;
  email: string;
  role: Role;
  regNo?: string;
  fullName?: string;
  photoUrl?: string;
}

export interface DashboardDto {
  counts: { totalCourses: number; activeCourses: number; completedCourses: number; certificates: number };
  profile: {
    regNo: string;
    fullName: string;
    email: string;
    mobile: string;
    photoUrl?: string;
    aadhaarMasked: string; // e.g. "XXXX XXXX 1234"
  };
  latestAdmission?: AdmissionDto;
  /** Phase 6: my unread notifications. */
  unreadNotifications: number;
}

export interface AdmissionDto {
  id: string;
  admissionNo: string;
  courseSlug: string;
  courseName: string;
  status: AdmissionStatus;
  createdAt: string;
  remarks?: string;
  reviewedAt?: string;
}

// ---------- Phase 3: admissions ----------
//
// Student (session, role STUDENT; every query scoped to the current student; another student's id → 404, never 403):
//   POST /me/admissions            multipart: courseSlug, qualification, optional file `signature` (ADMISSION_SIGNATURE_FIELD,
//                                  jpeg/png/webp ≤ UPLOAD_LIMITS, checked by magic bytes, stored PRIVATE). CSRF. Rate limit 10/hour/user.
//                                  201 AdmissionDto (status PENDING, admissionNo VCS/ADM/<year>/0001 from IdGeneratorService).
//                                  404 NOT_FOUND unknown/inactive course · 409 CONFLICT a PENDING or APPROVED admission for that
//                                  course already exists (DB partial unique index, not only a pre-check) · 413/415 signature · 422.
//   GET  /me/admissions            200 AdmissionDto[] newest first.
//   GET  /me/admissions/:id        200 AdmissionDetailDto (data for the printable A4 form) · 404.
// Printable form: web page /dashboard/admission/:id/print (HTML + @page A4, browser Print / Save as PDF). No server PDF in
// Phase 3: Hindi text needs proper shaping, which the browser does and pdf-lib does not.
//
// Admin (session, role ADMIN or STAFF; others 403; CSRF on writes; every write → audit_logs):
//   GET  /admin/admissions?status=&q=&page=&limit=   200 Paginated<AdminAdmissionRowDto>, newest first; q matches
//                                  admissionNo, regNo, student name, email (case-insensitive).
//   GET  /admin/admissions/:id     200 AdmissionDetailDto · 404.
//   POST /admin/admissions/:id/approve  body reviewAdmissionSchema (remarks optional) → 200 AdmissionDto
//   POST /admin/admissions/:id/reject   body rejectAdmissionSchema (remarks required) → 200 AdmissionDto
//                                  Only PENDING can be decided: otherwise 409 CONFLICT. Concurrent decisions: exactly one wins
//                                  (conditional update WHERE status = PENDING). The student gets a notification row and an email
//                                  (mail failure is logged, not fatal).
//
// Dashboard counts from now on: totalCourses = admissions not REJECTED; activeCourses = APPROVED; completedCourses = COMPLETED.

/** Multipart field name for the optional signature on the admission form. */
export const ADMISSION_SIGNATURE_FIELD = "signature";

/** Bank details for fee payment printed on the admission form (settings key "bank"; absent until the owner adds it). */
export interface BankDetailsDto {
  accountName: string;
  bankName: string;
  accountNo: string;
  ifsc: string;
  branch?: string;
  upiId?: string;
}

export interface AdmissionDetailDto extends AdmissionDto {
  qualification: string;
  signatureUrl?: string; // short-lived signed URL
  student: {
    regNo: string;
    fullName: string;
    fatherName: string;
    motherName?: string;
    dob: string; // YYYY-MM-DD
    gender: string;
    mobile: string;
    email: string;
    address: string;
    district: string;
    state: string;
    pincode: string;
    aadhaarMasked: string;
    photoUrl?: string;
  };
  course: { slug: string; name: string; nameHi: string; durationMonths: number; fee: number };
  bank?: BankDetailsDto;
  /** Phase 4: the exam attempt for this admission, if any. */
  attempt?: AttemptSummaryDto;
  /** Phase 5: the certificate earned with that attempt, if any (student and admin views). */
  certificate?: CertificateDto;
}

export interface AdminAdmissionRowDto extends AdmissionDto {
  regNo: string;
  studentName: string;
  email: string;
  mobile: string;
}

export interface ExamQuestionDto {
  id: string;
  position: number;
  text: string;
  textHi?: string;
  options: string[];
  selectedIndex: number | null;
}

export interface AttemptDto {
  id: string;
  examId: string;
  courseName: string;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string; // server time; client shows countdown from serverNow
  serverNow: string;
  durationMin: number;
  /** IN_PROGRESS only; empty once the attempt is finished. Never includes the correct answer. */
  questions: ExamQuestionDto[];
  /** Set once SUBMITTED or EXPIRED. */
  result?: ResultDto;
}

export interface ResultDto {
  attemptId: string;
  courseSlug: string;
  courseName: string;
  score: number;
  total: number;
  percent: number; // 0–100, two decimals at most
  grade: string; // gradeFor(percent): A+ / A / B / C / F
  passed: boolean; // percent >= exam passPercent
  passPercent: number;
  status: AttemptStatus; // SUBMITTED or EXPIRED (time ran out; saved answers were marked)
  submittedAt: string; // for EXPIRED: the deadline
}

// ---------- Phase 4: exams & results ----------
//
// Student (session, role STUDENT; scoped to the current student; another student's attempt → 404, never 403):
//   GET  /me/exams                       200 ExamSummaryDto[]: one per admission of mine that is APPROVED or COMPLETED
//                                        whose exam is active or that already has an attempt (results stay visible).
//                                        Lazy-expires my overdue attempts first.
//   POST /me/exams/:examId/attempts      CSRF. Needs an APPROVED admission for the exam's course (else 403 FORBIDDEN with
//                                        message), an active exam with ≥ 1 active question (else 409).
//                                        No attempt yet → 201 AttemptDto: min(questionCount, active questions) questions
//                                        drawn at random (crypto RNG), random order, deadline = now + durationMin.
//                                        Attempt IN_PROGRESS and before the deadline → 200 with the same attempt
//                                        (refresh / second tab safe). Finished (or overdue → graded now) → 409 CONFLICT.
//                                        One attempt per admission is guaranteed by the DB (unique admission_id).
//   GET  /me/attempts/:id                200 AttemptDto. Overdue IN_PROGRESS attempts are graded on read (status EXPIRED).
//   PUT  /me/attempts/:id/answers        CSRF. Body saveAnswersSchema (partial; only questions of this attempt, else 422;
//                                        selectedIndex null clears). 200 { savedAt, serverNow }.
//                                        After the deadline (+ EXAM_RULES.graceSeconds) or once finished → 409 CONFLICT.
//   POST /me/attempts/:id/submit         CSRF. Optional body saveAnswersSchema (last answers; applied only before deadline
//                                        + grace). Marks on the server → 200 AttemptDto with result. Idempotent: a finished
//                                        attempt returns the same result again (never re-marked). Concurrent submits mark once.
//   GET  /me/results                     200 ResultDto[] newest first (finished attempts only).
//   Correct answers are never sent, not even after the exam (the question bank stays private).
//   Passing marks the admission COMPLETED (dashboard "completed courses"); failing leaves it APPROVED.
//   A notification row is created with the result. A pass also creates the certificate (Phase 5) in the same transaction.
//
// Admin (ADMIN or STAFF, CSRF, audit log):
//   AdmissionDetailDto.attempt is filled for admin and student detail views.
//   POST /admin/attempts/:id/reset       Deletes the attempt and its answers so the student can sit the exam again;
//                                        admission back to APPROVED if it was COMPLETED. 409 if a certificate exists.
//                                        200 OkResponse. Audit action "attempt.reset".

export type ExamState = "AVAILABLE" | "IN_PROGRESS" | "FINISHED" | "UNAVAILABLE";

export interface ExamSummaryDto {
  examId: string;
  admissionId: string;
  admissionNo: string;
  courseSlug: string;
  courseName: string;
  durationMin: number;
  questionCount: number; // questions the student will get (min of setting and active questions)
  passPercent: number;
  /** UNAVAILABLE: exam inactive or no questions yet. */
  state: ExamState;
  attemptId?: string;
  deadlineAt?: string; // IN_PROGRESS
  result?: ResultDto; // FINISHED
}

export interface SaveAnswersResultDto {
  savedAt: string;
  serverNow: string;
}

export interface AttemptSummaryDto {
  id: string;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string;
  score?: number;
  total: number;
  percent?: number;
  grade?: string;
  passed?: boolean;
  submittedAt?: string;
}

// ---------- Phase 5: certificates ----------
//
// Issue: a PASSED attempt creates exactly one certificate in the same transaction that marks it (unique attempt_id):
//   cert_no random "VCS-<IST year>-XXXXXX" (IdGeneratorService.withUniqueCertNo), marks "score/total", grade,
//   result_at = attempt submittedAt, available_at = result_at + EXAM_RULES.certificateDelayDays days.
//   The daily cron (POST /internal/cron) also creates any missing certificate for passed attempts (idempotent) and
//   notifies students whose certificate became available (in-app notification + email, once: ready_notified_at).
// Release is checked on read with the server clock: AVAILABLE when available_at <= now and not revoked.
//
// Student (session, role STUDENT; another student's certificate → 404, never 403):
//   GET  /me/certificates                200 CertificateDto[] newest first (PENDING, AVAILABLE and REVOKED).
//   GET  /me/certificates/:id            200 CertificateDetailDto when AVAILABLE. PENDING → 403 FORBIDDEN with message
//                                        "Your certificate will be available on <date>."; REVOKED → 403 with message.
//   GET  /me/certificates/:id/pdf        200 application/pdf (attachment; filename "<certNo>.pdf"), made on request
//                                        (pdf-lib + qrcode, never stored), Cache-Control no-store. Same 403 rules.
//                                        The QR encodes CertificateDetailDto.verifyUrl.
//                                        English-only PDF (the PDF fonts cannot draw Hindi): if a printed field has
//                                        characters the PDF font cannot draw → 409 CONFLICT "Please use Print / Save as
//                                        PDF on the certificate page." (the web page prints correctly in any script).
//   POST /me/certificates/:id/email      CSRF. Emails the PDF (attachment) to the student's own account email.
//                                        200 OkResponse. Same 403 rules; 409 as for /pdf; 3 per hour per student (429).
// Dashboard counts.certificates = my AVAILABLE certificates.
//
// Admin (ADMIN or STAFF, CSRF, audit log, notification to the student):
//   AdmissionDetailDto.certificate is filled when the admission's attempt has one.
//   POST /admin/certificates/:id/revoke  Body revokeCertificateSchema. 200 CertificateDto. Already revoked → 409.
//                                        Audit "certificate.revoke". Verify then answers REVOKED.
//   POST /admin/certificates/:id/restore 200 CertificateDto (revoked_at and reason cleared, same cert_no).
//                                        Not revoked → 409. Audit "certificate.restore".
//
// Public (no session, existing): GET /certificates/verify/:certNo → CertificateVerifyDto. Not yet available → NOT_FOUND.
// QR / link target: <first WEB_ORIGIN>/certificate-verification?id=<certNo> (the page checks it automatically).

export type CertificateStatus = "PENDING" | "AVAILABLE" | "REVOKED";

export interface CertificateDto {
  id: string;
  certNo: string;
  courseSlug: string;
  courseName: string;
  grade: string;
  marks: string; // "18/20"
  percent: number;
  resultAt: string;
  availableAt: string;
  /** Server-computed with the server clock. */
  status: CertificateStatus;
  /** Kept for older clients: status === "AVAILABLE". */
  available: boolean;
  revokedAt?: string;
  revokeReason?: string; // students see it too, so staff write it for the student
}

/** Everything printed on the certificate (AVAILABLE only). */
export interface CertificateDetailDto extends CertificateDto {
  student: { fullName: string; fatherName: string; regNo: string; photoUrl?: string };
  course: { slug: string; name: string; nameHi: string; durationMonths: number };
  /** Issue date printed on the certificate: issued_at ?? available_at, as YYYY-MM-DD (IST). */
  issuedOn: string;
  /** Absolute URL encoded in the QR code. */
  verifyUrl: string;
}

export type CertificateVerifyDto =
  | { status: "VALID"; certNo: string; studentName: string; courseName: string; grade: string; issuedOn: string }
  | { status: "REVOKED"; certNo: string }
  | { status: "NOT_FOUND" };

// ---------- Phase 6: admin panel ----------
//
// All /admin/* routes: session with role STAFF or ADMIN (students → 403), CSRF on every write, every write audited
// (action "<entity>.<verb>", e.g. "course.update"; meta never holds passwords, Aadhaar or message bodies).
// Unknown or malformed ids → 404 (never 500). Lists take ?page (≥1, default 1) & ?limit (1..100, default 20) and
// return Paginated<T>; ?q searches the obvious text fields (case-insensitive, trimmed, ≤ 80 chars).
// Content edits reach the public pages within about a minute (the website caches them for 60 s).
// Nothing is hard-deleted except gallery images, never-used questions and staff accounts; everything else is
// switched off with isActive = false (hidden from the public site and from new admissions / exams).
//
// ROLE MATRIX (ADMIN_ONLY below → STAFF gets 403):
//   STAFF + ADMIN: stats, admissions (Phase 3), students (read + unlock), results & attempt reset (Phase 4),
//                  certificates list + revoke/restore (Phase 5), enquiries, stamp orders, notifications (send),
//                  own account (GET /auth/me, POST /me/password works for staff too).
//   ADMIN_ONLY:    courses, exam settings, questions (+ CSV import/export), Janseva services, stamp types, gallery,
//                  settings, users (staff accounts), audit log, CSV exports of students and results.
//
// GET    /admin/stats                                 200 AdminStatsDto
// GET    /admin/students?q&page&limit                 200 Paginated<AdminStudentRowDto> (verified students; q: name,
//                                                     reg no, email, mobile). Newest first.
// GET    /admin/students/:id                          200 AdminStudentDetailDto (Aadhaar masked only; photo signed URL)
// POST   /admin/students/:id/unlock                   200 OkResponse: clears failed logins and lockout. Audit.
// GET    /admin/students/export.csv                   ADMIN_ONLY. text/csv (UTF-8 BOM) of AdminStudentRowDto fields.
// GET    /admin/results?courseSlug&status&passed&q&page&limit
//                                                     200 Paginated<AdminResultRowDto> (finished attempts, newest first;
//                                                     passed=true|false). q: name, reg no, admission no.
// GET    /admin/results/export.csv                    ADMIN_ONLY. Same filters, text/csv.
// GET    /admin/certificates?status&q&page&limit      200 Paginated<AdminCertificateRowDto>. q: cert no, name, reg no.
// GET    /admin/enquiries?status&q&page&limit         200 Paginated<AdminEnquiryDto> newest first.
// PATCH  /admin/enquiries/:id                         body updateEnquirySchema → 200 AdminEnquiryDto.
// GET    /admin/stamp-orders?status&q&page&limit      200 Paginated<AdminStampOrderDto> newest first.
// PATCH  /admin/stamp-orders/:id                      body updateStampOrderSchema → 200 AdminStampOrderDto.
//                                                     Status may only move along STAMP_ORDER_FLOW (else 409).
// POST   /admin/notifications                         body sendNotificationSchema → 201 { sent: number }.
//                                                     audience ALL = one row per verified student; STUDENT = one row.
// GET    /admin/notifications?page&limit              200 Paginated<AdminNotificationRowDto> (sent by staff, grouped by
//                                                     send: one row per send with recipient count).
// --- ADMIN_ONLY content ---
// GET    /admin/courses                               200 AdminCourseDto[] (all, by sort then name; includes inactive).
// POST   /admin/courses                               body courseSchema → 201 AdminCourseDto. Also creates its exam with
//                                                     EXAM_RULES defaults (inactive until it has questions is NOT
//                                                     required: the exam shows UNAVAILABLE while it has none).
//                                                     Duplicate slug → 409.
// PATCH  /admin/courses/:slug                         body courseUpdateSchema (all optional, slug not editable) → 200.
// GET    /admin/exams                                 200 AdminExamDto[] (one per course).
// PATCH  /admin/exams/:id                             body examSettingsSchema → 200 AdminExamDto. Affects new attempts
//                                                     only (running attempts keep their deadline; results keep the
//                                                     pass mark stored with them).
// GET    /admin/exams/:id/questions?q&active&page&limit
//                                                     200 Paginated<AdminQuestionDto> (includes correctIndex).
// POST   /admin/exams/:id/questions                   body questionSchema → 201 AdminQuestionDto.
// PATCH  /admin/questions/:id                         body questionUpdateSchema → 200 AdminQuestionDto (also isActive).
//                                                     Editing does not change attempts already marked.
// DELETE /admin/questions/:id                         200 OkResponse only if never used in an attempt; else 409
//                                                     "This question has been used in an exam; switch it off instead."
// POST   /admin/exams/:id/questions/import?dryRun=1   multipart field QUESTION_CSV_FIELD (text/csv, ≤ QUESTION_CSV
//                                                     limits). Columns QUESTION_CSV_COLUMNS (header row required;
//                                                     UTF-8, BOM allowed; correct = A-D). Validates EVERY row first:
//                                                     any error → 422 with fields { "row 3": "…" } (max 50 messages)
//                                                     and nothing saved. Rows whose text already exists in this exam
//                                                     (trimmed, case-insensitive) or repeat inside the file are skipped.
//                                                     dryRun=1 → 200 QuestionImportResultDto, nothing saved;
//                                                     without dryRun → 201 QuestionImportResultDto, all rows in ONE
//                                                     transaction. Audit "question.import" with counts.
// GET    /admin/exams/:id/questions/export.csv        text/csv in the same columns (round-trips with import).
// GET    /admin/janseva-services                      200 AdminJansevaServiceDto[] (all).
// POST   /admin/janseva-services                      body jansevaServiceSchema → 201. Duplicate slug → 409.
// PATCH  /admin/janseva-services/:id                  body jansevaServiceUpdateSchema → 200.
// GET    /admin/stamp-types                           200 AdminStampTypeDto[] (all).
// POST   /admin/stamp-types                           body stampTypeSchema → 201. Duplicate name → 409.
// PATCH  /admin/stamp-types/:id                       body stampTypeUpdateSchema → 200.
// GET    /admin/gallery                               200 AdminGalleryImageDto[] (by sort).
// POST   /admin/gallery                               multipart GALLERY_IMAGE_FIELD (jpeg/png/webp ≤ UPLOAD_LIMITS,
//                                                     checked by its bytes) + galleryImageSchema fields → 201.
// PATCH  /admin/gallery/:id                           body galleryImageUpdateSchema (caption, captionHi, sort) → 200.
// DELETE /admin/gallery/:id                           200 OkResponse. Removes the stored file too (permanent).
// GET    /admin/settings                              200 AdminSettingsDto.
// PUT    /admin/settings/bank                         body bankDetailsSchema → 200 AdminSettingsDto ("bank" setting
//                                                     used on the admission form). DELETE same path clears it.
// PUT    /admin/settings/contact                      body contactSettingsSchema → 200 AdminSettingsDto (phones,
//                                                     whatsapp, address, hours; shown by GET /settings/public).
// GET    /admin/users                                 200 AdminUserDto[] (STAFF and ADMIN accounts).
// POST   /admin/users                                 body createStaffSchema → 201 AdminUserDto (email verified,
//                                                     password set by the admin, shared with the person offline).
//                                                     Email already used → 409.
// PATCH  /admin/users/:id                             body updateStaffSchema (role and/or newPassword) → 200.
// DELETE /admin/users/:id                             200 OkResponse (sessions ended; audit rows keep "deleted user").
//   Users: you cannot change your own role or delete yourself (409), and the last ADMIN cannot be demoted or
//   deleted (409). A role change or password reset ends that user's sessions.
// GET    /admin/audit-logs?action&entity&actorId&from&to&page&limit
//                                                     200 Paginated<AuditLogDto> newest first.
//
// Student side (Phase 6):
//   GET  /me/notifications?page&limit                 200 Paginated<NotificationDto> newest first + unread count.
//   POST /me/notifications/read                       CSRF. body markNotificationsReadSchema (ids, or all) → 200
//                                                     OkResponse. Only my own rows.
//   DashboardDto.unreadNotifications: number.

export const STAMP_ORDER_FLOW: Record<StampOrderStatus, readonly StampOrderStatus[]> = {
  NEW: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["READY", "CANCELLED"],
  READY: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

export const QUESTION_CSV_FIELD = "file";
export const QUESTION_CSV_COLUMNS = ["text", "text_hi", "option_a", "option_b", "option_c", "option_d", "correct"] as const;
export const QUESTION_CSV_LIMITS = { maxBytes: 1024 * 1024, maxRows: 500 } as const;
export const GALLERY_IMAGE_FIELD = "image";

export interface AdminStatsDto {
  admissions: { pending: number; approved: number; completed: number; rejected: number };
  students: { total: number; newThisMonth: number };
  exams: { inProgress: number; finishedThisMonth: number; passedThisMonth: number };
  certificates: { pending: number; available: number; revoked: number };
  enquiries: { new: number };
  stampOrders: { open: number }; // NEW + CONFIRMED + READY
  content: { activeCourses: number; examsWithoutQuestions: number };
}

export interface AdminStudentRowDto {
  id: string;
  regNo: string;
  fullName: string;
  email: string;
  mobile: string;
  district: string;
  createdAt: string;
  admissions: number;
  locked: boolean;
}

export interface AdminStudentDetailDto extends AdminStudentRowDto {
  fatherName: string;
  motherName?: string;
  dob: string;
  gender: string;
  address: string;
  state: string;
  pincode: string;
  aadhaarMasked: string;
  photoUrl?: string;
  emailVerifiedAt?: string;
  admissionsList: AdmissionDto[];
  results: ResultDto[];
  certificates: CertificateDto[];
}

export interface AdminResultRowDto extends ResultDto {
  attemptId: string;
  admissionId: string;
  admissionNo: string;
  studentId: string;
  regNo: string;
  studentName: string;
}

export interface AdminCertificateRowDto extends CertificateDto {
  studentId: string;
  regNo: string;
  studentName: string;
  admissionId?: string;
}

export interface AdminEnquiryDto {
  id: string;
  name: string;
  phone: string;
  email: string;
  subject: EnquirySubject;
  message: string;
  status: EnquiryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AdminStampOrderDto {
  id: string;
  orderNo: string;
  customerName: string;
  mobile: string;
  email?: string;
  stampType: string;
  size?: string;
  quantity: number;
  requiredText: string;
  address: string;
  /** Short-lived signed URL of the private reference image, if one was uploaded. */
  referenceImageUrl?: string;
  status: StampOrderStatus;
  price?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminNotificationRowDto {
  title: string;
  body: string;
  audience: "ALL" | "STUDENT";
  /** For STUDENT sends. */
  studentName?: string;
  regNo?: string;
  recipients: number;
  sentAt: string;
}

export interface NotificationDto {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  readAt?: string;
}

export interface NotificationListDto extends Paginated<NotificationDto> {
  unread: number;
}

export interface AdminCourseDto extends CourseDto {
  id: string;
  isActive: boolean;
  sort: number;
  examId?: string;
  admissions: number;
}

export interface AdminExamDto {
  id: string;
  courseSlug: string;
  courseName: string;
  courseActive: boolean;
  durationMin: number;
  questionCount: number;
  passPercent: number;
  isActive: boolean;
  activeQuestions: number;
  totalQuestions: number;
  attempts: number;
}

export interface AdminQuestionDto {
  id: string;
  examId: string;
  text: string;
  textHi?: string;
  options: string[]; // exactly 4
  correctIndex: number; // 0..3
  isActive: boolean;
  /** Times drawn in an attempt (a used question can only be switched off, not deleted). */
  used: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionImportResultDto {
  dryRun: boolean;
  rows: number; // data rows in the file
  added: number; // would be added (dry run) / were added
  skippedDuplicates: number;
  /** First rows as they will be saved (max 5), for the preview. */
  preview: { text: string; options: string[]; correctIndex: number }[];
}

export interface AdminJansevaServiceDto extends JansevaServiceDto {
  id: string;
  nameHi?: string;
  sort: number;
  isActive: boolean;
}

export interface AdminStampTypeDto extends StampTypeDto {
  sort: number;
  isActive: boolean;
}

export interface AdminGalleryImageDto extends GalleryImageDto {
  sort: number;
  createdAt: string;
}

export interface ContactSettingsDto {
  phones: string[]; // 1..3 Indian mobiles (10 digits)
  whatsapp: string; // 10 digits
  address: { line1: string; town: string; district: string; state: string; country: string; pincode?: string };
  hours: { short: string; long: string };
}

export interface AdminSettingsDto {
  bank?: BankDetailsDto;
  contact: ContactSettingsDto;
  updatedAt: Record<string, string>; // setting key → ISO time
}

export interface AdminUserDto {
  id: string;
  email: string;
  role: "STAFF" | "ADMIN";
  createdAt: string;
  lastLoginAt?: string; // newest session start, if any
  locked: boolean;
  isMe: boolean;
}

export interface AuditLogDto {
  id: string;
  action: string;
  entity: string;
  entityId?: string;
  actorEmail?: string; // undefined for system/cron or a deleted user
  meta?: Record<string, unknown>;
  createdAt: string;
}
