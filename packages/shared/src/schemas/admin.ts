import { z } from "zod";
import { COURSE_CATEGORIES, ENQUIRY_STATUSES, STAMP_ORDER_STATUSES } from "../enums";
import { emailField, mobileField } from "./common";

/* Phase 6: admin panel request bodies and queries. See the "Phase 6: admin panel" block in api.ts. */

const text = (label: string, min: number, max: number) =>
  z.string().trim().min(min, min <= 1 ? `${label} is required` : `${label} must be at least ${min} characters`).max(max, `${label} must be at most ${max} characters`);
const optText = (label: string, max: number) =>
  z.string().trim().max(max, `${label} must be at most ${max} characters`).optional().transform((v) => (v === "" ? undefined : v));
const sortField = z.coerce.number().int().min(0).max(9999);
const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lower-case letters, numbers and hyphens")
  .min(2)
  .max(80);

/** Common list query (page, limit, q). */
export const adminListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminListQuery = z.input<typeof adminListQuerySchema>;

export const adminResultsQuerySchema = adminListQuerySchema.extend({
  courseSlug: z.string().trim().max(80).optional(),
  status: z.enum(["SUBMITTED", "EXPIRED"]).optional(),
  passed: z.enum(["true", "false"]).optional(),
});
export const adminCertificatesQuerySchema = adminListQuerySchema.extend({
  status: z.enum(["PENDING", "AVAILABLE", "REVOKED"]).optional(),
});
export const adminEnquiriesQuerySchema = adminListQuerySchema.extend({ status: z.enum(ENQUIRY_STATUSES).optional() });
export const adminStampOrdersQuerySchema = adminListQuerySchema.extend({ status: z.enum(STAMP_ORDER_STATUSES).optional() });
export const adminQuestionsQuerySchema = adminListQuerySchema.extend({ active: z.enum(["true", "false"]).optional() });
export const auditLogQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  entity: z.string().trim().max(60).optional(),
  actorId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const updateEnquirySchema = z.object({ status: z.enum(ENQUIRY_STATUSES) });
export type UpdateEnquiryInput = z.input<typeof updateEnquirySchema>;

export const updateStampOrderSchema = z
  .object({
    status: z.enum(STAMP_ORDER_STATUSES).optional(),
    price: z.coerce.number().int().min(0).max(100000).nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.price !== undefined, "Nothing to update");
export type UpdateStampOrderInput = z.input<typeof updateStampOrderSchema>;

export const sendNotificationSchema = z
  .object({
    audience: z.enum(["ALL", "STUDENT"]),
    /** Reg No (e.g. VCS26-000123) when audience is STUDENT. */
    regNo: z.string().trim().toUpperCase().max(16).optional(),
    title: text("Title", 3, 150),
    body: text("Message", 3, 2000),
  })
  .refine((v) => v.audience === "ALL" || Boolean(v.regNo), { message: "Enter the student's Registration No", path: ["regNo"] });
export type SendNotificationInput = z.input<typeof sendNotificationSchema>;

export const markNotificationsReadSchema = z
  .object({ ids: z.array(z.uuid()).min(1).max(100).optional(), all: z.literal(true).optional() })
  .refine((v) => Boolean(v.ids) !== Boolean(v.all), "Send ids or all: true");

// Update schemas are built from the fields WITHOUT defaults: `.partial()` keeps `.default()`, which would make a
// PATCH silently reset fields the client did not send.
const courseFields = {
  name: text("Name", 2, 120),
  nameHi: text("Hindi name", 1, 120),
  category: z.enum(COURSE_CATEGORIES),
  durationMonths: z.coerce.number().int().min(1).max(60),
  fee: z.coerce.number().int().min(0).max(1_000_000),
  description: text("Description", 10, 2000),
  syllabus: z.array(z.string().trim().min(1).max(200)).max(40),
  popular: z.boolean(),
  isActive: z.boolean(),
  sort: sortField,
};
export const courseSchema = z.object({
  ...courseFields,
  slug: slugField,
  syllabus: courseFields.syllabus.default([]),
  popular: courseFields.popular.default(false),
  isActive: courseFields.isActive.default(true),
  sort: courseFields.sort.default(0),
});
export const courseUpdateSchema = z.object(courseFields).partial();
export type CourseInput = z.input<typeof courseSchema>;

export const examSettingsSchema = z
  .object({
    durationMin: z.coerce.number().int().min(1).max(180),
    questionCount: z.coerce.number().int().min(1).max(200),
    passPercent: z.coerce.number().int().min(1).max(100),
    isActive: z.boolean(),
  })
  .partial();
export type ExamSettingsInput = z.input<typeof examSettingsSchema>;

const optionsField = z
  .array(z.string().trim().min(1, "Option is required").max(300))
  .length(4, "Give exactly 4 options")
  .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === 4, "Options must be different");
