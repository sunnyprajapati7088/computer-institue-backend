import { AppConfig } from '../../config/app-config.js';
import { loadEnv } from '../../config/env.schema.js';
import { BREVO_SEND_URL, BrevoMailer } from './brevo-mailer.js';
import { createMailer, resolveMailDriver } from './mail.module.js';
import { MailService } from './mail.service.js';
import {
  admissionApprovedEmail,
  admissionRejectedEmail,
  passwordChangedEmail,
  registrationCodeEmail,
  resetCodeEmail,
} from './mail-templates.js';
import { MailSendError } from './mailer.js';
import { OUTBOX_SIZE, OutboxMailer } from './outbox-mailer.js';
import { SmtpMailer, type SmtpTransport } from './smtp-mailer.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  AADHAAR_ENC_KEY: Buffer.alloc(32, 7).toString('base64'),
  CRON_SECRET: 'a'.repeat(40),
};
const brevoEnv = {
  MAIL_DRIVER: 'brevo',
  BREVO_API_KEY: 'xkeysib-test-not-real',
  MAIL_FROM: 'noreply@example.test',
};
const smtpEnv = {
  MAIL_DRIVER: 'smtp',
  SMTP_HOST: 'smtp.example.test',
  SMTP_USER: 'user',
  SMTP_PASS: 'pass',
  MAIL_FROM: 'noreply@example.test',
};
const msg = {
  to: 'student@example.test',
  subject: 'Hello',
  text: 'Code 123456',
  html: '<p>Code 123456</p>',
};

describe('mail driver selection', () => {
  it('outbox by default outside production', () => {
    expect(resolveMailDriver(loadEnv(base))).toBe('outbox');
    expect(createMailer(new AppConfig(loadEnv(base)))).toBeInstanceOf(
      OutboxMailer,
    );
  });

  it('uses the configured driver in development', () => {
    expect(
      createMailer(new AppConfig(loadEnv({ ...base, ...brevoEnv }))).driver,
    ).toBe('brevo');
    expect(
      createMailer(new AppConfig(loadEnv({ ...base, ...smtpEnv }))).driver,
    ).toBe('smtp');
  });

  it('always uses the outbox under tests, even with provider keys set', () => {
    const env = loadEnv({ ...base, ...brevoEnv, NODE_ENV: 'test' });
    expect(resolveMailDriver(env)).toBe('outbox');
  });

  it('refuses the outbox in production', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://vc.vercel.app',
    };
    expect(() => loadEnv({ ...prod, MAIL_DRIVER: 'outbox' })).toThrow(
      /MAIL_DRIVER/,
    );
    expect(() => loadEnv(prod)).toThrow(/MAIL_DRIVER/);
    // Belt and braces if the schema were bypassed:
    const forced = {
      ...loadEnv({ ...prod, ...brevoEnv }),
      MAIL_DRIVER: 'outbox' as const,
    };
    expect(() => resolveMailDriver(forced)).toThrow(
      /not allowed in production/,
    );
    expect(resolveMailDriver(loadEnv({ ...prod, ...brevoEnv }))).toBe('brevo');
  });

  it('allows MAIL_DRIVER=off in production without provider settings; every send fails', async () => {
    const env = loadEnv({
      ...base,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://vc.vercel.app',
      MAIL_DRIVER: 'off',
    });
    expect(resolveMailDriver(env)).toBe('off');
    const mailer = createMailer(new AppConfig(env));
    expect(mailer.driver).toBe('off');
    await expect(
      mailer.send({ to: 'a@example.test', subject: 's', text: 't', html: 'h' }),
    ).rejects.toBeInstanceOf(MailSendError);
    const mail = new MailService(mailer);
    // Best-effort notices swallow the failure; required codes throw.
    await expect(mail.sendPasswordChanged('a@example.test')).resolves.toBeUndefined();
    await expect(mail.sendRegistrationCode('a@example.test', '123456')).rejects.toThrow();
  });
});

describe('OutboxMailer', () => {
  it('lists newest first, filters by recipient (case-insensitive) and keeps the last 200', async () => {
    const box = new OutboxMailer();
    await box.send({ ...msg, to: 'A@Example.test', subject: 'first' });
    await box.send({ ...msg, to: 'b@example.test', subject: 'second' });
    await box.send({ ...msg, to: 'a@example.test', subject: 'third' });
    expect(box.list().map((e) => e.subject)).toEqual([
      'third',
      'second',
      'first',
    ]);
    expect(box.list('a@EXAMPLE.test').map((e) => e.subject)).toEqual([
      'third',
      'first',
    ]);
    expect(box.list()[0]).toEqual({
      to: 'a@example.test',
      subject: 'third',
      text: msg.text,
      createdAt: expect.any(String),
    });
    for (let i = 0; i < OUTBOX_SIZE + 5; i++)
      await box.send({ ...msg, subject: `n${i}` });
    expect(box.list()).toHaveLength(OUTBOX_SIZE);
    expect(box.list()[0]!.subject).toBe(`n${OUTBOX_SIZE + 4}`);
  });
});

