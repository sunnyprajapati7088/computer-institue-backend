import {
  MISSING_ID,
  createHarness,
  type Account,
  type Harness,
} from './admin-helpers.js';

/**
 * Phase 6 ROLE MATRIX against the LOCAL database: students get 403 on every /admin route, STAFF gets
 * 403 on ADMIN_ONLY routes and passes the role check (any non-403 answer) on the STAFF + ADMIN ones.
 * Ids are a well-formed missing UUID, so writes that pass the role check end in 404/422 and change nothing.
 */
const RUN = `e2erole${Date.now().toString(36)}`;
const M = MISSING_ID;

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
const STAFF_ROUTES: [Method, string][] = [
  ['get', '/admin/stats'],
  ['get', '/admin/students'],
  ['get', `/admin/students/${M}`],
  ['post', `/admin/students/${M}/unlock`],
  ['get', '/admin/results'],
  ['get', '/admin/certificates'],
  ['get', '/admin/enquiries'],
  ['patch', `/admin/enquiries/${M}`],
  ['get', '/admin/stamp-orders'],
  ['patch', `/admin/stamp-orders/${M}`],
  ['post', '/admin/notifications'],
  ['get', '/admin/notifications'],
  // Phases 3-5 (now @StaffOrAdmin()).
  ['get', '/admin/admissions'],
  ['get', `/admin/admissions/${M}`],
  ['post', `/admin/admissions/${M}/approve`],
  ['post', `/admin/admissions/${M}/reject`],
  ['post', `/admin/certificates/${M}/revoke`],
  ['post', `/admin/certificates/${M}/restore`],
  ['post', `/admin/attempts/${M}/reset`],
];
const ADMIN_ONLY_ROUTES: [Method, string][] = [
  ['get', '/admin/students/export.csv'],
  ['get', '/admin/results/export.csv'],
  ['get', '/admin/courses'],
  ['post', '/admin/courses'],
  ['patch', '/admin/courses/no-such-course'],
  ['get', '/admin/exams'],
  ['patch', `/admin/exams/${M}`],
  ['get', `/admin/exams/${M}/questions`],
  ['post', `/admin/exams/${M}/questions`],
  ['post', `/admin/exams/${M}/questions/import?dryRun=1`],
  ['get', `/admin/exams/${M}/questions/export.csv`],
  ['patch', `/admin/questions/${M}`],
  ['delete', `/admin/questions/${M}`],
  ['get', '/admin/janseva-services'],
  ['post', '/admin/janseva-services'],
  ['patch', `/admin/janseva-services/${M}`],
  ['get', '/admin/stamp-types'],
  ['post', '/admin/stamp-types'],
  ['patch', `/admin/stamp-types/${M}`],
  ['get', '/admin/gallery'],
  ['post', '/admin/gallery'],
  ['patch', `/admin/gallery/${M}`],
  ['delete', `/admin/gallery/${M}`],
  ['get', '/admin/settings'],
  ['put', '/admin/settings/bank'],
  ['delete', '/admin/settings/bank'],
  ['put', '/admin/settings/contact'],
  ['get', '/admin/users'],
  ['post', '/admin/users'],
  ['patch', `/admin/users/${M}`],
  ['delete', `/admin/users/${M}`],
  ['get', '/admin/audit-logs'],
];

describe('Phase 6 role matrix (e2e, local Postgres)', () => {
  let h: Harness;
  let student: Account;
  let staff: Account;
  let admin: Account;

  beforeAll(async () => {
    h = await createHarness(RUN);
    student = await h.account('student');
    staff = await h.account('staff', 'STAFF');
    admin = await h.account('admin', 'ADMIN');
  });

  afterAll(async () => {
    await h.cleanupAccounts();
    await h.app.close();
  });

  const call = (method: Method, path: string, token?: string) => {
    if (method === 'get') return h.get(path, token);
    const fn = { post: h.post, patch: h.patch, put: h.put, delete: h.del }[
      method
    ];
    return fn(path, token).send({});
  };

  it('anonymous requests get 401 on every admin route', async () => {
    for (const [m, path] of [...STAFF_ROUTES, ...ADMIN_ONLY_ROUTES]) {
      const res = await call(m, path);
      expect([m, path, res.status]).toEqual([m, path, 401]);
    }
  });

  it('students get 403 FORBIDDEN on every admin route', async () => {
    for (const [m, path] of [...STAFF_ROUTES, ...ADMIN_ONLY_ROUTES]) {
      const res = await call(m, path, student.token);
      expect([m, path, res.status]).toEqual([m, path, 403]);
      h.expectError(res, 'FORBIDDEN');
    }
  });

  it('STAFF gets 403 on ADMIN_ONLY routes', async () => {
    for (const [m, path] of ADMIN_ONLY_ROUTES) {
      const res = await call(m, path, staff.token);
      expect([m, path, res.status]).toEqual([m, path, 403]);
      h.expectError(res, 'FORBIDDEN');
    }
  });

  it('STAFF passes the role check on STAFF + ADMIN routes (reads 200, writes on a missing id 404/422)', async () => {
    for (const [m, path] of STAFF_ROUTES) {
      const res = await call(m, path, staff.token);
      if (m === 'get' && !path.includes(M))
        expect([m, path, res.status]).toEqual([m, path, 200]);
      else
        expect([m, path, [404, 422].includes(res.status)]).toEqual([
          m,
          path,
          true,
        ]);
    }
  });

  it('ADMIN passes the role check everywhere', async () => {
    for (const [m, path] of [...STAFF_ROUTES, ...ADMIN_ONLY_ROUTES]) {
      // Skip routes that would change shared data with an empty body (bank delete is a real write).
      if (path === '/admin/settings/bank' && m === 'delete') continue;
      const res = await call(m, path, admin.token);
      expect([m, path, res.status === 403 || res.status === 401]).toEqual([
        m,
        path,
        false,
      ]);
    }
  });

  it('writes without the CSRF header are refused even for admins', async () => {
    const res = await h.http
      .post('/api/v1/admin/notifications')
      .set('Cookie', `vc_session=${admin.token}`)
      .send({ audience: 'ALL', title: 'x', body: 'y' });
    expect(res.status).toBe(403);
    h.expectError(res, 'CSRF_FAILED');
  });

  it('staff can use GET /auth/me and change their own password (POST /me/password)', async () => {
    await h.get('/auth/me', staff.token).expect(200);
    await h
      .post('/me/password', staff.token)
      .send({
        current: 'wrong-password',
        next: 'AnotherSecret123',
        confirm: 'AnotherSecret123',
      })
      .expect(422);
    await h
      .post('/me/password', staff.token)
      .send({
        current: 'Secret123',
        next: 'AnotherSecret123',
        confirm: 'AnotherSecret123',
      })
      .expect(200);
    await h.login(staff.email, 'AnotherSecret123');
  });
});
