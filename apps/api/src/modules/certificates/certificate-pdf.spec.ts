import {
  buildCertificatePdf,
  longDate,
  PdfTextNotEncodableError,
  relationLabel,
  type CertificatePdfData,
} from './certificate-pdf.js';

const data: CertificatePdfData = {
  certNo: 'VCS-2026-7K3QX9',
  studentName: 'Asha Verma',
  fatherName: 'Ramesh Verma',
  gender: 'FEMALE',
  regNo: 'VCS26-000123',
  courseName: 'Tally Prime with GST',
  durationMonths: 3,
  marks: '18/20',
  percent: 90,
  grade: 'A+',
  issuedOn: '2026-12-26',
  verifyUrl:
    'http://localhost:3000/certificate-verification?id=VCS-2026-7K3QX9',
};

describe('buildCertificatePdf', () => {
  it('returns PDF bytes (A4 landscape, made in memory)', async () => {
    const pdf = await buildCertificatePdf(data);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(pdf);
    const page = doc.getPage(0);
    expect(Math.round(page.getWidth())).toBe(842);
    expect(Math.round(page.getHeight())).toBe(595);
  });

  it('accepts Latin-1 accents (WinAnsi can draw them)', async () => {
    const pdf = await buildCertificatePdf({
      ...data,
      studentName: 'José Müller',
    });
    expect(pdf.subarray(0, 4).toString('latin1')).toBe('%PDF');
  });

  it('refuses text the PDF font cannot draw (Hindi), naming the field', async () => {
    const err = await buildCertificatePdf({
      ...data,
      fatherName: 'रमेश वर्मा',
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PdfTextNotEncodableError);
    expect((err as PdfTextNotEncodableError).field).toBe('fatherName');
    await expect(
      buildCertificatePdf({ ...data, courseName: 'टैली' }),
    ).rejects.toBeInstanceOf(PdfTextNotEncodableError);
  });
});

describe('wording', () => {
  it('S/o, D/o or Son/Daughter of by gender', () => {
    expect(relationLabel('MALE')).toBe('S/o');
    expect(relationLabel('FEMALE')).toBe('D/o');
    expect(relationLabel('OTHER')).toBe('Son/Daughter of');
    expect(relationLabel(null)).toBe('Son/Daughter of');
  });

  it('long date', () => {
    expect(longDate('2026-12-26')).toBe('26 December 2026');
  });
});
