-- CreateEnum
CREATE TYPE "role" AS ENUM ('STUDENT', 'STAFF', 'ADMIN');

-- CreateEnum
CREATE TYPE "gender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- CreateEnum
CREATE TYPE "course_category" AS ENUM ('BASIC', 'CERTIFICATE', 'DIPLOMA', 'ACCOUNTING', 'TYPING', 'DESIGN', 'PROGRAMMING');

-- CreateEnum
CREATE TYPE "admission_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "attempt_status" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "otp_purpose" AS ENUM ('REGISTER', 'RESET_PASSWORD');

-- CreateEnum
CREATE TYPE "enquiry_subject" AS ENUM ('Computer Education / Courses', 'Janseva Kendra Services', 'Custom Stamp / Mohar', 'Other Enquiry');

-- CreateEnum
CREATE TYPE "enquiry_status" AS ENUM ('NEW', 'CONTACTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "stamp_order_status" AS ENUM ('NEW', 'CONFIRMED', 'READY', 'DELIVERED', 'CANCELLED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(120) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "role" NOT NULL DEFAULT 'STUDENT',
    "email_verified_at" TIMESTAMPTZ(3),
    "failed_logins" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "students" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reg_no" VARCHAR(16),
    "full_name" VARCHAR(80) NOT NULL,
    "father_name" VARCHAR(80) NOT NULL,
    "mother_name" VARCHAR(80),
    "dob" DATE NOT NULL,
    "gender" "gender" NOT NULL,
    "mobile" VARCHAR(10) NOT NULL,
    "address" VARCHAR(300) NOT NULL,
    "district" VARCHAR(60) NOT NULL,
    "state" VARCHAR(60) NOT NULL,
    "pincode" VARCHAR(6) NOT NULL,
    "aadhaar_enc" TEXT NOT NULL,
    "aadhaar_last4" CHAR(4) NOT NULL,
    "aadhaar_consent_at" TIMESTAMPTZ(3) NOT NULL,
    "photo_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_codes" (
    "id" UUID NOT NULL,
    "email" VARCHAR(120) NOT NULL,
    "purpose" "otp_purpose" NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "remember" BOOLEAN NOT NULL DEFAULT false,
    "ip" VARCHAR(64),
    "user_agent" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limits" (
    "key" VARCHAR(200) NOT NULL,
    "window_start" TIMESTAMPTZ(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("key","window_start")
);

-- CreateTable
CREATE TABLE "counters" (
    "key" VARCHAR(40) NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_hi" VARCHAR(120) NOT NULL,
    "category" "course_category" NOT NULL,
    "duration_months" INTEGER NOT NULL,
    "fee" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "syllabus" JSONB NOT NULL DEFAULT '[]',
    "popular" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admissions" (
    "id" UUID NOT NULL,
    "admission_no" VARCHAR(24) NOT NULL,
    "student_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "qualification" VARCHAR(500) NOT NULL,
    "signature_key" TEXT,
    "status" "admission_status" NOT NULL DEFAULT 'PENDING',
    "remarks" VARCHAR(500),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "admissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "duration_min" INTEGER NOT NULL DEFAULT 15,
    "question_count" INTEGER NOT NULL DEFAULT 20,
    "pass_percent" INTEGER NOT NULL DEFAULT 40,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "questions" (
    "id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "text_hi" VARCHAR(1000),
    "options" JSONB NOT NULL,
    "correct_index" SMALLINT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_attempts" (
    "id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadline_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "score" INTEGER,
    "total" INTEGER NOT NULL,
    "percent" DECIMAL(5,2),
    "grade" VARCHAR(4),
    "status" "attempt_status" NOT NULL DEFAULT 'IN_PROGRESS',

    CONSTRAINT "exam_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt_answers" (
    "attempt_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "selected_index" SMALLINT,

    CONSTRAINT "attempt_answers_pkey" PRIMARY KEY ("attempt_id","question_id")
);

-- CreateTable
CREATE TABLE "certificates" (
    "id" UUID NOT NULL,
    "cert_no" VARCHAR(16) NOT NULL,
    "attempt_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "marks" VARCHAR(16) NOT NULL,
    "grade" VARCHAR(4) NOT NULL,
    "result_at" TIMESTAMPTZ(3) NOT NULL,
    "available_at" TIMESTAMPTZ(3) NOT NULL,
    "issued_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" VARCHAR(300),
    "pdf_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enquiries" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "phone" VARCHAR(10) NOT NULL,
    "email" VARCHAR(120) NOT NULL,
    "subject" "enquiry_subject" NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "status" "enquiry_status" NOT NULL DEFAULT 'NEW',
    "ip_hash" CHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stamp_orders" (
    "id" UUID NOT NULL,
    "order_no" VARCHAR(24) NOT NULL,
    "customer_name" VARCHAR(80) NOT NULL,
    "mobile" VARCHAR(10) NOT NULL,
    "email" VARCHAR(120),
    "stamp_type" VARCHAR(80) NOT NULL,
    "size" VARCHAR(40),
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "required_text" VARCHAR(400) NOT NULL,
    "address" VARCHAR(300) NOT NULL,
    "reference_image_key" TEXT,
    "status" "stamp_order_status" NOT NULL DEFAULT 'NEW',
    "price" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stamp_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "janseva_services" (
    "id" UUID NOT NULL,
    "group" VARCHAR(40) NOT NULL,
    "group_name" VARCHAR(80) NOT NULL,
    "group_name_hi" VARCHAR(80) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_hi" VARCHAR(120),
    "description" VARCHAR(500) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "janseva_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stamp_types" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "size" VARCHAR(40) NOT NULL,
    "price" INTEGER NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stamp_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gallery_images" (
    "id" UUID NOT NULL,
    "image_key" TEXT NOT NULL,
    "caption" VARCHAR(200) NOT NULL,
    "caption_hi" VARCHAR(200),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gallery_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "student_id" UUID,
    "title" VARCHAR(150) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" VARCHAR(60) NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "action" VARCHAR(60) NOT NULL,
    "entity" VARCHAR(60) NOT NULL,
    "entity_id" VARCHAR(64),
    "meta" JSONB,
    "ip" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "students_user_id_key" ON "students"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "students_reg_no_key" ON "students"("reg_no");

-- CreateIndex
CREATE INDEX "students_mobile_idx" ON "students"("mobile");

-- CreateIndex
CREATE INDEX "otp_codes_email_purpose_idx" ON "otp_codes"("email", "purpose");

-- CreateIndex
CREATE INDEX "otp_codes_expires_at_idx" ON "otp_codes"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "rate_limits_window_start_idx" ON "rate_limits"("window_start");

-- CreateIndex
CREATE UNIQUE INDEX "courses_slug_key" ON "courses"("slug");

-- CreateIndex
CREATE INDEX "courses_is_active_sort_idx" ON "courses"("is_active", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "admissions_admission_no_key" ON "admissions"("admission_no");

-- CreateIndex
CREATE INDEX "admissions_student_id_status_idx" ON "admissions"("student_id", "status");

-- CreateIndex
CREATE INDEX "admissions_course_id_idx" ON "admissions"("course_id");

-- CreateIndex
CREATE INDEX "admissions_status_created_at_idx" ON "admissions"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "exams_course_id_key" ON "exams"("course_id");

-- CreateIndex
CREATE INDEX "questions_exam_id_is_active_idx" ON "questions"("exam_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "exam_attempts_admission_id_key" ON "exam_attempts"("admission_id");

-- CreateIndex
CREATE INDEX "exam_attempts_exam_id_idx" ON "exam_attempts"("exam_id");

-- CreateIndex
CREATE INDEX "exam_attempts_status_deadline_at_idx" ON "exam_attempts"("status", "deadline_at");

-- CreateIndex
CREATE UNIQUE INDEX "attempt_answers_attempt_id_position_key" ON "attempt_answers"("attempt_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_cert_no_key" ON "certificates"("cert_no");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_attempt_id_key" ON "certificates"("attempt_id");

-- CreateIndex
CREATE INDEX "certificates_student_id_idx" ON "certificates"("student_id");

-- CreateIndex
CREATE INDEX "enquiries_status_created_at_idx" ON "enquiries"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "stamp_orders_order_no_key" ON "stamp_orders"("order_no");

-- CreateIndex
CREATE INDEX "stamp_orders_status_created_at_idx" ON "stamp_orders"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "janseva_services_slug_key" ON "janseva_services"("slug");

-- CreateIndex
CREATE INDEX "janseva_services_is_active_sort_idx" ON "janseva_services"("is_active", "sort");

-- CreateIndex
CREATE UNIQUE INDEX "stamp_types_name_key" ON "stamp_types"("name");

-- CreateIndex
CREATE INDEX "stamp_types_is_active_sort_idx" ON "stamp_types"("is_active", "sort");

-- CreateIndex
CREATE INDEX "gallery_images_sort_idx" ON "gallery_images"("sort");

-- CreateIndex
CREATE INDEX "notifications_student_id_created_at_idx" ON "notifications"("student_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entity_id_idx" ON "audit_logs"("entity", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admissions" ADD CONSTRAINT "admissions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admissions" ADD CONSTRAINT "admissions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admissions" ADD CONSTRAINT "admissions_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "exam_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificates" ADD CONSTRAINT "certificates_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written constraints that Prisma schema language cannot express.
-- (Prisma ignores these when diffing; keep them in sync by hand.)
-- ---------------------------------------------------------------------------

-- A student may hold at most one PENDING or APPROVED admission per course.
CREATE UNIQUE INDEX "admissions_active_student_course_key"
  ON "admissions" ("student_id", "course_id")
  WHERE "status" IN ('PENDING', 'APPROVED');

ALTER TABLE "questions"
  ADD CONSTRAINT "questions_correct_index_check" CHECK ("correct_index" BETWEEN 0 AND 3),
  ADD CONSTRAINT "questions_options_check" CHECK (jsonb_typeof("options") = 'array' AND jsonb_array_length("options") = 4);

ALTER TABLE "attempt_answers"
  ADD CONSTRAINT "attempt_answers_selected_index_check" CHECK ("selected_index" IS NULL OR "selected_index" BETWEEN 0 AND 3);

ALTER TABLE "otp_codes"
  ADD CONSTRAINT "otp_codes_attempts_check" CHECK ("attempts" BETWEEN 0 AND 5);

ALTER TABLE "stamp_orders"
  ADD CONSTRAINT "stamp_orders_quantity_check" CHECK ("quantity" BETWEEN 1 AND 100);

ALTER TABLE "rate_limits"
  ADD CONSTRAINT "rate_limits_count_check" CHECK ("count" >= 0);

ALTER TABLE "exams"
  ADD CONSTRAINT "exams_pass_percent_check" CHECK ("pass_percent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "exams_duration_min_check" CHECK ("duration_min" > 0),
  ADD CONSTRAINT "exams_question_count_check" CHECK ("question_count" > 0);

ALTER TABLE "courses"
  ADD CONSTRAINT "courses_fee_check" CHECK ("fee" >= 0),
  ADD CONSTRAINT "courses_duration_months_check" CHECK ("duration_months" > 0);