describe('BrevoMailer', () => {
  const opts = {
    apiKey: 'xkeysib-test',
    from: 'noreply@example.test',
    fromName: 'VISHAL COMPUTERS SEOHARA',
  };

  it('POSTs the documented JSON with the api-key header (fetch mocked, Brevo never called)', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response('{"messageId":"x"}', { status: 201 }));
    await new BrevoMailer(opts, fetchFn).send(msg);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe(BREVO_SEND_URL);
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'api-key': 'xkeysib-test',
      'content-type': 'application/json',
      accept: 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      sender: {
        name: 'VISHAL COMPUTERS SEOHARA',
        email: 'noreply@example.test',
      },
      to: [{ email: 'student@example.test' }],
      subject: 'Hello',
      textContent: 'Code 123456',
      htmlContent: '<p>Code 123456</p>',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws MailSendError with the status and Brevo's reason, email addresses masked", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(
        new Response(
          '{"code":"invalid_parameter","message":"bad student@example.test"}',
          { status: 400 },
        ),
      );
    const err = await new BrevoMailer(opts, fetchFn)
      .send(msg)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailSendError);
    expect((err as Error).message).toBe(
      'brevo: HTTP 400 (invalid_parameter: bad <email>)',
    );
    expect((err as Error).message).not.toContain('student@');
    const notJson = vi
      .fn()
      .mockResolvedValue(new Response('<html>oops</html>', { status: 502 }));
    await expect(new BrevoMailer(opts, notJson).send(msg)).rejects.toThrow(
      /^brevo: HTTP 502$/,
    );
    const netFail = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(new BrevoMailer(opts, netFail).send(msg)).rejects.toThrow(
      /brevo: TypeError/,
    );
  });
});

describe('SmtpMailer', () => {
  const opts = {
    host: 'smtp.example.test',
    port: 587,
    secure: false,
    user: 'u',
    pass: 'p',
    from: 'noreply@example.test',
    fromName: 'VISHAL COMPUTERS SEOHARA',
  };

  it('hands the message to the transport (mocked)', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const transport: SmtpTransport = { sendMail };
    await new SmtpMailer(opts, transport).send(msg);
    expect(sendMail).toHaveBeenCalledWith({
      from: {
        name: 'VISHAL COMPUTERS SEOHARA',
        address: 'noreply@example.test',
      },
      to: 'student@example.test',
      subject: 'Hello',
      text: 'Code 123456',
      html: '<p>Code 123456</p>',
    });
  });

  it('wraps transport errors without leaking the address', async () => {
    const transport: SmtpTransport = {
      sendMail: vi.fn().mockRejectedValue(
        Object.assign(new Error('550 student@example.test rejected'), {
          code: 'EENVELOPE',
        }),
      ),
    };
    const err = await new SmtpMailer(opts, transport)
      .send(msg)
      .catch((e: unknown) => e);
    expect((err as Error).message).toBe('smtp: EENVELOPE');
  });

  it('builds a real Nodemailer transport by default (no connection until send)', () => {
    expect(new SmtpMailer(opts).driver).toBe('smtp');
  });
});

describe('templates and MailService', () => {
  it('registration / reset emails carry the code in text and HTML, with a Hindi line', () => {
    for (const mail of [
      registrationCodeEmail('042917'),
      resetCodeEmail('042917'),
    ]) {
      expect(mail.subject).toContain('042917');
      expect(mail.text).toContain('042917');
      expect(mail.html).toContain('code: 042917');
      expect(mail.text).toContain('Your code: 042917');
      expect(mail.text).toMatch(/[ऀ-ॿ]/);
      expect(mail.text).toContain('10 minutes');
    }
    const changed = passwordChangedEmail();
    expect(changed.subject).toMatch(/password was changed/);
    expect(changed.html).toMatch(/^<!doctype html>/);
  });

  it('password-changed notice is best effort; code emails propagate failures', async () => {
    const failing = new OutboxMailer();
    vi.spyOn(failing, 'send').mockRejectedValue(new Error('down'));
    const svc = new MailService(failing);
    await expect(
      svc.sendPasswordChanged('a@example.test'),
    ).resolves.toBeUndefined();
    await expect(
      svc.sendRegistrationCode('a@example.test', '123456'),
    ).rejects.toThrow('down');
  });

  it('admission decision emails: number, course, remarks / reason; HTML escaped', () => {
    const ok = admissionApprovedEmail({
      admissionNo: 'VCS/ADM/2026/0001',
      courseName: 'DCA',
      remarks: 'Classes start Monday',
    });
    expect(ok.subject).toBe('Admission approved: VCS/ADM/2026/0001');
    expect(ok.text).toContain('DCA');
    expect(ok.text).toContain('Classes start Monday');
    const noNote = admissionApprovedEmail({
      admissionNo: 'VCS/ADM/2026/0001',
      courseName: 'DCA',
    });
    expect(noNote.text).not.toContain('Note from the institute');
    const no = admissionRejectedEmail({
      admissionNo: 'VCS/ADM/2026/0002',
      courseName: 'CCC',
      remarks: '<b>Photo unclear</b>',
    });
    expect(no.subject).toBe('Admission not approved: VCS/ADM/2026/0002');
    expect(no.text).toContain('Reason: <b>Photo unclear</b>');
    expect(no.html).toContain('&lt;b&gt;Photo unclear&lt;/b&gt;');
    expect(no.html).not.toContain('<b>Photo');
  });

  it('admission decision email is best effort: resolves false instead of throwing', async () => {
    const failing = new OutboxMailer();
    vi.spyOn(failing, 'send').mockRejectedValue(new Error('down'));
    const info = { admissionNo: 'VCS/ADM/2026/0001', courseName: 'DCA' };
    await expect(
      new MailService(failing).sendAdmissionDecision(
        'a@example.test',
        'REJECTED',
        info,
      ),
    ).resolves.toBe(false);
    const box = new OutboxMailer();
    await expect(
      new MailService(box).sendAdmissionDecision(
        'a@example.test',
        'APPROVED',
        info,
      ),
    ).resolves.toBe(true);
    expect(box.list('a@example.test')[0]!.subject).toMatch(/approved/);
  });
});

