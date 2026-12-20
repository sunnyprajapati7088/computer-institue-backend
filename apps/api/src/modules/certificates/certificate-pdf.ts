import type { Gender } from '@vc/shared';
import { SITE } from '@vc/shared';
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import QRCode from 'qrcode';

/** Everything printed on the PDF (English only: StandardFonts use WinAnsi). */
export interface CertificatePdfData {
  certNo: string;
  studentName: string;
  fatherName: string;
  gender: Gender | null;
  regNo: string;
  courseName: string;
  durationMonths: number;
  marks: string;
  percent: number;
  grade: string;
  /** YYYY-MM-DD (IST) */
  issuedOn: string;
  verifyUrl: string;
}

/** Thrown when a printed field has characters the PDF font cannot draw (e.g. Hindi). */
export class PdfTextNotEncodableError extends Error {
  constructor(readonly field: string) {
    super(`Field "${field}" cannot be drawn with the PDF font`);
    this.name = 'PdfTextNotEncodableError';
  }
}

const A4_LANDSCAPE: [number, number] = [841.89, 595.28];
const NAVY = rgb(0.09, 0.19, 0.42);
const GOLD = rgb(0.72, 0.55, 0.16);
const INK = rgb(0.12, 0.12, 0.14);
const MUTED = rgb(0.38, 0.4, 0.45);

export const relationLabel = (gender: Gender | null): string =>
  gender === 'MALE' ? 'S/o' : gender === 'FEMALE' ? 'D/o' : 'Son/Daughter of';

/** "2026-12-26" → "26 December 2026". */
export function longDate(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  const month = new Date(Date.UTC(y!, m! - 1, 1)).toLocaleString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  });
  return `${d} ${month} ${y}`;
}

/** The texts drawn on the certificate, keyed by field name (checked before drawing). */
export function printedFields(
  data: CertificatePdfData,
): Record<string, string> {
  return {
    institute: SITE.name,
    brand: SITE.educationBrand,
    studentName: data.studentName,
    fatherName: `${relationLabel(data.gender)} ${data.fatherName}`,
    regNo: data.regNo,
    courseName: data.courseName,
    certNo: data.certNo,
    marks: data.marks,
    grade: data.grade,
    verifyUrl: data.verifyUrl,
  };
}

/** Names of the fields that contain a character the font cannot encode. */
export function unencodableFields(
  fields: Record<string, string>,
  charset: ReadonlySet<number>,
): string[] {
  const drawable = (text: string): boolean => {
    // for...of walks code points, so characters outside the BMP are checked whole.
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp !== 0x20 && !charset.has(cp)) return false;
    }
    return true;
  };
  return Object.entries(fields)
    .filter(([, text]) => !drawable(text))
    .map(([k]) => k);
}

function centered(
  page: PDFPage,
  text: string,
  y: number,
  font: PDFFont,
  size: number,
  color = INK,
): void {
  const width = font.widthOfTextAtSize(text, size);
  page.drawText(text, {
    x: (page.getWidth() - width) / 2,
    y,
    size,
    font,
    color,
  });
}

/** Shrinks the size until the text fits `maxWidth`. */
function fitSize(
  font: PDFFont,
  text: string,
  size: number,
  maxWidth: number,
): number {
  let s = size;
  while (s > 8 && font.widthOfTextAtSize(text, s) > maxWidth) s -= 1;
  return s;
}

/**
 * Builds the A4 landscape certificate in memory (never stored). StandardFonts only, no downloads.
 * Throws PdfTextNotEncodableError when a printed field cannot be drawn with Helvetica (WinAnsi).
 */
