import { z } from "zod";
import { GENDERS } from "../enums";
import {
  aadhaarField,
  dateField,
  emailField,
  mobileField,
  nameField,
  otpField,
  passwordField,
  pincodeField,
  textBlock,
} from "./common";

/** Registration fields (multipart: these + required `photo` file). POST /api/v1/auth/register */
export const registerSchema = z
  .object({
    fullName: nameField("Full name"),
    fatherName: nameField("Father's name"),
    motherName: z.string().trim().max(80).optional(),
    dob: dateField,
    gender: z.enum(GENDERS, { message: "Select gender" }),
    mobile: mobileField,
    email: emailField,
    address: textBlock("Full address", 300),
    district: textBlock("District", 60),
    state: textBlock("State", 60),
    pincode: pincodeField,
    aadhaar: aadhaarField,
    aadhaarConsent: z.literal(true, { message: "Consent is required" }),
    password: passwordField,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });
export type RegisterInput = z.input<typeof registerSchema>;

/** POST /api/v1/auth/register/verify */
export const verifyEmailSchema = z.object({ email: emailField, code: otpField });

/** Login with email or Student Registration ID. POST /api/v1/auth/login */
export const loginSchema = z.object({
  userId: z.string().trim().min(3, "Enter your email or Registration ID").max(120),
  password: z.string().min(1, "Enter your password").max(72),
  remember: z.boolean().optional().default(false),
});
export type LoginInput = z.input<typeof loginSchema>;

/** Forgot password: 1) send code, 2) verify code, 3) set new password. */
export const forgotPasswordSchema = z.object({ email: emailField });
export const verifyResetCodeSchema = z.object({ email: emailField, code: otpField });
export const resetPasswordSchema = z
  .object({ email: emailField, code: otpField, password: passwordField, confirmPassword: z.string() })
  .refine((d) => d.password === d.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" });

/** PATCH /api/v1/me/profile (email, Aadhaar and Reg ID are not editable by the student). */
export const updateProfileSchema = z.object({
  fullName: nameField("Full name"),
  fatherName: nameField("Father's name"),
  motherName: z.string().trim().max(80).optional(),
  dob: dateField,
  gender: z.enum(GENDERS),
  mobile: mobileField,
  address: textBlock("Address", 300),
  district: textBlock("District", 60),
});

/** POST /api/v1/me/password */
export const changePasswordSchema = z
  .object({ current: z.string().min(1).max(72), next: passwordField, confirm: z.string() })
  .refine((d) => d.next === d.confirm, { path: ["confirm"], message: "Passwords do not match" });

/** Student Registration ID, e.g. VCS26-000123 */
export const REG_NO_PATTERN = /^VCS\d{2}-\d{6}$/;