describe('attachments', () => {
  const pdf = Buffer.from('%PDF-1.7 test');
  const withFile = {
    ...msg,
    attachments: [
      {
        filename: 'VCS-2026-AAAAAA.pdf',
        contentType: 'application/pdf',
        content: pdf,
      },
    ],
  };

  it('Brevo sends them base64 as attachment[{ name, content }]', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response('{"messageId":"x"}', { status: 201 }));
    await new BrevoMailer(
      { apiKey: 'k', from: 'noreply@example.test', fromName: 'VC' },
      fetchFn,
    ).send(withFile);
    const body = JSON.parse(
      (fetchFn.mock.calls[0]! as [string, RequestInit])[1].body as string,
    ) as Record<string, unknown>;
    expect(body.attachment).toEqual([
      { name: 'VCS-2026-AAAAAA.pdf', content: pdf.toString('base64') },
    ]);
  });

  it('Brevo omits the field without attachments', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 201 }));
    await new BrevoMailer(
      { apiKey: 'k', from: 'noreply@example.test', fromName: 'VC' },
      fetchFn,
    ).send(msg);
    const body = JSON.parse(
      (fetchFn.mock.calls[0]! as [string, RequestInit])[1].body as string,
    ) as Record<string, unknown>;
    expect(body).not.toHaveProperty('attachment');
  });

  it('SMTP hands them to Nodemailer (filename, contentType, Buffer)', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    await new SmtpMailer(
      {
        host: 'h',
        port: 587,
        secure: false,
        user: 'u',
        pass: 'p',
        from: 'noreply@example.test',
        fromName: 'VC',
      },
      { sendMail },
    ).send(withFile);
    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      attachments: [
        {
          filename: 'VCS-2026-AAAAAA.pdf',
          contentType: 'application/pdf',
          content: pdf,
        },
      ],
    });
  });

  it('the outbox keeps only metadata (name, type, size), never the bytes', async () => {
    const box = new OutboxMailer();
    await box.send(withFile);
    await box.send(msg);
    const [plain, attached] = box.list();
    expect(plain).not.toHaveProperty('attachments');
    expect(attached!.attachments).toEqual([
      {
        filename: 'VCS-2026-AAAAAA.pdf',
        contentType: 'application/pdf',
        size: pdf.length,
      },
    ]);
    expect(JSON.stringify(box.list())).not.toContain(pdf.toString('base64'));
  });

  it('MailService.sendCertificatePdf attaches <certNo>.pdf; ready email is best effort', async () => {
    const box = new OutboxMailer();
    const svc = new MailService(box);
    const info = {
      certNo: 'VCS-2026-AAAAAA',
      courseName: 'DCA',
      siteUrl: 'http://site.test',
    };
    await svc.sendCertificatePdf('a@example.test', info, pdf);
    expect(box.list()[0]).toMatchObject({
      subject: 'Your certificate: VCS-2026-AAAAAA',
      attachments: [{ filename: 'VCS-2026-AAAAAA.pdf', size: pdf.length }],
    });
    vi.spyOn(box, 'send').mockRejectedValue(new Error('down'));
    await expect(
      svc.sendCertificateReady('a@example.test', info),
    ).resolves.toBe(false);
    await expect(
      svc.sendCertificatePdf('a@example.test', info, pdf),
    ).rejects.toThrow('down');
  });
});
