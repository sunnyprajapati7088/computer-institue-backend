export const ROLES = ["STUDENT", "STAFF", "ADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export type Gender = (typeof GENDERS)[number];

export const COURSE_CATEGORIES = ["BASIC", "CERTIFICATE", "DIPLOMA", "ACCOUNTING", "TYPING", "DESIGN", "PROGRAMMING"] as const;
export type CourseCategory = (typeof COURSE_CATEGORIES)[number];

export const COURSE_CATEGORY_LABEL: Record<CourseCategory, string> = {
  BASIC: "Basic",
  CERTIFICATE: "Certificate",
  DIPLOMA: "Diploma",
  ACCOUNTING: "Accounting",
  TYPING: "Typing",
  DESIGN: "Design",
  PROGRAMMING: "Programming",
};

export const ADMISSION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "COMPLETED"] as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[number];

export const ATTEMPT_STATUSES = ["IN_PROGRESS", "SUBMITTED", "EXPIRED"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const ENQUIRY_SUBJECTS = [
  "Computer Education / Courses",
  "Janseva Kendra Services",
  "Custom Stamp / Mohar",
  "Other Enquiry",
] as const;
export type EnquirySubject = (typeof ENQUIRY_SUBJECTS)[number];

/** Stable codes for enquiry subjects (DB enum keys). */
export const ENQUIRY_SUBJECT_CODES = {
  "Computer Education / Courses": "COURSES",
  "Janseva Kendra Services": "JANSEVA",
  "Custom Stamp / Mohar": "STAMP",
  "Other Enquiry": "OTHER",
} as const satisfies Record<EnquirySubject, string>;

export const ENQUIRY_STATUSES = ["NEW", "CONTACTED", "CLOSED"] as const;
export const STAMP_ORDER_STATUSES = ["NEW", "CONFIRMED", "READY", "DELIVERED", "CANCELLED"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export type StampOrderStatus = (typeof STAMP_ORDER_STATUSES)[number];

export const OTP_PURPOSES = ["REGISTER", "RESET_PASSWORD"] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

/** One-time codes (registration and password reset). */
export const OTP_RULES = {
  digits: 6,
  expiresMinutes: 10,
  maxAttempts: 5, // wrong guesses per code; then the code is dead and a new one is needed
  resendAfterSeconds: 60,
} as const;

/** Login protection: after this many wrong passwords in a row the account is locked for a while. */
export const LOGIN_RULES = { maxFailedLogins: 5, lockMinutes: 15 } as const;

/**
 * How the API sends email (env MAIL_DRIVER):
 * - outbox: kept in memory on the API machine, readable via GET /dev/outbox (local testing; refused in production)
 * - smtp:   Nodemailer over SMTP (e.g. Gmail app password). Blocked on Render's free plan.
 * - brevo:  Brevo HTTPS API (production on Render free).
 */
/** off = email switched off (production allowed): nothing is sent; registration and emailed codes are unavailable. */
export const MAIL_DRIVERS = ["outbox", "smtp", "brevo", "off"] as const;
export type MailDriver = (typeof MAIL_DRIVERS)[number];

/** Exam and certificate rules seen on the site123 site. */
export const EXAM_RULES = {
  durationMinutes: 15,
  passPercent: 40,
  certificateDelayDays: 7,
  /** Answers sent this many seconds after the deadline are still accepted (network delay). */
  graceSeconds: 15,
  /** The exam page autosaves at most this often (and on every change after a pause). */
  autosaveSeconds: 5,
} as const;

/** Grade bands (to be confirmed by the owner). */
export const GRADE_BANDS = [
  { min: 90, grade: "A+" },
  { min: 75, grade: "A" },
  { min: 60, grade: "B" },
  { min: 40, grade: "C" },
  { min: 0, grade: "F" },
] as const;

export const gradeFor = (percent: number): string =>
  GRADE_BANDS.find((b) => percent >= b.min)?.grade ?? "F";

export const UPLOAD_LIMITS = {
  maxBytes: 2 * 1024 * 1024,
  imageTypes: ["image/jpeg", "image/png", "image/webp"],
} as const;
