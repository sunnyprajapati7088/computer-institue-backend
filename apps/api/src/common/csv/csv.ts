/**
 * Small RFC 4180 CSV reader / writer (no dependency).
 *
 * Reader: comma separator, double-quoted fields may hold commas, quotes ("" → ") and line breaks;
 * CRLF, LF and lone CR all end a record; a leading UTF-8 BOM is ignored. Each record keeps its
 * 1-based row number as a spreadsheet shows it (a quoted line break does not start a new row).
 *
 * Writer: CRLF line ends, quotes only where needed, and (by default) neutralises spreadsheet
 * formulas: a text cell starting with = + - @ (or a tab / carriage return) gets a leading apostrophe,
 * so Excel / LibreOffice show it as text instead of running it (CSV / formula injection).
 */

export const UTF8_BOM = '﻿';

export interface CsvRecord {
  /** 1-based row number (the header is row 1). */
  row: number;
  fields: string[];
}

export class CsvParseError extends Error {
  constructor(
    message: string,
    readonly row: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

/** Parses CSV text into records. Completely empty lines are skipped (but still counted as rows). */
export function parseCsv(input: string): CsvRecord[] {
  const text = input.startsWith(UTF8_BOM) ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let row = 1; // row number of the record being read
  let fields: string[] = [];
  let field = '';
  let inQuotes = false; // inside "..."
  let closedQuote = false; // the current field was quoted and its quote is closed
  let anyQuote = false; // the current record had a quoted field (so it is not an empty line)

  const endField = () => {
    fields.push(field);
    field = '';
    closedQuote = false;
  };
  const endRecord = () => {
    endField();
    if (fields.length > 1 || fields[0] !== '' || anyQuote)
      records.push({ row, fields });
    fields = [];
    anyQuote = false;
    row += 1;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        closedQuote = true;
      } else {
        field += ch;
      }
      i += 1;
      continue;
    }
    if (ch === ',') {
      endField();
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      endRecord();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else if (closedQuote) {
      throw new CsvParseError(
        'Unexpected text after a closing quote (put the whole cell in quotes and double any quote inside it).',
        row,
      );
    } else if (ch === '"' && field === '') {
      inQuotes = true;
      anyQuote = true;
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (inQuotes)
    throw new CsvParseError('A quoted cell is not closed (missing ").', row);
  // Last record without a trailing line break.
  if (field !== '' || fields.length > 0 || closedQuote || anyQuote) endRecord();
  return records;
}

export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

/** Prefixes text that a spreadsheet would treat as a formula with an apostrophe. */
export function escapeFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

/** Undoes escapeFormula on import: "'=x" → "=x" (only when the apostrophe guards a formula character). */
export function unescapeFormula(value: string): string {
  return value.length > 1 &&
    value[0] === "'" &&
    FORMULA_START.test(value.slice(1))
    ? value.slice(1)
    : value;
}

function cellText(cell: CsvCell, guardFormulas: boolean): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number' || typeof cell === 'boolean')
    return String(cell);
  const text = guardFormulas ? escapeFormula(cell) : cell;
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

/** Rows → CSV text with CRLF line ends (no BOM; add UTF8_BOM when sending a file). */
export function toCsv(
  rows: readonly (readonly CsvCell[])[],
  options: { guardFormulas?: boolean } = {},
): string {
  const guard = options.guardFormulas ?? true;
  return rows
    .map((r) => r.map((c) => cellText(c, guard)).join(','))
    .join('\r\n')
    .concat(rows.length ? '\r\n' : '');
}
