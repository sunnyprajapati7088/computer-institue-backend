import type { Response } from 'express';
import { csvDownload, csvFilename, istDate } from './csv-response.js';

describe('csvDownload', () => {
  it('sets CSV download headers and prefixes the UTF-8 BOM', () => {
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
    } as unknown as Response;
    const body = csvDownload(res, 'students', [['a'], ['=x']]);
    expect(body).toBe("﻿a\r\n'=x\r\n");
    expect(headers['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(headers['Cache-Control']).toBe('no-store');
    expect(headers['Content-Disposition']).toMatch(
      /^attachment; filename="students-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
  });

  it('names files by the India-time date', () => {
    // 20:00 UTC on 31 Dec is already 1 Jan in India.
    const t = new Date('2026-12-31T20:00:00Z');
    expect(istDate(t)).toBe('2027-01-01');
    expect(csvFilename('results', t)).toBe('results-2027-01-01.csv');
  });
});