const questionFields = {
  text: text("Question", 3, 1000),
  textHi: optText("Hindi question", 1000),
  options: optionsField,
  correctIndex: z.coerce.number().int().min(0).max(3),
  isActive: z.boolean(),
};
export const questionSchema = z.object({ ...questionFields, isActive: questionFields.isActive.default(true) });
export const questionUpdateSchema = z.object(questionFields).partial();
export type QuestionInput = z.input<typeof questionSchema>;

const jansevaFields = {
  group: z.string().trim().min(1).max(40),
  groupName: text("Group name", 2, 80),
  groupNameHi: text("Hindi group name", 1, 80),
  name: text("Name", 2, 120),
  nameHi: optText("Hindi name", 120),
  description: text("Description", 3, 500),
  sort: sortField,
  isActive: z.boolean(),
};
export const jansevaServiceSchema = z.object({
  ...jansevaFields,
  slug: slugField,
  sort: jansevaFields.sort.default(0),
  isActive: jansevaFields.isActive.default(true),
});
export const jansevaServiceUpdateSchema = z.object(jansevaFields).partial();

const stampTypeFields = {
  name: text("Name", 2, 80),
  size: text("Size", 1, 40),
  price: z.coerce.number().int().min(0).max(100000),
  description: text("Description", 3, 500),
  sort: sortField,
  isActive: z.boolean(),
};
export const stampTypeSchema = z.object({
  ...stampTypeFields,
  sort: stampTypeFields.sort.default(0),
  isActive: stampTypeFields.isActive.default(true),
});
export const stampTypeUpdateSchema = z.object(stampTypeFields).partial();

const galleryFields = { caption: text("Caption", 2, 200), captionHi: optText("Hindi caption", 200), sort: sortField };
export const galleryImageSchema = z.object({ ...galleryFields, sort: galleryFields.sort.default(0) });
export const galleryImageUpdateSchema = z.object(galleryFields).partial();

export const bankDetailsSchema = z.object({
  accountName: text("Account name", 2, 120),
  bankName: text("Bank name", 2, 120),
  accountNo: z.string().trim().regex(/^\d{6,18}$/, "Enter 6 to 18 digits"),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter a valid IFSC code"),
  branch: optText("Branch", 120),
  upiId: z
    .string()
    .trim()
    .max(80)
    .refine((v) => v === "" || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(v), "Enter a valid UPI ID")
    .optional()
    .transform((v) => (v === "" ? undefined : v)),
});
export type BankDetailsInput = z.input<typeof bankDetailsSchema>;

export const contactSettingsSchema = z.object({
  phones: z.array(mobileField).min(1, "Give at least one phone number").max(3),
  whatsapp: mobileField,
  address: z.object({
    line1: text("Address", 3, 200),
    town: text("Town", 2, 60),
    district: text("District", 2, 60),
    state: text("State", 2, 60),
    country: text("Country", 2, 60).default("India"),
    pincode: z
      .string()
      .trim()
      .refine((v) => v === "" || /^[1-9]\d{5}$/.test(v), "Enter a valid 6-digit PIN code")
      .optional()
      .transform((v) => (v === "" ? undefined : v)),
  }),
  hours: z.object({ short: text("Short hours", 3, 80), long: text("Opening hours", 3, 160) }),
});
export type ContactSettingsInput = z.input<typeof contactSettingsSchema>;

/** Staff passwords follow the admin rule (≥ 12 characters). */
const staffPassword = z.string().min(12, "Use at least 12 characters").max(128);
export const createStaffSchema = z.object({
  email: emailField,
  role: z.enum(["STAFF", "ADMIN"]),
  password: staffPassword,
});
export const updateStaffSchema = z
  .object({ role: z.enum(["STAFF", "ADMIN"]).optional(), newPassword: staffPassword.optional() })
  .refine((v) => v.role !== undefined || v.newPassword !== undefined, "Nothing to update");
export type CreateStaffInput = z.input<typeof createStaffSchema>;