export async function buildCertificatePdf(
  data: CertificatePdfData,
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Certificate ${data.certNo}`);
  doc.setAuthor(SITE.name);
  doc.setCreator(SITE.name);
  doc.setProducer(SITE.name);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

  const fields = printedFields(data);
  const charset = new Set(regular.getCharacterSet());
  const bad = unencodableFields(fields, charset);
  if (bad.length > 0) throw new PdfTextNotEncodableError(bad[0]!);

  const page = doc.addPage(A4_LANDSCAPE);
  const W = page.getWidth();
  const H = page.getHeight();

  // Borders
  page.drawRectangle({
    x: 18,
    y: 18,
    width: W - 36,
    height: H - 36,
    borderColor: NAVY,
    borderWidth: 4,
  });
  page.drawRectangle({
    x: 28,
    y: 28,
    width: W - 56,
    height: H - 56,
    borderColor: GOLD,
    borderWidth: 1.5,
  });

  // Header
  centered(page, fields.institute!, H - 85, bold, 28, NAVY);
  centered(page, fields.brand!, H - 108, regular, 13, GOLD);
  centered(
    page,
    `${SITE.address.town}, ${SITE.address.district}, ${SITE.address.state}`,
    H - 126,
    regular,
    10,
    MUTED,
  );
  centered(page, 'Certificate of Completion', H - 175, bold, 30, INK);
  centered(page, 'This is to certify that', H - 210, italic, 13, MUTED);

  const nameSize = fitSize(bold, data.studentName, 26, W - 200);
  centered(page, data.studentName, H - 245, bold, nameSize, NAVY);
  centered(page, fields.fatherName!, H - 268, regular, 13, INK);
  centered(page, `Reg No: ${data.regNo}`, H - 287, regular, 11, MUTED);

  centered(
    page,
    'has successfully completed the course',
    H - 318,
    italic,
    13,
    MUTED,
  );
  const courseSize = fitSize(bold, data.courseName, 20, W - 200);
  centered(page, data.courseName, H - 345, bold, courseSize, INK);
  const months = `${data.durationMonths} month${data.durationMonths === 1 ? '' : 's'}`;
  centered(
    page,
    `Duration: ${months}   |   Marks: ${data.marks}   |   Percentage: ${data.percent}%   |   Grade: ${data.grade}`,
    H - 372,
    regular,
    12,
    INK,
  );

  // Footer left: certificate ID and date
  const leftX = 60;
  page.drawText(`Certificate ID: ${data.certNo}`, {
    x: leftX,
    y: 120,
    size: 11,
    font: bold,
    color: INK,
  });
  page.drawText(`Date of issue: ${longDate(data.issuedOn)}`, {
    x: leftX,
    y: 102,
    size: 11,
    font: regular,
    color: INK,
  });

  // QR in the middle-bottom
  const png = await QRCode.toBuffer(data.verifyUrl, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 240,
  });
  const qr = await doc.embedPng(png);
  const qrSize = 84;
  const qrX = (W - qrSize) / 2;
  page.drawImage(qr, { x: qrX, y: 78, width: qrSize, height: qrSize });
  centered(page, 'Scan to verify', 66, bold, 9, INK);
  const urlSize = fitSize(regular, data.verifyUrl, 8, 330);
  centered(page, data.verifyUrl, 54, regular, urlSize, MUTED);

  // Seal placeholder + signature on the right
  page.drawCircle({
    x: W - 250,
    y: 115,
    size: 34,
    borderColor: GOLD,
    borderWidth: 1.5,
  });
  const sealText = 'SEAL';
  page.drawText(sealText, {
    x: W - 250 - bold.widthOfTextAtSize(sealText, 9) / 2,
    y: 112,
    size: 9,
    font: bold,
    color: GOLD,
  });
  const sigX1 = W - 200;
  const sigX2 = W - 60;
  page.drawLine({
    start: { x: sigX1, y: 105 },
    end: { x: sigX2, y: 105 },
    thickness: 1,
    color: INK,
  });
  const sig = 'Authorised Signatory';
  page.drawText(sig, {
    x: (sigX1 + sigX2) / 2 - regular.widthOfTextAtSize(sig, 11) / 2,
    y: 90,
    size: 11,
    font: regular,
    color: INK,
  });

  return Buffer.from(await doc.save());
}
