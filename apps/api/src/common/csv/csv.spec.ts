import {
  CsvParseError,
  UTF8_BOM,
  escapeFormula,
  parseCsv,
  toCsv,
  unescapeFormula,
} from './csv.js';

const fields = (text: string) => parseCsv(text).map((r) => r.fields);

describe('parseCsv (RFC 4180)', () => {
  it('reads simple rows with LF, CRLF and lone CR line ends', () => {
    expect(fields('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(fields('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(fields('a,b\r1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('ignores a leading UTF-8 BOM', () => {
    expect(fields(`${UTF8_BOM}text,x\nq,1`)).toEqual([
      ['text', 'x'],
      ['q', '1'],
    ]);
  });

  it('handles quoted commas, doubled quotes and line breaks inside quotes', () => {
    const rows = parseCsv(
      'h1,h2\n"a, b","say ""hi"""\n"line1\r\nline2",z\nlast,row',
    );
    expect(rows.map((r) => r.fields)).toEqual([
      ['h1', 'h2'],
      ['a, b', 'say "hi"'],
      ['line1\r\nline2', 'z'],
      ['last', 'row'],
    ]);
    // Row numbers as a spreadsheet counts them: a quoted line break is not a new row.
    expect(rows.map((r) => r.row)).toEqual([1, 2, 3, 4]);
  });

  it('keeps empty cells and a quoted empty record; skips blank lines but counts them', () => {
    const rows = parseCsv('a,,c\n\n""\n,\n');
    expect(rows).toEqual([
      { row: 1, fields: ['a', '', 'c'] },
      { row: 3, fields: [''] },
      { row: 4, fields: ['', ''] },
    ]);
  });

  it('keeps unicode (Hindi) text', () => {
    expect(fields('प्रश्न,"हाँ, नहीं"')).toEqual([['प्रश्न', 'हाँ, नहीं']]);
  });

  it('reports an unclosed quote and text after a closing quote with the row number', () => {
    expect(() => parseCsv('a\n"open')).toThrow(CsvParseError);
    try {
      parseCsv('a\nb\n"x"y,z');
    } catch (e) {
      expect(e).toBeInstanceOf(CsvParseError);
      expect((e as CsvParseError).row).toBe(3);
    }
  });

  it('treats a quote in the middle of an unquoted cell as text', () => {
    expect(fields('5" stamp,x')).toEqual([['5" stamp', 'x']]);
  });
});

describe('toCsv', () => {
  it('quotes only where needed and uses CRLF', () => {
    expect(
      toCsv([['a', 'b,c', 'say "hi"', 'two\nlines', ' pad', 1, true, null]]),
    ).toBe('a,"b,c","say ""hi""","two\nlines"," pad",1,true,\r\n');
  });

  it('neutralises formulas in text cells, not in numbers', () => {
    expect(toCsv([['=SUM(A1)', '+1', '-x', '@cmd', '\tx', -5, 'ok']])).toBe(
      "'=SUM(A1),'+1,'-x,'@cmd,'\tx,-5,ok\r\n",
    );
    expect(toCsv([['=1']], { guardFormulas: false })).toBe('=1\r\n');
  });

  it('round-trips through parseCsv', () => {
    const rows = [
      ['text', 'text_hi', 'note'],
      ['What is 2+2, really?', 'दो और दो?', 'say "x"\r\nnext'],
      ['', 'only hindi', ''],
    ];
    expect(fields(toCsv(rows))).toEqual(rows);
  });

  it('escapeFormula / unescapeFormula are inverse for guarded values', () => {
    for (const v of ['=1+1', '+91 9876543210', '-5', '@x', 'plain', "'quoted"])
      expect(unescapeFormula(escapeFormula(v))).toBe(v);
    expect(unescapeFormula("'plain")).toBe("'plain");
  });
});
