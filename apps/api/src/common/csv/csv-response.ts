import type { Response } from 'express';
import { UTF8_BOM, toCsv, type CsvCell } from './csv.js';

/** YYYY-MM-DD in India time (the institute's calendar day). */
export function istDate(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** `<name>-<YYYY-MM-DD>.csv` */
export const csvFilename = (name: string, now = new Date()): string =>
  `${name}-${istDate(now)}.csv`;

/**
 * Sets the download headers and returns the body: UTF-8 BOM (so Excel reads Hindi correctly) + CSV with
 * formula cells neutralised. Use with `@Res({ passthrough: true })` and return the string.
 */
export function csvDownload(
  res: Response,
  name: string,
  rows: readonly (readonly CsvCell[])[],
): string {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${csvFilename(name)}"`,
  );
  res.setHeader('Cache-Control', 'no-store');
  return UTF8_BOM + toCsv(rows, { guardFormulas: true });
}
