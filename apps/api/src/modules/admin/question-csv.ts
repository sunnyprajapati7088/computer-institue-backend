import {
  QUESTION_CSV_COLUMNS,
  QUESTION_CSV_FIELD,
  QUESTION_CSV_LIMITS,
  questionSchema,
} from '@vc/shared';
import { ApiException } from '../../common/errors/api-exception.js';
import {
  CsvParseError,
  parseCsv,
  unescapeFormula,
  type CsvCell,
} from '../../common/csv/csv.js';

/** At most this many row messages in a 422 (the rest are counted in the message). */
export const MAX_ROW_ERRORS = 50;
const LETTERS = ['A', 'B', 'C', 'D'] as const;

export interface CsvQuestion {
  row: number;
  text: string;
  textHi?: string;
  options: string[];
  correctIndex: number;
}

export const QUESTION_CSV_MESSAGES = {
  notText: 'The file must be a UTF-8 CSV text file.',
  tooBig: `The file must be at most ${Math.round(QUESTION_CSV_LIMITS.maxBytes / 1024)} KB.`,
  header: `The first row must be the column names: ${QUESTION_CSV_COLUMNS.join(',')}`,
  empty: 'The file has no questions.',
  tooManyRows: `At most ${QUESTION_CSV_LIMITS.maxRows} questions per file.`,
  rowsInvalid: 'Some rows have errors. Nothing was imported.',
  noFile: 'Please choose a CSV file.',
} as const;

const fail = (
  message: string,
  status: 'VALIDATION_FAILED' = 'VALIDATION_FAILED',
) => new ApiException(status, message, { [QUESTION_CSV_FIELD]: message });

/** Bytes → text: refuses binary files and invalid UTF-8 (415). BOM is handled by the CSV reader. */
export function decodeCsvBytes(buf: Buffer): string {
  if (buf.length > QUESTION_CSV_LIMITS.maxBytes)
    throw new ApiException('PAYLOAD_TOO_LARGE', QUESTION_CSV_MESSAGES.tooBig);
  if (buf.includes(0))
    throw new ApiException('UNSUPPORTED_MEDIA', QUESTION_CSV_MESSAGES.notText);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new ApiException('UNSUPPORTED_MEDIA', QUESTION_CSV_MESSAGES.notText);
  }
}

const COLUMN_OF_PATH: Record<string, string> = {
  text: 'text',
  textHi: 'text_hi',
  'options.0': 'option_a',
  'options.1': 'option_b',
  'options.2': 'option_c',
  'options.3': 'option_d',
  options: 'options',
  correctIndex: 'correct',
};

/**
 * Validates EVERY row of a question CSV (QUESTION_CSV_COLUMNS, header required, any column order).
 * Any problem → 422 VALIDATION_FAILED; row problems as fields { "row 3": "option_b: Option is required" }
 * (at most MAX_ROW_ERRORS). Cells that an export protected with a leading apostrophe ('=…) are restored.
 */
export function parseQuestionCsv(text: string): CsvQuestion[] {
  let records;
  try {
    records = parseCsv(text);
  } catch (err) {
    if (err instanceof CsvParseError)
      throw new ApiException(
        'VALIDATION_FAILED',
        QUESTION_CSV_MESSAGES.rowsInvalid,
        { [`row ${err.row}`]: err.message },
      );
    throw err;
  }
  const [header, ...data] = records;
  if (!header) throw fail(QUESTION_CSV_MESSAGES.empty);
  const names = header.fields.map((h) => h.trim().toLowerCase());
  const index = new Map(names.map((n, i) => [n, i]));
  if (
    names.length !== QUESTION_CSV_COLUMNS.length ||
    index.size !== names.length ||
    !QUESTION_CSV_COLUMNS.every((c) => index.has(c))
  )
    throw fail(QUESTION_CSV_MESSAGES.header);
  if (!data.length) throw fail(QUESTION_CSV_MESSAGES.empty);
  if (data.length > QUESTION_CSV_LIMITS.maxRows)
    throw fail(QUESTION_CSV_MESSAGES.tooManyRows);

  const errors: Record<string, string> = {};
  let errorCount = 0;
  const addError = (row: number, message: string) => {
    errorCount += 1;
    if (Object.keys(errors).length < MAX_ROW_ERRORS)
      errors[`row ${row}`] = message;
  };
  const out: CsvQuestion[] = [];
  for (const rec of data) {
    if (rec.fields.length !== names.length) {
      addError(
        rec.row,
        `Expected ${names.length} cells, found ${rec.fields.length}.`,
      );
      continue;
    }
    const cell = (c: (typeof QUESTION_CSV_COLUMNS)[number]) =>
      unescapeFormula(rec.fields[index.get(c)!]!);
    const letter = cell('correct').trim().toUpperCase();
    const correctIndex = LETTERS.indexOf(letter as (typeof LETTERS)[number]);
    if (correctIndex < 0) {
      addError(rec.row, 'correct: Use A, B, C or D.');
      continue;
    }
    const parsed = questionSchema.safeParse({
      text: cell('text'),
      textHi: cell('text_hi'),
      options: [
        cell('option_a'),
        cell('option_b'),
        cell('option_c'),
        cell('option_d'),
      ],
      correctIndex,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const path = issue.path.map(String).join('.');
      const column = COLUMN_OF_PATH[path] ?? path;
      addError(rec.row, column ? `${column}: ${issue.message}` : issue.message);
      continue;
    }
    out.push({
      row: rec.row,
      text: parsed.data.text,
      ...(parsed.data.textHi ? { textHi: parsed.data.textHi } : {}),
      options: parsed.data.options,
      correctIndex: parsed.data.correctIndex,
    });
  }
  if (errorCount) {
    const more = errorCount - Object.keys(errors).length;
    throw new ApiException(
      'VALIDATION_FAILED',
      more > 0
        ? `${QUESTION_CSV_MESSAGES.rowsInvalid} (${more} more rows with errors not shown.)`
        : QUESTION_CSV_MESSAGES.rowsInvalid,
      errors,
    );
  }
  return out;
}

/** Duplicate key: trimmed, case-insensitive question text. */
export const questionKey = (text: string): string => text.trim().toLowerCase();

/** Keeps the first of each text and drops texts already in the exam. */
export function dropDuplicates(
  rows: CsvQuestion[],
  existingTexts: Iterable<string>,
): { keep: CsvQuestion[]; skipped: number } {
  const seen = new Set<string>();
  for (const t of existingTexts) seen.add(questionKey(t));
  const keep: CsvQuestion[] = [];
  for (const r of rows) {
    const k = questionKey(r.text);
    if (seen.has(k)) continue;
    seen.add(k);
    keep.push(r);
  }
  return { keep, skipped: rows.length - keep.length };
}

/** Export rows in QUESTION_CSV_COLUMNS order (header included). */
export function questionsToCsvRows(
  questions: {
    text: string;
    textHi: string | null;
    options: string[];
    correctIndex: number;
  }[],
): CsvCell[][] {
  return [
    [...QUESTION_CSV_COLUMNS],
    ...questions.map((q) => [
      q.text,
      q.textHi ?? '',
      q.options[0] ?? '',
      q.options[1] ?? '',
      q.options[2] ?? '',
      q.options[3] ?? '',
      LETTERS[q.correctIndex] ?? '',
    ]),
  ];
}
