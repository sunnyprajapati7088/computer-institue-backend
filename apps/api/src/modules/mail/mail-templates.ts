import { OTP_RULES } from '@vc/shared';

/** Plain-text + simple HTML emails, English with a Hindi line. No personal data besides the code. */
export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

const BRAND = 'Vishal Computers Seohara';
const FOOTER_TEXT =
  'If you did not ask for this, you can ignore this email.\nयदि आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें।\n\n' +
  BRAND;

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

function layout(title: string, paragraphs: string[], code?: string): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p)}</p>`)
    .join('');
  const codeBlock = code
    ? `<p style="margin:16px 0;font-size:28px;font-weight:bold;letter-spacing:6px;font-family:monospace">code: ${escapeHtml(code)}</p>`
    : '';
  return (
    '<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.5">' +
    `<div style="max-width:480px;margin:0 auto;padding:16px"><h2 style="margin:0 0 16px">${escapeHtml(title)}</h2>` +
    body +
    codeBlock +
    `<p style="margin:24px 0 0;font-size:12px;color:#6b7280">${escapeHtml(FOOTER_TEXT).replace(/\n/g, '<br>')}</p>` +
    '</div></body></html>'
  );
}

export function registrationCodeEmail(code: string): MailContent {
  const minutes = OTP_RULES.expiresMinutes;
  const lines = [
    `Your verification code for ${BRAND} is below. It expires in ${minutes} minutes.`,
    `${BRAND} पंजीकरण के लिए आपका सत्यापन कोड नीचे है। यह ${minutes} मिनट में समाप्त हो जाएगा।`,
  ];
  return {
    subject: `${code} is your ${BRAND} verification code`,
    text: `${lines.join('\n')}\n\nYour code: ${code}\n\n${FOOTER_TEXT}`,
    html: layout('Verify your email', lines, code),
  };
}

export function resetCodeEmail(code: string): MailContent {
  const minutes = OTP_RULES.expiresMinutes;
  const lines = [
    `Use this code to reset your ${BRAND} password. It expires in ${minutes} minutes.`,
    `अपना पासवर्ड बदलने के लिए यह कोड डालें। यह ${minutes} मिनट में समाप्त हो जाएगा।`,
  ];
  return {
    subject: `${code} is your ${BRAND} password reset code`,
    text: `${lines.join('\n')}\n\nYour code: ${code}\n\n${FOOTER_TEXT}`,
    html: layout('Reset your password', lines, code),
  };
}

export function passwordChangedEmail(): MailContent {
  const lines = [
    `The password of your ${BRAND} account was just changed and other devices were signed out.`,
    'आपके खाते का पासवर्ड अभी बदला गया है और अन्य डिवाइस से लॉग आउट कर दिया गया है।',
    'If this was not you, reset your password now or contact the institute.',
  ];
  return {
    subject: `Your ${BRAND} password was changed`,
    text: `${lines.join('\n')}\n\n${BRAND}`,
    html: layout('Password changed', lines),
  };
}

/** Facts about an admission that may appear in an email (no personal data besides the course). */
export interface AdmissionMailInfo {
  admissionNo: string;
  courseName: string;
  remarks?: string | null;
}

export function admissionApprovedEmail(info: AdmissionMailInfo): MailContent {
  const lines = [
    `Your admission ${info.admissionNo} for ${info.courseName} at ${BRAND} has been approved.`,
    `आपका प्रवेश (${info.admissionNo}) ${info.courseName} के लिए स्वीकृत हो गया है।`,
    ...(info.remarks ? [`Note from the institute: ${info.remarks}`] : []),
    'You can see it in your dashboard and print the admission form there.',
  ];
  return {
    subject: `Admission approved: ${info.admissionNo}`,
    text: `${lines.join('\n')}\n\n${BRAND}`,
    html: layout('Admission approved', lines),
  };
}

export function admissionRejectedEmail(info: AdmissionMailInfo): MailContent {
  const lines = [
    `Your admission ${info.admissionNo} for ${info.courseName} at ${BRAND} was not approved.`,
    `आपका प्रवेश (${info.admissionNo}) ${info.courseName} के लिए स्वीकृत नहीं हुआ।`,
    `Reason: ${info.remarks ?? '-'}`,
    'You may apply again from your dashboard or contact the institute.',
  ];
  return {
    subject: `Admission not approved: ${info.admissionNo}`,
    text: `${lines.join('\n')}\n\n${BRAND}`,
    html: layout('Admission not approved', lines),
  };
}

/** Facts about a certificate that may appear in an email (no personal data besides the course). */
export interface CertificateMailInfo {
  certNo: string;
  courseName: string;
  /** Where the student signs in (first WEB_ORIGIN). */
  siteUrl: string;
}

export function certificateReadyEmail(info: CertificateMailInfo): MailContent {
  const lines = [
    `Your certificate for ${info.courseName} from ${BRAND} is ready.`,
    `${info.courseName} का आपका प्रमाणपत्र तैयार है।`,
    `Certificate ID: ${info.certNo}`,
    `Sign in to your student dashboard at ${info.siteUrl} to view, download or print it.`,
  ];
  return {
    subject: `Your certificate is ready: ${info.courseName}`,
    text: `${lines.join('\n')}\n\n${BRAND}`,
    html: layout('Your certificate is ready', lines),
  };
}

export function certificatePdfEmail(info: CertificateMailInfo): MailContent {
  const lines = [
    `Your certificate for ${info.courseName} from ${BRAND} is attached as a PDF.`,
    `${info.courseName} का आपका प्रमाणपत्र PDF के रूप में संलग्न है।`,
    `Certificate ID: ${info.certNo}`,
    `Anyone can check it by scanning the QR code on the certificate or at ${info.siteUrl}/certificate-verification.`,
  ];
  return {
    subject: `Your certificate: ${info.certNo}`,
    text: `${lines.join('\n')}\n\n${BRAND}`,
    html: layout('Your certificate', lines),
  };
}
