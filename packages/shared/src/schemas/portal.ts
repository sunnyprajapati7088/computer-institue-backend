import { z } from "zod";
import { ADMISSION_STATUSES } from "../enums";
import { textBlock } from "./common";

/** Online admission (multipart: these + optional `signature` file). POST /api/v1/me/admissions */
export const admissionSchema = z.object({
  courseSlug: z.string().trim().min(1, "Select a course").max(80),
  qualification: textBlock("Highest qualification & details", 500),
});
export type AdmissionInput = z.input<typeof admissionSchema>;

/** POST /api/v1/admin/admissions/:id/approve */
export const reviewAdmissionSchema = z.object({
  remarks: z.string().trim().max(500).optional(),
});
export type ReviewAdmissionInput = z.input<typeof reviewAdmissionSchema>;

/** POST /api/v1/admin/admissions/:id/reject: the student sees the reason. */
export const rejectAdmissionSchema = z.object({
  remarks: z.string().trim().min(3, "Please give a reason").max(500),
});
export type RejectAdmissionInput = z.input<typeof rejectAdmissionSchema>;

/** GET /api/v1/admin/admissions query. */
export const adminAdmissionsQuerySchema = z.object({
  status: z.enum(ADMISSION_STATUSES).optional(),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminAdmissionsQuery = z.input<typeof adminAdmissionsQuerySchema>;

/** Autosave answers. PUT /api/v1/me/attempts/:id/answers */
export const saveAnswersSchema = z.object({
  answers: z
    .array(z.object({ questionId: z.string().min(1), selectedIndex: z.number().int().min(0).max(3).nullable() }))
    .max(200),
});
export type SaveAnswersInput = z.input<typeof saveAnswersSchema>;

/** POST /api/v1/admin/certificates/:id/revoke. The student sees the reason. */
export const revokeCertificateSchema = z.object({
  reason: z.string().trim().min(3, "Please give a reason").max(300),
});
export type RevokeCertificateInput = z.input<typeof revokeCertificateSchema>;
