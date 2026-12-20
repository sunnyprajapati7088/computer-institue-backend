import { QUESTION_CSV_COLUMNS, QUESTION_CSV_LIMITS } from '@vc/shared';
import { toCsv } from '../../common/csv/csv.js';
import { toApiError } from '../../common/filters/all-exceptions.filter.js';
import {
  MAX_ROW_ERRORS,
  QUESTION_CSV_MESSAGES,
  decodeCsvBytes,
  dropDuplicates,
  parseQuestionCsv,
  questionsToCsvRows,
} from './question-csv.js';

const HEADER = QUESTION_CSV_COLUMNS.join(',');
const errorOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return toApiError(e, true);
  }
  throw new Error('expected an error');
};

describe('parseQuestionCsv', () => {
  it('parses rows, maps correct A-D to 0-3, keeps Hindi and accepts any column order', () => {
    const csv = `﻿${HEADER}\r\nWhat is RAM?,राम क्या है?,Memory,Disk,CPU,Mouse,a\r\n"Pick one, please",,w,x,y,z,D\r\n`;
    expect(parseQuestionCsv(csv)).toEqual([
      {
        row: 2,
        text: 'What is RAM?',
        textHi: 'राम क्या है?',
        options: ['Memory', 'Disk', 'CPU', 'Mouse'],
        correctIndex: 0,
      },
      {
        row: 3,
        text: 'Pick one, please',
        options: ['w', 'x', 'y', 'z'],
        correctIndex: 3,
      },
    ]);
    const reordered =
      'correct,option_d,option_c,option_b,option_a,text_hi,text\nB,4,3,2,1,,Order?';
    expect(parseQuestionCsv(reordered)[0]).toMatchObject({
      text: 'Order?',
      options: ['1', '2', '3', '4'],
      correctIndex: 1,
    });
  });

  it('requires the header row', () => {
    const r = errorOf(() => parseQuestionCsv('q,a,b,c,d,e,f\nx,y,z,1,2,3,A'));
    expect(r.status).toBe(422);
    expect(r.body.error.fields).toEqual({ file: QUESTION_CSV_MESSAGES.header });
  });

  it('refuses an empty file and too many rows', () => {
    expect(
      errorOf(() => parseQuestionCsv(`${HEADER}\n`)).body.error.fields,
    ).toEqual({
      file: QUESTION_CSV_MESSAGES.empty,
    });
    const many = Array.from(
      { length: QUESTION_CSV_LIMITS.maxRows + 1 },
      (_, i) => `Question ${i},,a,b,c,d,A`,
    );
    expect(
      errorOf(() => parseQuestionCsv([HEADER, ...many].join('\n'))).body.error
        .fields,
    ).toEqual({ file: QUESTION_CSV_MESSAGES.tooManyRows });
  });

  it('validates every row and reports "row N" (row 1 = header), nothing returned', () => {
    const csv = [
      HEADER,
      'Good question?,,a,b,c,d,A',
      'Bad letter?,,a,b,c,d,E',
      'Same options?,,a,A,c,d,B',
      'x,,a,b,c,d,A',
      'Missing cell?,,a,b,c,A',
      'Empty option?,,a,,c,d,A',
    ].join('\n');
    const r = errorOf(() => parseQuestionCsv(csv));
    expect(r.status).toBe(422);
    expect(r.body.error.message).toBe(QUESTION_CSV_MESSAGES.rowsInvalid);
    expect(r.body.error.fields).toEqual({
      'row 3': 'correct: Use A, B, C or D.',
      'row 4': 'options: Options must be different',
      'row 5': 'text: Question must be at least 3 characters',
      'row 6': 'Expected 7 cells, found 6.',
      'row 7': 'option_b: Option is required',
    });
  });

  it('reports at most 50 row errors and counts the rest', () => {
    const bad = Array.from({ length: 60 }, () => 'Bad?,,a,b,c,d,Z');
    const r = errorOf(() => parseQuestionCsv([HEADER, ...bad].join('\n')));
    expect(Object.keys(r.body.error.fields!)).toHaveLength(MAX_ROW_ERRORS);
    expect(r.body.error.message).toContain('10 more rows');
  });

  it('reports a broken quote as a row error', () => {
    const r = errorOf(() => parseQuestionCsv(`${HEADER}\n"open,,a,b,c,d,A`));
    expect(r.status).toBe(422);
    expect(Object.keys(r.body.error.fields!)).toEqual(['row 2']);
  });
});

describe('decodeCsvBytes', () => {
  it('accepts UTF-8 text and refuses binary, invalid UTF-8 and oversize files', () => {
    expect(decodeCsvBytes(Buffer.from('a,b'))).toBe('a,b');
    expect(
      errorOf(() => decodeCsvBytes(Buffer.from([0x50, 0x4b, 0, 3]))).status,
    ).toBe(415);
    expect(
      errorOf(() => decodeCsvBytes(Buffer.from([0xff, 0xfe, 0x41]))).status,
    ).toBe(415);
    expect(
      errorOf(() =>
        decodeCsvBytes(Buffer.alloc(QUESTION_CSV_LIMITS.maxBytes + 1, 0x41)),
      ).status,
    ).toBe(413);
  });
});

describe('dropDuplicates', () => {
  it('skips texts already in the exam and repeats in the file (trimmed, case-insensitive)', () => {
    const rows = ['What is RAM?', 'NEW one', 'new ONE', 'Another'].map(
      (text, i) => ({
        row: i + 2,
        text,
        options: ['a', 'b', 'c', 'd'],
        correctIndex: 0,
      }),
    );
    const { keep, skipped } = dropDuplicates(rows, ['  what is ram? ']);
    expect(keep.map((r) => r.text)).toEqual(['NEW one', 'Another']);
    expect(skipped).toBe(2);
  });
});

describe('export → import round trip', () => {
  it('reads back exactly what was exported, formulas and quotes included', () => {
    const questions = [
      {
        text: '=1+1 equals?',
        textHi: null,
        options: ['2', '-3', '+4', '@5'],
        correctIndex: 0,
      },
      {
        text: 'Quote "this", ok?',
        textHi: 'हिंदी, पाठ',
        options: ['a\nb', 'c', 'd', 'e'],
        correctIndex: 3,
      },
    ];
    const parsed = parseQuestionCsv(toCsv(questionsToCsvRows(questions)));
    expect(parsed.map(({ row: _r, ...q }) => q)).toEqual([
      {
        text: '=1+1 equals?',
        options: ['2', '-3', '+4', '@5'],
        correctIndex: 0,
      },
      {
        text: 'Quote "this", ok?',
        textHi: 'हिंदी, पाठ',
        options: ['a\nb', 'c', 'd', 'e'],
        correctIndex: 3,
      },
    ]);
  });
});
