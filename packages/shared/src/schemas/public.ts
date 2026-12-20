import { z } from "zod";
import { ENQUIRY_SUBJECTS } from "../enums";
import { emailField, honeypotField, mobileField, nameField, optionalEmailField, textBlock } from "./common";

/** Contact page enquiry form. POST /api/v1/enquiries */
export const enquirySchema = z.object({
  name: nameField("Full name"),
  phone: mobileField,
  email: emailField,
  subject: z.enum(ENQUIRY_SUBJECTS, { message: "Select a service" }),
  message: textBlock("Message", 1000),
  website: honeypotField,
});
export type EnquiryInput = z.input<typeof enquirySchema>;
export type Enquiry = z.output<typeof enquirySchema>;

/** Stamp order form (multipart: fields + optional referenceImage file). POST /api/v1/stamp-orders */
export const stampOrderSchema = z.object({
  customerName: nameField("Customer name"),
  mobile: mobileField,
  email: optionalEmailField,
  stampType: textBlock("Stamp type", 80),
  size: z.string().trim().max(40).optional(),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1").max(100, "Quantity must be at most 100"),
  requiredText: textBlock("Text on stamp", 400),
  address: textBlock("Delivery address", 300),
  website: honeypotField,
});
export type StampOrderInput = z.input<typeof stampOrderSchema>;
export type StampOrder = z.output<typeof stampOrderSchema>;

/** Certificate ID format, e.g. VCS-2026-7K3QX9 (alphabet 2-9 and A-Z without I, L, O). */
export const certificateNoSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^VCS-\d{4}-[2-9A-HJKMNP-Z]{6}$/, "Enter a Certificate ID like VCS-2026-XXXXXX");
