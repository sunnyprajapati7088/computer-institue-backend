import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COURSES, JANSEVA_GROUPS, STAMP_TYPES, enquirySchema, registerSchema, loginSchema,
  stampOrderSchema, certificateNoSchema, gradeFor, mobileField,
} from "../index";

test("seed data matches the site123 site", () => {
  assert.equal(COURSES.length, 13);
  assert.equal(new Set(COURSES.map((c) => c.slug)).size, 13);
  assert.equal(STAMP_TYPES.length, 10);
  assert.equal(JANSEVA_GROUPS.flatMap((g) => g.services).length, 26);
});

test("mobile normalises +91 / 0 prefixes", () => {
  assert.equal(mobileField.parse("+91 90845 69937"), "9084569937");
  assert.equal(mobileField.parse("09084569937"), "9084569937");
  assert.equal(mobileField.safeParse("1234567890").success, false);
});

test("enquiry: valid, honeypot, bad subject", () => {
  const ok = { name: "Ram", phone: "9084569937", email: "a@b.in", subject: "Other Enquiry", message: "Hi" };
  assert.equal(enquirySchema.safeParse(ok).success, true);
  assert.equal(enquirySchema.safeParse({ ...ok, website: "spam" }).success, false);
  assert.equal(enquirySchema.safeParse({ ...ok, subject: "X" }).success, false);
  assert.equal(enquirySchema.safeParse({ ...ok, message: "x".repeat(1001) }).success, false);
});

test("register: passwords must match and consent required", () => {
  const base = {
    fullName: "Ram Kumar", fatherName: "Shyam Kumar", dob: "2005-01-31", gender: "MALE", mobile: "9876543210",
    email: "Ram@Example.com", address: "Palanpur Road", district: "Bijnor", state: "Uttar Pradesh", pincode: "246746",
    aadhaar: "2345 6789 0123", aadhaarConsent: true, password: "secret123", confirmPassword: "secret123",
  };
  const r = registerSchema.parse(base);
  assert.equal(r.email, "ram@example.com");
  assert.equal(r.aadhaar, "234567890123");
  assert.equal(registerSchema.safeParse({ ...base, confirmPassword: "nope1234" }).success, false);
  assert.equal(registerSchema.safeParse({ ...base, aadhaarConsent: false }).success, false);
});

test("login, stamp order, certificate no, grades", () => {
  assert.equal(loginSchema.parse({ userId: "VCS26-000001", password: "x" }).remember, false);
  assert.equal(stampOrderSchema.safeParse({ customerName: "Ram", mobile: "9876543210", stampType: "Round Stamp", quantity: "2", requiredText: "ABC", address: "Seohara" }).success, true);
  assert.equal(certificateNoSchema.parse("vcs-2026-ab32cd"), "VCS-2026-AB32CD");
  assert.equal(gradeFor(95), "A+");
  assert.equal(gradeFor(40), "C");
  assert.equal(gradeFor(39.9), "F");
});
