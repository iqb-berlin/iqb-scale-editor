import { makeXlsx, makeZip } from '../../../testing/xlsx-builder';
import { decodeText, detectDelimiter, parseCsv } from './csv-reader';
import { columnIndex, readXlsx } from './xlsx-reader';
import { readZip } from './zip-reader';

describe('CSV reader (REQ-018)', () => {
  it('TC-270 parses semicolon CSV with BOM, skips blank lines', () => {
    expect(parseCsv('﻿a;b;c\r\n1;;3\r\n\r\n;;\n4;5;6\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
      ['4', '5', '6'],
    ]);
  });

  it('TC-271 handles quotes, doubled quotes, delimiters and line breaks inside quotes', () => {
    expect(parseCsv('a;b\n"x;y";"say ""hi""\nnext"')).toEqual([
      ['a', 'b'],
      ['x;y', 'say "hi"\nnext'],
    ]);
  });

  it('TC-272 detects comma and tab delimiters from the header', () => {
    expect(detectDelimiter('a,b,c\n1;2;3')).toBe(',');
    expect(detectDelimiter('a\tb\n')).toBe('\t');
    expect(detectDelimiter('"a;b",c,d')).toBe(',');
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('TC-273 decodes UTF-8 and falls back to Windows-1252', () => {
    expect(decodeText(new TextEncoder().encode('männlich'))).toBe('männlich');
    expect(decodeText(new Uint8Array([0x6d, 0xe4, 0x6e]))).toBe('män');
  });
});

describe('ZIP/XLSX reader (REQ-018)', () => {
  it('TC-274 reads stored and deflated ZIP entries', async () => {
    for (const deflate of [false, true]) {
      const files = await readZip(
        await makeZip({ 'a.txt': 'hello', 'dir/b.txt': 'wörld' }, deflate),
      );
      expect(new TextDecoder().decode(files.get('a.txt'))).toBe('hello');
      expect(new TextDecoder().decode(files.get('dir/b.txt'))).toBe('wörld');
    }
  });

  it('TC-275 rejects non-ZIP data', async () => {
    await expect(readZip(new TextEncoder().encode('no zip here'))).rejects.toThrow(/ZIP/);
  });

  it('TC-276 reads sheets with shared strings, numbers and gaps', async () => {
    const bytes = await makeXlsx({
      scales: [
        ['scale_id', 'type'],
        ['A', 'base'],
      ],
      mappings: [['x', null, 'z'], [], [1.5, 'b & c', null]],
    });
    const sheets = await readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(['scales', 'mappings']);
    expect(sheets[0].rows).toEqual([
      ['scale_id', 'type'],
      ['A', 'base'],
    ]);
    expect(sheets[1].rows).toEqual([['x', null, 'z'], [], [1.5, 'b & c']]);
  });

  it('TC-277 column index from cell reference', () => {
    expect(columnIndex('A1')).toBe(0);
    expect(columnIndex('Z9')).toBe(25);
    expect(columnIndex('AB12')).toBe(27);
  });
});
