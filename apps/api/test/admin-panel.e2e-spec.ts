import type {
  AdminCourseDto,
  AdminExamDto,
  AdminGalleryImageDto,
  AdminJansevaServiceDto,
  AdminNotificationRowDto,
  AdminQuestionDto,
  AdminResultRowDto,
  AdminSettingsDto,
  AdminStampOrderDto,
  AdminStampTypeDto,
  AdminStatsDto,
  AdminStudentDetailDto,
  AdminStudentRowDto,
  AdminUserDto,
  ApiError,
  AuditLogDto,
  DashboardDto,
  NotificationListDto,
  Paginated,
  PublicSettingsDto,
  QuestionImportResultDto,
} from '@vc/shared';
import { EXAM_RULES, QUESTION_CSV_COLUMNS } from '@vc/shared';
import type request from 'supertest';
import { FileStorage } from '../src/modules/files/file-storage.js';
import { InMemoryFileStorage } from '../src/modules/files/in-memory-file-storage.js';
import { ADMIN_MESSAGES } from '../src/modules/admin/admin-rules.js';
import {
  MISSING_ID,
  PNG_1PX,
  createHarness,
  type Account,
  type Harness,
} from './admin-helpers.js';

/**
 * Phase 6 admin panel flows against the LOCAL database. Every row this suite creates carries RUN in a
 * slug, name, email or number and is removed in afterAll; the contact/bank settings are restored.
 */
const RUN = `e2eadp${Date.now().toString(36)}`;
const HEADER = QUESTION_CSV_COLUMNS.join(',');

const csvText = (res: request.Response): string =>
  Buffer.isBuffer(res.body) ? (res.body as Buffer).toString('utf8') : res.text;

