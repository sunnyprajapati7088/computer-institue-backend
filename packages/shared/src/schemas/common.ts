import { z } from "zod";

const trimmed = (min: number, max: number, label: string) =>
  z.string().trim().min(min, `${label} is required`).max(max, `${label} must be at most ${max} characters`);

export const nameField = (label = "Name") => trimmed(2, 80, label);

/** Indian mobile: 10 digits starting 6-9. Accepts +91 / 0 prefixes and spaces, stores 10 digits. */
export const mobileField = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, "").replace(/^(\+91|91(?=\d{10}$)|0)/, ""))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"));

export const emailField = z.string().trim().toLowerCase().max(120).email("Enter a valid email address");

export const optionalEmailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(120)
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address")
  .optional();

export const pincodeField = z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a valid 6-digit PIN code");

/** 12 digits, not starting with 0 or 1. Spaces allowed in input. */
export const aadhaarField = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, ""))
  .pipe(z.string().regex(/^[2-9]\d{11}$/, "Enter a valid 12-digit Aadhaar number"));

export const passwordField = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters")
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/\d/, "Password must contain a number");

export const otpField = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code");

export const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date");

/** Honeypot: must be empty. Bots fill hidden fields. */
export const honeypotField = z.string().max(0).optional();

export const textBlock = (label: string, max: number, min = 1) =>
  z.string().trim().min(min, `${label} is required`).max(max, `${label} must be at most ${max} characters`);
