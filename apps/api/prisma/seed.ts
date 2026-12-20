/**
 * `npm run db:seed` (prisma db seed → tsx prisma/seed.ts). Idempotent: safe to run again.
 *
 * Content rows (courses, Janseva services, stamp types, exams, settings) are created when missing
 * and never overwritten, so edits made later in the admin panel survive a re-seed.
 * The admin account is created or updated only when ADMIN_EMAIL and ADMIN_PASSWORD are set.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import {
  COURSES,
  EXAM_RULES,
  JANSEVA_GROUPS,
  SITE,
  STAMP_TYPES,
  fullAddress,
} from '@vc/shared';
import { z } from 'zod';
import { loadDotEnv } from '../src/config/load-dotenv.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { STARTER_QUESTIONS } from './seed-data/questions.js';

/** Questions per exam until the owner decides (PROJECT_PLAN.md §7, question 4). */
const DEFAULT_QUESTION_COUNT = 20;

loadDotEnv();
const env = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    ADMIN_EMAIL: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.email().optional(),
    ),
    ADMIN_PASSWORD: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(12).optional(),
    ),
  })
  .parse(process.env);

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: env.DATABASE_URL,
    options: '-c TimeZone=UTC', // see src/prisma/prisma.service.ts
  }),
});

async function seedCourses(): Promise<void> {
  for (const [i, c] of COURSES.entries()) {
    const course = await prisma.course.upsert({
      where: { slug: c.slug },
      update: {},
      create: {
        slug: c.slug,
        name: c.name,
        nameHi: c.nameHi,
        category: c.category,
        durationMonths: c.durationMonths,
        fee: c.fee,
        popular: c.popular,
        description: c.description,
        syllabus: c.syllabus,
        sort: (i + 1) * 10,
      },
    });
    await prisma.exam.upsert({
      where: { courseId: course.id },
      update: {},
      create: {
        courseId: course.id,
        durationMin: EXAM_RULES.durationMinutes,
        passPercent: EXAM_RULES.passPercent,
        questionCount: DEFAULT_QUESTION_COUNT,
      },
    });
  }
}

/**
 * Starter question bank (prisma/seed-data/questions.ts): inserted only into exams that have no questions
 * at all, so questions the owner adds, edits or deactivates are never touched. Returns how many exams got them.
 */
async function seedQuestions(): Promise<number> {
  let seeded = 0;
  for (const [slug, questions] of Object.entries(STARTER_QUESTIONS)) {
    const exam = await prisma.exam.findFirst({
      where: { course: { slug } },
      select: { id: true, _count: { select: { questions: true } } },
    });
    if (!exam || exam._count.questions > 0) continue;
    await prisma.question.createMany({
      data: questions.map((q) => ({
        examId: exam.id,
        text: q.text,
        options: q.options,
        correctIndex: q.correctIndex,
      })),
    });
    seeded++;
  }
  return seeded;
}

async function seedJanseva(): Promise<void> {
  let sort = 0;
  for (const group of JANSEVA_GROUPS) {
    for (const s of group.services) {
      sort += 10;
      await prisma.jansevaService.upsert({
        where: { slug: s.slug },
        update: {},
        create: {
          group: group.key,
          groupName: group.name,
          groupNameHi: group.nameHi,
          slug: s.slug,
          name: s.name,
          description: s.description,
          sort,
        },
      });
    }
  }
}

async function seedStampTypes(): Promise<void> {
  for (const [i, t] of STAMP_TYPES.entries()) {
    await prisma.stampType.upsert({
      where: { name: t.name },
      update: {},
      create: {
        name: t.name,
        size: t.size,
        price: t.price,
        description: t.description,
        sort: (i + 1) * 10,
      },
    });
  }
}

async function seedSettings(): Promise<void> {
  // Bank details for the admission form are added later by the owner (PROJECT_PLAN.md §7, question 5).
  const settings: Record<string, object | string> = {
    phones: [...SITE.phones],
    whatsapp: SITE.whatsapp,
    address: { ...SITE.address, full: fullAddress() },
    hours: { short: SITE.hours, long: SITE.hoursLong },
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.setting.upsert({
      where: { key },
      update: {},
      create: { key, value },
    });
  }
}

async function seedAdmin(): Promise<string> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD)
    return 'skipped (ADMIN_EMAIL / ADMIN_PASSWORD not set)';
  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, emailVerifiedAt: true },
  });
  await prisma.user.upsert({
    where: { email },
    // Login refuses unverified emails, so make sure the admin's counts as verified.
    update: {
      role: 'ADMIN',
      passwordHash,
      failedLogins: 0,
      lockedUntil: null,
      emailVerifiedAt: existing?.emailVerifiedAt ?? new Date(),
    },
    create: { email, role: 'ADMIN', passwordHash, emailVerifiedAt: new Date() },
  });
  return `${existing ? 'updated' : 'created'} ${email}`;
}

async function main(): Promise<void> {
  await seedCourses();
  const questionExams = await seedQuestions();
  await seedJanseva();
  await seedStampTypes();
  await seedSettings();
  const admin = await seedAdmin();
  const [courses, exams, questions, services, stamps, settings] =
    await Promise.all([
      prisma.course.count(),
      prisma.exam.count(),
      prisma.question.count(),
      prisma.jansevaService.count(),
      prisma.stampType.count(),
      prisma.setting.count(),
    ]);
  console.log(
    `Seed done: ${courses} courses, ${exams} exams, ${questions} questions (starter questions added to ${questionExams} exams), ${services} Janseva services, ${stamps} stamp types, ${settings} settings; admin ${admin}.`,
  );
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