describe('Phase 6 admin panel (e2e, local Postgres)', () => {
  let h: Harness;
  let admin: Account;
  let staff: Account;
  let s1: Account;
  let s2: Account;
  let storage: InMemoryFileStorage;
  let savedSettings: { key: string; value: unknown }[];
  let course: AdminCourseDto;
  let examId: string;

  beforeAll(async () => {
    h = await createHarness(RUN);
    storage = h.app.get(FileStorage) as InMemoryFileStorage;
    expect(storage).toBeInstanceOf(InMemoryFileStorage);
    savedSettings = await h.prisma.setting.findMany({
      where: {
        key: { in: ['bank', 'phones', 'whatsapp', 'address', 'hours'] },
      },
      select: { key: true, value: true },
    });
    admin = await h.account('admin', 'ADMIN');
    staff = await h.account('staff', 'STAFF');
    s1 = await h.account('s1');
    s2 = await h.account('s2');
  });

  afterAll(async () => {
    const p = h.prisma;
    await h.cleanupAccounts();
    // The ALL send also reached other verified students of the local database.
    await p.notification.deleteMany({ where: { title: { startsWith: RUN } } });
    const courses = await p.course.findMany({
      where: { slug: { startsWith: RUN } },
      select: { id: true, exam: { select: { id: true } } },
    });
    const examIds = courses.flatMap((c) => (c.exam ? [c.exam.id] : []));
    await p.examAttempt.deleteMany({ where: { examId: { in: examIds } } });
    await p.course.deleteMany({ where: { slug: { startsWith: RUN } } });
    await p.jansevaService.deleteMany({ where: { slug: { startsWith: RUN } } });
    await p.stampType.deleteMany({ where: { name: { startsWith: RUN } } });
    await p.stampOrder.deleteMany({
      where: { orderNo: { startsWith: 'E2E/' } },
    });
    await p.enquiry.deleteMany({ where: { name: { startsWith: RUN } } });
    await p.galleryImage.deleteMany({
      where: { caption: { startsWith: RUN } },
    });
    // Settings back to what they were before the suite.
    await p.setting.deleteMany({
      where: {
        key: { in: ['bank', 'phones', 'whatsapp', 'address', 'hours'] },
      },
    });
    for (const s of savedSettings)
      await p.setting.create({
        data: { key: s.key, value: s.value as object },
      });
    await h.app.close();
  });

  const audits = (action: string, entityId?: string) =>
    h.prisma.auditLog.findMany({
      where: {
        action,
        ...(entityId ? { entityId } : {}),
        actorId: admin.userId,
      },
    });

  // ---------- courses, exams, questions ----------

  it('creates a course with its exam (EXAM_RULES defaults); duplicate slug → 409', async () => {
    const body = {
      slug: `${RUN}-course`,
      name: 'E2E Admin Course',
      nameHi: 'ई2ई कोर्स',
      category: 'BASIC',
      durationMonths: 3,
      fee: 1200,
      description: 'A course made by the admin e2e test.',
      syllabus: ['One', 'Two'],
      isActive: false,
      sort: 7,
    };
    course = (
      await h.post('/admin/courses', admin.token).send(body).expect(201)
    ).body as AdminCourseDto;
    expect(course).toMatchObject({
      slug: body.slug,
      isActive: false,
      sort: 7,
      admissions: 0,
    });
    expect(course.examId).toBeTruthy();
    examId = course.examId!;
    const dup = await h
      .post('/admin/courses', admin.token)
      .send(body)
      .expect(409);
    h.expectError(dup, 'CONFLICT', ADMIN_MESSAGES.courseSlugTaken);
    await h
      .post('/admin/courses', admin.token)
      .send({ ...body, slug: 'Bad Slug' })
      .expect(422);

    const exams = (await h.get('/admin/exams', admin.token).expect(200))
      .body as AdminExamDto[];
    expect(exams.find((e) => e.id === examId)).toMatchObject({
      courseSlug: body.slug,
      durationMin: EXAM_RULES.durationMinutes,
      passPercent: EXAM_RULES.passPercent,
      totalQuestions: 0,
      activeQuestions: 0,
    });
    expect((await audits('course.create', course.id)).length).toBe(1);
  });

  it('PATCH course changes only the fields sent (defaults of the partial schema are not applied)', async () => {
    const res = (
      await h
        .patch(`/admin/courses/${course.slug}`, admin.token)
        .send({ fee: 1500 })
        .expect(200)
    ).body as AdminCourseDto;
    expect(res).toMatchObject({
      fee: 1500,
      isActive: false,
      sort: 7,
      syllabus: ['One', 'Two'],
    });
    await h
      .patch('/admin/courses/no-such-course', admin.token)
      .send({ fee: 1 })
      .expect(404);
    const [row] = await audits('course.update', course.id);
    expect(row!.meta).toEqual({ slug: course.slug, fields: ['fee'] });
  });

  it('PATCH exam settings; unknown or malformed exam id → 404', async () => {
    const res = (
      await h
        .patch(`/admin/exams/${examId}`, admin.token)
        .send({ durationMin: 20, questionCount: 3 })
        .expect(200)
    ).body as AdminExamDto;
    expect(res).toMatchObject({ durationMin: 20, questionCount: 3 });
    await h
      .patch(`/admin/exams/${MISSING_ID}`, admin.token)
      .send({ durationMin: 20 })
      .expect(404);
    await h
      .patch('/admin/exams/not-a-uuid', admin.token)
      .send({ durationMin: 20 })
      .expect(404);
    await h
      .patch(`/admin/exams/${examId}`, admin.token)
      .send({ durationMin: 0 })
      .expect(422);
  });

  let q1: AdminQuestionDto;
  it('question CRUD: create, patch (only sent fields), list with filters', async () => {
    q1 = (
      await h
        .post(`/admin/exams/${examId}/questions`, admin.token)
        .send({
          text: 'What is RAM?',
          textHi: 'राम क्या है?',
          options: ['Memory', 'Disk', 'CPU', 'Mouse'],
          correctIndex: 0,
        })
        .expect(201)
    ).body as AdminQuestionDto;
    expect(q1).toMatchObject({
      examId,
      correctIndex: 0,
      isActive: true,
      used: 0,
    });
    await h
      .post(`/admin/exams/${examId}/questions`, admin.token)
      .send({ text: 'Bad?', options: ['a', 'a', 'b', 'c'], correctIndex: 0 })
      .expect(422);
    await h
      .patch(`/admin/questions/${q1.id}`, admin.token)
      .send({ isActive: false })
      .expect(200);
    const patched = (
      await h
        .patch(`/admin/questions/${q1.id}`, admin.token)
        .send({ correctIndex: 1 })
        .expect(200)
    ).body as AdminQuestionDto;
    expect(patched).toMatchObject({
      isActive: false,
      correctIndex: 1,
      textHi: 'राम क्या है?',
    });
    const cleared = (
      await h
        .patch(`/admin/questions/${q1.id}`, admin.token)
        .send({ textHi: '', isActive: true })
        .expect(200)
    ).body as AdminQuestionDto;
    expect(cleared.textHi).toBeUndefined();
    const list = (
      await h
        .get(`/admin/exams/${examId}/questions?active=true&q=ram`, admin.token)
        .expect(200)
    ).body as Paginated<AdminQuestionDto>;
    expect(list.total).toBe(1);
    expect(list.items[0]!.id).toBe(q1.id);
    await h
      .get(`/admin/exams/${MISSING_ID}/questions`, admin.token)
      .expect(404);
  });

  const upload = (csv: string | Buffer, dryRun: boolean) =>
    h
      .post(
        `/admin/exams/${examId}/questions/import${dryRun ? '?dryRun=1' : ''}`,
        admin.token,
      )
      .attach('file', Buffer.isBuffer(csv) ? csv : Buffer.from(csv, 'utf8'), {
        filename: 'q.csv',
        contentType: 'text/csv',
      });

  it('CSV import: dry run saves nothing; commit adds rows in one go; duplicates skipped', async () => {
    const csv =
      `﻿${HEADER}\r\n` +
      'what is ram?,,a,b,c,d,A\r\n' + // already in the exam (case-insensitive)
      '"Which key, usually, saves?",सेव,Ctrl+S,Ctrl+P,Alt+F4,Esc,a\r\n' +
      '"Multi\nline question?",,1,2,3,4,B\r\n' +
      'Which key  saves? dup,,w,x,y,z,C\r\n' +
      'WHICH KEY  SAVES? DUP,,w,x,y,z,C\r\n'; // repeats the previous row
    const before = await h.prisma.question.count({ where: { examId } });
    const dry = (await upload(csv, true).expect(200))
      .body as QuestionImportResultDto;
    expect(dry).toMatchObject({
      dryRun: true,
      rows: 5,
      added: 3,
      skippedDuplicates: 2,
    });
    expect(dry.preview[0]).toEqual({
      text: 'Which key, usually, saves?',
      options: ['Ctrl+S', 'Ctrl+P', 'Alt+F4', 'Esc'],
      correctIndex: 0,
    });
    expect(await h.prisma.question.count({ where: { examId } })).toBe(before);

    const done = (await upload(csv, false).expect(201))
      .body as QuestionImportResultDto;
    expect(done).toMatchObject({
      dryRun: false,
      rows: 5,
      added: 3,
      skippedDuplicates: 2,
    });
    expect(await h.prisma.question.count({ where: { examId } })).toBe(
      before + 3,
    );
    const again = (await upload(csv, false).expect(201))
      .body as QuestionImportResultDto;
    expect(again).toMatchObject({ added: 0, skippedDuplicates: 5 });
    const [log] = await audits('question.import', examId);
    expect(log!.meta).toMatchObject({
      rows: 5,
      added: 3,
      skippedDuplicates: 2,
    });
  });

  it('CSV import: any bad row → 422 with "row N" fields and nothing saved; bad files → 415/422', async () => {
    const before = await h.prisma.question.count({ where: { examId } });
    const bad = `${HEADER}\nGood new question?,,a,b,c,d,A\nBad letter?,,a,b,c,d,Q\nNo,,a,b,c,d,A\n`;
    const res = await upload(bad, false).expect(422);
    const body = res.body as ApiError;
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.fields).toEqual({
      'row 3': 'correct: Use A, B, C or D.',
      'row 4': 'text: Question must be at least 3 characters',
    });
    expect(await h.prisma.question.count({ where: { examId } })).toBe(before);
    expect(
      (await upload('text,foo\nx,y', true).expect(422)).body.error.fields,
    ).toHaveProperty('file');
    await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), true).expect(
      415,
    );
    await h
      .post(`/admin/exams/${examId}/questions/import`, admin.token)
      .send({})
      .expect(422);
  });

  it('CSV export: headers, BOM, formula guard, and it round-trips with import', async () => {
    await h
      .post(`/admin/exams/${examId}/questions`, admin.token)
      .send({
        text: '=1+1 is how much?',
        options: ['2', '-3', '+4', '@5'],
        correctIndex: 0,
      })
      .expect(201);
    const res = await h
      .get(`/admin/exams/${examId}/questions/export.csv`, admin.token)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(
        `^attachment; filename="questions-${course.slug}-\\d{4}-\\d{2}-\\d{2}\\.csv"$`,
      ),
    );
    const text = csvText(res);
    expect(text.startsWith(`﻿${HEADER}\r\n`)).toBe(true);
    expect(text).toContain("'=1+1 is how much?,,2,'-3,'+4,'@5,A");
    expect(text).toContain('"Multi\nline question?"');
    // Re-importing the export finds every row already there.
    const total = await h.prisma.question.count({ where: { examId } });
    const back = (await upload(res.body as Buffer, true).expect(200))
      .body as QuestionImportResultDto;
    expect(back).toMatchObject({
      rows: total,
      added: 0,
      skippedDuplicates: total,
    });
    await h
      .get(`/admin/exams/${MISSING_ID}/questions/export.csv`, admin.token)
      .expect(404);
  });

  let attemptAdmissionNo: string;
  it('DELETE question: never used → 200; used in an attempt → 409 with the contract message', async () => {
    const fresh = (
      await h
        .post(`/admin/exams/${examId}/questions`, admin.token)
        .send({
          text: 'Delete me please?',
          options: ['a', 'b', 'c', 'd'],
          correctIndex: 0,
        })
        .expect(201)
    ).body as AdminQuestionDto;
    await h.del(`/admin/questions/${fresh.id}`, admin.token).expect(200);
    await h.del(`/admin/questions/${fresh.id}`, admin.token).expect(404);
    expect((await audits('question.delete', fresh.id)).length).toBe(1);

    // A finished attempt by s1 that drew q1 (passed: 1/1 at pass mark 40).
    attemptAdmissionNo = `E2E/${RUN.slice(-8)}/1`;
    const adm = await h.prisma.admission.create({
      data: {
        admissionNo: attemptAdmissionNo,
        studentId: s1.studentId!,
        courseId: course.id,
        qualification: '12th',
        status: 'COMPLETED',
      },
    });
    const now = new Date();
    await h.prisma.examAttempt.create({
      data: {
        admissionId: adm.id,
        examId,
        startedAt: new Date(now.getTime() - 60_000),
        deadlineAt: new Date(now.getTime() + 60_000),
        submittedAt: now,
        score: 1,
        total: 1,
        percent: 100,
        grade: 'A+',
        passPercent: 40,
        status: 'SUBMITTED',
        answers: {
          create: [{ questionId: q1.id, position: 1, selectedIndex: 1 }],
        },
      },
    });
    const used = await h
      .del(`/admin/questions/${q1.id}`, admin.token)
      .expect(409);
    h.expectError(
      used,
      'CONFLICT',
      'This question has been used in an exam; switch it off instead.',
    );
    const list = (
      await h
        .get(`/admin/exams/${examId}/questions?q=ram`, admin.token)
        .expect(200)
    ).body as Paginated<AdminQuestionDto>;
    expect(list.items[0]!.used).toBe(1);
  });

  // ---------- people ----------

  it('results list (filters) and ADMIN_ONLY CSV export', async () => {
    const page = (
      await h
        .get(
          `/admin/results?q=${encodeURIComponent(attemptAdmissionNo)}&passed=true&courseSlug=${course.slug}`,
          staff.token,
        )
        .expect(200)
    ).body as Paginated<AdminResultRowDto>;
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      admissionNo: attemptAdmissionNo,
      regNo: s1.regNo,
      studentId: s1.studentId,
      score: 1,
      passed: true,
      status: 'SUBMITTED',
    });
    const failed = (
      await h
        .get(
          `/admin/results?q=${encodeURIComponent(attemptAdmissionNo)}&passed=false`,
          staff.token,
        )
        .expect(200)
    ).body as Paginated<AdminResultRowDto>;
    expect(failed.total).toBe(0);
    await h.get('/admin/results?passed=maybe', staff.token).expect(422);
    await h.get('/admin/results/export.csv', staff.token).expect(403);
    const csv = await h
      .get(
        `/admin/results/export.csv?q=${encodeURIComponent(attemptAdmissionNo)}`,
        admin.token,
      )
      .expect(200);
    expect(csv.headers['content-disposition']).toMatch(
      /filename="results-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const lines = csvText(csv).replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`${attemptAdmissionNo},${s1.regNo}`);
  });

  it('students: list, detail (Aadhaar masked), unlock (audited), ADMIN_ONLY CSV', async () => {
    const page = (
      await h.get(`/admin/students?q=${s1.regNo}`, staff.token).expect(200)
    ).body as Paginated<AdminStudentRowDto>;
    expect(page.items.map((s) => s.id)).toEqual([s1.studentId]);
    await h.prisma.user.update({
      where: { id: s1.userId },
      data: { lockedUntil: new Date(Date.now() + 600_000), failedLogins: 0 },
    });
    let detail = (
      await h.get(`/admin/students/${s1.studentId}`, staff.token).expect(200)
    ).body as AdminStudentDetailDto;
    expect(detail).toMatchObject({
      regNo: s1.regNo,
      locked: true,
      aadhaarMasked: 'XXXX XXXX 4321',
      admissions: 1,
    });
    expect(JSON.stringify(detail)).not.toContain('aadhaarEnc');
    expect(detail.admissionsList).toHaveLength(1);
    expect(detail.results).toHaveLength(1);
    await h
      .post(`/admin/students/${s1.studentId}/unlock`, staff.token)
      .expect(200);
    detail = (
      await h.get(`/admin/students/${s1.studentId}`, staff.token).expect(200)
    ).body as AdminStudentDetailDto;
    expect(detail.locked).toBe(false);
    expect(
      await h.prisma.auditLog.count({
        where: {
          action: 'student.unlock',
          entityId: s1.studentId,
          actorId: staff.userId,
        },
      }),
    ).toBe(1);
    await h.get(`/admin/students/${MISSING_ID}`, staff.token).expect(404);
    await h.get('/admin/students/nope', staff.token).expect(404);
    await h.get('/admin/students/export.csv', staff.token).expect(403);
    const csv = await h
      .get(`/admin/students/export.csv?q=${s1.regNo}`, admin.token)
      .expect(200);
    expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');
    const lines = csvText(csv).replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'regNo,fullName,email,mobile,district,createdAt,admissions,locked',
    );
    expect(lines[1]).toContain(`${s1.regNo},Admin E2E s1,${s1.email}`);
  });

  it('stats and certificates list answer for staff', async () => {
    const stats = (await h.get('/admin/stats', staff.token).expect(200))
      .body as AdminStatsDto;
    expect(stats.students.total).toBeGreaterThanOrEqual(2);
    expect(stats.exams.passedThisMonth).toBeGreaterThanOrEqual(1);
    const certs = await h
      .get('/admin/certificates?status=REVOKED&limit=5', staff.token)
      .expect(200);
    expect(certs.body).toMatchObject({ page: 1, limit: 5 });
  });

  // ---------- inbox ----------

  it('enquiries: list + status update (audited)', async () => {
    const e = await h.prisma.enquiry.create({
      data: {
        name: `${RUN} Enquirer`,
        phone: '9876543210',
        email: 'x@example.test',
        subject: 'COURSES',
        message: 'Hello there',
      },
    });
    const page = (
      await h
        .get(`/admin/enquiries?q=${RUN}&status=NEW`, staff.token)
        .expect(200)
    ).body as Paginated<{ id: string; subject: string }>;
    expect(page.items).toHaveLength(1);
    expect(page.items[0]!.subject).toBe('Computer Education / Courses');
    const updated = (
      await h
        .patch(`/admin/enquiries/${e.id}`, staff.token)
        .send({ status: 'CONTACTED' })
        .expect(200)
    ).body as { status: string };
    expect(updated.status).toBe('CONTACTED');
    await h
      .patch(`/admin/enquiries/${e.id}`, staff.token)
      .send({ status: 'DONE' })
      .expect(422);
    const log = await h.prisma.auditLog.findFirst({
      where: { action: 'enquiry.update', entityId: e.id },
    });
    expect(log?.meta).toEqual({ from: 'NEW', to: 'CONTACTED' });
  });

  it('stamp orders: signed reference image URL, flow enforced (409), price set', async () => {
    const o = await h.prisma.stampOrder.create({
      data: {
        orderNo: `E2E/${RUN.slice(-10)}`,
        customerName: 'Stamp Customer',
        mobile: '9876543210',
        stampType: 'Round',
        requiredText: 'VISHAL',
        address: 'Seohara',
        referenceImageKey: 'vc/stamp-orders/e2e-ref',
      },
    });
    const page = (
      await h
        .get(
          `/admin/stamp-orders?q=${encodeURIComponent(o.orderNo)}`,
          staff.token,
        )
        .expect(200)
    ).body as Paginated<AdminStampOrderDto>;
    expect(page.items[0]!.referenceImageUrl).toBe(
      'memory://signed/vc/stamp-orders/e2e-ref',
    );
    const jump = await h
      .patch(`/admin/stamp-orders/${o.id}`, staff.token)
      .send({ status: 'DELIVERED' })
      .expect(409);
    h.expectError(
      jump,
      'CONFLICT',
      ADMIN_MESSAGES.stampFlow('NEW', 'DELIVERED'),
    );
    const ok = (
      await h
        .patch(`/admin/stamp-orders/${o.id}`, staff.token)
        .send({ status: 'CONFIRMED', price: 250 })
        .expect(200)
    ).body as AdminStampOrderDto;
    expect(ok).toMatchObject({ status: 'CONFIRMED', price: 250 });
    await h
      .patch(`/admin/stamp-orders/${o.id}`, staff.token)
      .send({ status: 'CANCELLED' })
      .expect(200);
    await h
      .patch(`/admin/stamp-orders/${o.id}`, staff.token)
      .send({ status: 'NEW' })
      .expect(409);
    await h
      .patch(`/admin/stamp-orders/${o.id}`, staff.token)
      .send({})
      .expect(422);
    await h
      .patch(`/admin/stamp-orders/${MISSING_ID}`, staff.token)
      .send({ price: 1 })
      .expect(404);
    const logs = await h.prisma.auditLog.findMany({
      where: { action: 'stamp_order.update', entityId: o.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => l.meta)).toEqual([
      {
        orderNo: o.orderNo,
        fields: ['price', 'status'],
        from: 'NEW',
        to: 'CONFIRMED',
      },
      {
        orderNo: o.orderNo,
        fields: ['status'],
        from: 'CONFIRMED',
        to: 'CANCELLED',
      },
    ]);
  });

  it('notifications: fan-out to verified students, one student, history grouped per send, student reads', async () => {
    const all = (
      await h
        .post('/admin/notifications', staff.token)
        .send({
          audience: 'ALL',
          title: `${RUN} All`,
          body: 'Holiday on Monday.',
        })
        .expect(201)
    ).body as { sent: number };
    const verified = await h.prisma.student.count({
      where: { regNo: { not: null }, user: { emailVerifiedAt: { not: null } } },
    });
    expect(all.sent).toBe(verified);
    const rows = await h.prisma.notification.findMany({
      where: { title: `${RUN} All` },
    });
    expect(rows).toHaveLength(verified);
    expect(new Set(rows.map((r) => r.batchId)).size).toBe(1);

    const one = await h
      .post('/admin/notifications', staff.token)
      .send({
        audience: 'STUDENT',
        regNo: s2.regNo!.toLowerCase(),
        title: `${RUN} One`,
        body: 'Your fee is due.',
      })
      .expect(201);
    expect(one.body).toEqual({ sent: 1 });
    const unknown = await h
      .post('/admin/notifications', staff.token)
      .send({
        audience: 'STUDENT',
        regNo: 'VCS99-999999',
        title: 'Hello',
        body: 'Hello there',
      })
      .expect(422);
    expect((unknown.body as ApiError).error.fields).toEqual({
      regNo: ADMIN_MESSAGES.notStudent,
    });
    await h
      .post('/admin/notifications', staff.token)
      .send({ audience: 'STUDENT', title: 'Hello', body: 'Hello there' })
      .expect(422);

    const history = (
      await h.get('/admin/notifications?limit=2', staff.token).expect(200)
    ).body as Paginated<AdminNotificationRowDto>;
    expect(history.items[0]).toMatchObject({
      title: `${RUN} One`,
      audience: 'STUDENT',
      regNo: s2.regNo,
      studentName: 'Admin E2E s2',
      recipients: 1,
    });
    expect(history.items[1]).toMatchObject({
      title: `${RUN} All`,
      audience: 'ALL',
      recipients: verified,
    });
    const sendLog = await h.prisma.auditLog.findFirst({
      where: {
        action: 'notification.send',
        actorId: staff.userId,
        meta: { path: ['audience'], equals: 'ALL' },
      },
    });
    expect(sendLog?.meta).toEqual({ audience: 'ALL', recipients: verified });
    expect(JSON.stringify(sendLog?.meta)).not.toContain('Holiday');

    // Student side.
    let mine = (await h.get('/me/notifications', s2.token).expect(200))
      .body as NotificationListDto;
    expect(mine.unread).toBe(2);
    expect(mine.items.map((n) => n.title)).toEqual([
      `${RUN} One`,
      `${RUN} All`,
    ]);
    const dash = (await h.get('/me/dashboard', s2.token).expect(200))
      .body as DashboardDto;
    expect(dash.unreadNotifications).toBe(2);
    const s1Mine = (await h.get('/me/notifications', s1.token).expect(200))
      .body as NotificationListDto;
    // s2 cannot mark s1's rows read.
    await h
      .post('/me/notifications/read', s2.token)
      .send({ ids: s1Mine.items.map((n) => n.id) })
      .expect(200);
    expect(
      (
        (await h.get('/me/notifications', s1.token).expect(200))
          .body as NotificationListDto
      ).unread,
    ).toBe(s1Mine.unread);
    await h
      .post('/me/notifications/read', s2.token)
      .send({ ids: [mine.items[0]!.id] })
      .expect(200);
    mine = (await h.get('/me/notifications', s2.token).expect(200))
      .body as NotificationListDto;
    expect(mine.unread).toBe(1);
    expect(mine.items[0]!.readAt).toBeTruthy();
    await h
      .post('/me/notifications/read', s2.token)
      .send({ all: true })
      .expect(200);
    expect(
      (
        (await h.get('/me/notifications', s2.token).expect(200))
          .body as NotificationListDto
      ).unread,
    ).toBe(0);
    await h.post('/me/notifications/read', s2.token).send({}).expect(422);
    await h
      .post('/me/notifications/read', s2.token)
      .send({ ids: ['x'] })
      .expect(422);
    await h.get('/me/notifications', staff.token).expect(403);
  });

  // ---------- content ----------

  it('Janseva services and stamp types: create, duplicate → 409, patch only sent fields', async () => {
    const svc = (
      await h
        .post('/admin/janseva-services', admin.token)
        .send({
          slug: `${RUN}-svc`,
          group: 'aadhaar',
          groupName: 'Aadhaar',
          groupNameHi: 'आधार',
          name: 'E2E Service',
          description: 'Test service',
          sort: 3,
          isActive: false,
        })
        .expect(201)
    ).body as AdminJansevaServiceDto;
    await h
      .post('/admin/janseva-services', admin.token)
      .send({
        slug: `${RUN}-svc`,
        group: 'aadhaar',
        groupName: 'Aadhaar',
        groupNameHi: 'आधार',
        name: 'Again',
        description: 'Test service',
      })
      .expect(409);
    const svc2 = (
      await h
        .patch(`/admin/janseva-services/${svc.id}`, admin.token)
        .send({ name: 'Renamed' })
        .expect(200)
    ).body as AdminJansevaServiceDto;
    expect(svc2).toMatchObject({ name: 'Renamed', sort: 3, isActive: false });

    const st = (
      await h
        .post('/admin/stamp-types', admin.token)
        .send({
          name: `${RUN} Round`,
          size: '40mm',
          price: 300,
          description: 'Round stamp',
        })
        .expect(201)
    ).body as AdminStampTypeDto;
    const dup = await h
      .post('/admin/stamp-types', admin.token)
      .send({
        name: `${RUN} Round`,
        size: '40mm',
        price: 300,
        description: 'Round stamp',
      })
      .expect(409);
    h.expectError(dup, 'CONFLICT', ADMIN_MESSAGES.stampNameTaken);
    const st2 = (
      await h
        .patch(`/admin/stamp-types/${st.id}`, admin.token)
        .send({ isActive: false })
        .expect(200)
    ).body as AdminStampTypeDto;
    expect(st2).toMatchObject({ isActive: false, price: 300 });
    const pub = (await h.get('/stamp-types').expect(200)).body as {
      id: string;
    }[];
    expect(pub.some((x) => x.id === st.id)).toBe(false);
  });

  it('gallery: upload checked by bytes, edit, delete removes the stored file', async () => {
    const fake = await h
      .post('/admin/gallery', admin.token)
      .field('caption', `${RUN} fake`)
      .attach('image', Buffer.from('not an image'), {
        filename: 'x.png',
        contentType: 'image/png',
      });
    expect(fake.status).toBe(415);
    await h
      .post('/admin/gallery', admin.token)
      .field('caption', `${RUN} none`)
      .expect(422);
    const img = (
      await h
        .post('/admin/gallery', admin.token)
        .field('caption', `${RUN} Lab`)
        .field('sort', '5')
        .attach('image', PNG_1PX, {
          filename: 'lab.png',
          contentType: 'image/png',
        })
        .expect(201)
    ).body as AdminGalleryImageDto;
    expect(img).toMatchObject({ caption: `${RUN} Lab`, sort: 5 });
    const key = img.url.replace('memory://public/', '');
    expect(storage.files.has(key)).toBe(true);
    const edited = (
      await h
        .patch(`/admin/gallery/${img.id}`, admin.token)
        .send({ captionHi: 'लैब' })
        .expect(200)
    ).body as AdminGalleryImageDto;
    expect(edited).toMatchObject({
      captionHi: 'लैब',
      sort: 5,
      caption: `${RUN} Lab`,
    });
    await h.del(`/admin/gallery/${img.id}`, admin.token).expect(200);
    expect(storage.files.has(key)).toBe(false);
    await h.del(`/admin/gallery/${img.id}`, admin.token).expect(404);
    expect((await audits('gallery_image.delete', img.id)).length).toBe(1);
  });

  it('settings: contact shows on GET /settings/public; bank put/delete (no account number in the audit)', async () => {
    const contact = {
      phones: ['9000000001', '9000000002'],
      whatsapp: '9000000001',
      address: {
        line1: 'Main Road',
        town: 'Seohara',
        district: 'Bijnor',
        state: 'Uttar Pradesh',
        pincode: '246746',
      },
      hours: { short: 'Mon–Sat 9–7', long: 'Monday to Saturday, 9 AM to 7 PM' },
    };
    const s = (
      await h
        .put('/admin/settings/contact', admin.token)
        .send(contact)
        .expect(200)
    ).body as AdminSettingsDto;
    expect(s.contact).toEqual({
      ...contact,
      address: { ...contact.address, country: 'India' },
    });
    const pub = (await h.get('/settings/public').expect(200))
      .body as PublicSettingsDto;
    expect(pub).toMatchObject({
      phones: '9000000001, 9000000002',
      whatsapp: '919000000001',
      'address.town': 'Seohara',
      'address.full':
        'Main Road, Seohara, Bijnor, Uttar Pradesh, India - 246746',
      'hours.short': 'Mon–Sat 9–7',
    });
    await h
      .put('/admin/settings/contact', admin.token)
      .send({ ...contact, phones: [] })
      .expect(422);

    const bank = {
      accountName: 'Vishal Computers',
      bankName: 'SBI',
      accountNo: '123456789012',
      ifsc: 'sbin0001234',
      upiId: '',
    };
    const withBank = (
      await h.put('/admin/settings/bank', admin.token).send(bank).expect(200)
    ).body as AdminSettingsDto;
    expect(withBank.bank).toEqual({
      accountName: 'Vishal Computers',
      bankName: 'SBI',
      accountNo: '123456789012',
      ifsc: 'SBIN0001234',
    });
    expect(withBank.updatedAt.bank).toBeTruthy();
    expect(Object.keys(pub)).not.toContain('bank');
    const log = await h.prisma.auditLog.findFirst({
      where: {
        action: 'setting.update',
        entityId: 'bank',
        actorId: admin.userId,
      },
    });
    expect(JSON.stringify(log?.meta)).not.toContain('123456789012');
    const noBank = (
      await h.del('/admin/settings/bank', admin.token).expect(200)
    ).body as AdminSettingsDto;
    expect(noBank.bank).toBeUndefined();
  });

  it('users: create STAFF (409 on reuse), role change ends sessions, self rules → 409, delete', async () => {
    const email = `${RUN}-newstaff@example.test`;
    await h
      .post('/admin/users', admin.token)
      .send({ email, role: 'STAFF', password: 'short' })
      .expect(422);
    const u = (
      await h
        .post('/admin/users', admin.token)
        .send({ email, role: 'STAFF', password: 'A-long-password-1' })
        .expect(201)
    ).body as AdminUserDto;
    expect(u).toMatchObject({
      email,
      role: 'STAFF',
      isMe: false,
      locked: false,
    });
    await h
      .post('/admin/users', admin.token)
      .send({
        email: email.toUpperCase(),
        role: 'ADMIN',
        password: 'A-long-password-1',
      })
      .expect(409);
    await h
      .post('/admin/users', admin.token)
      .send({ email: s1.email, role: 'STAFF', password: 'A-long-password-1' })
      .expect(409);
    const token = await h.login(email, 'A-long-password-1');
    await h.get('/admin/stats', token).expect(200);
    await h.get('/admin/courses', token).expect(403);

    const promoted = (
      await h
        .patch(`/admin/users/${u.id}`, admin.token)
        .send({ role: 'ADMIN' })
        .expect(200)
    ).body as AdminUserDto;
    expect(promoted.role).toBe('ADMIN');
    await h.get('/auth/me', token).expect(401); // role change ended the session
    const token2 = await h.login(email, 'A-long-password-1');
    await h.get('/admin/courses', token2).expect(200);
    await h
      .patch(`/admin/users/${u.id}`, admin.token)
      .send({ newPassword: 'Another-long-pass-2' })
      .expect(200);
    await h.get('/auth/me', token2).expect(401); // password reset ended the session
    await h.login(email, 'Another-long-pass-2');

    const list = (await h.get('/admin/users', admin.token).expect(200))
      .body as AdminUserDto[];
    expect(list.find((x) => x.id === admin.userId)?.isMe).toBe(true);
    expect(list.some((x) => x.id === s1.userId)).toBe(false);

    h.expectError(
      await h
        .patch(`/admin/users/${admin.userId}`, admin.token)
        .send({ role: 'STAFF' })
        .expect(409),
      'CONFLICT',
      ADMIN_MESSAGES.selfRole,
    );
    h.expectError(
      await h.del(`/admin/users/${admin.userId}`, admin.token).expect(409),
      'CONFLICT',
      ADMIN_MESSAGES.selfDelete,
    );
    await h
      .patch(`/admin/users/${s1.userId}`, admin.token)
      .send({ role: 'STAFF' })
      .expect(404); // students are not staff accounts
    await h.patch(`/admin/users/${u.id}`, admin.token).send({}).expect(422);

    await h.del(`/admin/users/${u.id}`, admin.token).expect(200);
    await h.del(`/admin/users/${u.id}`, admin.token).expect(404);
    const metas = (
      await h.prisma.auditLog.findMany({
        where: { entity: 'user', entityId: u.id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((l) => [l.action, l.meta]);
    expect(metas).toEqual([
      ['user.create', { role: 'STAFF' }],
      [
        'user.update',
        { fields: ['role'], from: 'STAFF', to: 'ADMIN', sessionsEnded: 1 },
      ],
      ['user.update', { fields: ['password'], sessionsEnded: 1 }],
      ['user.delete', { role: 'ADMIN' }],
    ]);
    expect(JSON.stringify(metas)).not.toContain('long-pass');
  });

  it('the last ADMIN cannot be demoted: of two admins demoting each other at once, exactly one wins', async () => {
    // Through HTTP the actor is always an ADMIN, so "last admin" can only happen in a race. Other admins in
    // the local database are switched to STAFF for this test and restored afterwards.
    const b = await h.account('admin-b', 'ADMIN');
    const others = await h.prisma.user.findMany({
      where: { role: 'ADMIN', id: { notIn: [admin.userId, b.userId] } },
      select: { id: true },
    });
    await h.prisma.user.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { role: 'STAFF' },
    });
    try {
      const [r1, r2] = await Promise.all([
        h
          .patch(`/admin/users/${b.userId}`, admin.token)
          .send({ role: 'STAFF' }),
        h
          .patch(`/admin/users/${admin.userId}`, b.token)
          .send({ role: 'STAFF' }),
      ]);
      const statuses = [r1.status, r2.status].sort((x, y) => x - y);
      expect(statuses[0]).toBe(200);
      expect([401, 409]).toContain(statuses[1]);
      const loser = r1.status === 200 ? r2 : r1;
      if (loser.status === 409)
        h.expectError(loser, 'CONFLICT', ADMIN_MESSAGES.lastAdmin);
      expect(
        await h.prisma.user.count({
          where: { id: { in: [admin.userId, b.userId] }, role: 'ADMIN' },
        }),
      ).toBe(1);
      // The survivor cannot delete or demote itself either (self rules win).
      const survivor = r1.status === 200 ? admin : b;
      const token = await h.login(survivor.email);
      h.expectError(
        await h.del(`/admin/users/${survivor.userId}`, token).expect(409),
        'CONFLICT',
        ADMIN_MESSAGES.selfDelete,
      );
      if (survivor !== admin) {
        await h.prisma.user.update({
          where: { id: admin.userId },
          data: { role: 'ADMIN' },
        });
        admin = { ...admin, token: await h.login(admin.email) };
      }
    } finally {
      await h.prisma.user.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { role: 'ADMIN' },
      });
      await h.prisma.user.update({
        where: { id: admin.userId },
        data: { role: 'ADMIN' },
      });
    }
  });

  it('audit log: filters, newest first, actor email', async () => {
    const page = (
      await h
        .get(
          `/admin/audit-logs?entity=course&actorId=${admin.userId}`,
          admin.token,
        )
        .expect(200)
    ).body as Paginated<AuditLogDto>;
    expect(page.items.map((r) => r.action)).toEqual([
      'course.update',
      'course.create',
    ]);
    expect(page.items[0]).toMatchObject({
      entityId: course.id,
      actorEmail: admin.email,
    });
    const today = new Date(Date.now() + 330 * 60_000)
      .toISOString()
      .slice(0, 10);
    const dated = (
      await h
        .get(
          `/admin/audit-logs?action=course.create&from=${today}&to=${today}&actorId=${admin.userId}`,
          admin.token,
        )
        .expect(200)
    ).body as Paginated<AuditLogDto>;
    expect(dated.total).toBe(1);
    await h.get('/admin/audit-logs?from=yesterday', admin.token).expect(422);
  });
});
