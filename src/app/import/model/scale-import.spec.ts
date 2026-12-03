import { readFileSync } from 'node:fs';
import { validateBaseScale } from '../../base/model/base-scale-validation';
import { validateDerivedScale } from '../../derived/model/derived-scale-validation';
import { DerivedScale } from '../../derived/model/derived-scale.model';
import { readImportFiles } from '../services/scale-import.service';
import { Row } from './csv-reader';
import {
  buildScales,
  describeDifferences,
  detectTableKind,
  ImportTable,
  jsonEqual,
  parseNumber,
  toImportTable,
} from './scale-import';

const SCALES_HEADER = [
  'scale_id',
  'type',
  'name_de',
  'name_en',
  'description_de',
  'description_en',
  'method',
  'sources',
  'public_vocabulary_url',
  'else_new_value',
  'else_label_de',
  'else_label_en',
  'else_description_de',
  'else_public_vocabulary_entry',
  'method_parameter',
  'min_item_number',
];
const MAPPINGS_HEADER = [
  'scale_id',
  'order',
  'method',
  'param_1',
  'param_2',
  'new_value',
  'label_de',
  'label_en',
  'description_de',
  'public_vocabulary_entry',
];
const ITEMS_HEADER = ['scale_id', 'order', 'item_id', 'weight', 'parameter_key', 'parameter_value'];

function table(header: string[], rows: Row[], source = 'test'): ImportTable {
  return toImportTable([header, ...rows], source)!;
}

describe('Import tables (REQ-018)', () => {
  it('TC-280 detects the table kind from the header (case-insensitive)', () => {
    expect(detectTableKind(SCALES_HEADER)).toBe('scales');
    expect(detectTableKind(MAPPINGS_HEADER)).toBe('mappings');
    expect(detectTableKind([' Scale_ID ', 'ITEM_ID'])).toBe('items');
    expect(detectTableKind(['foo', 'bar'])).toBeNull();
    expect(toImportTable([['foo']], 'x')).toBeNull();
    expect(toImportTable([], 'x')).toBeNull();
  });

  it('TC-281 parses numbers with decimal point or comma', () => {
    expect(parseNumber('0,5')).toBe(0.5);
    expect(parseNumber(' 549.99 ')).toBe(549.99);
    expect(parseNumber(7)).toBe(7);
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber(null)).toBeUndefined();
    expect(parseNumber('abc')).toBeNaN();
  });

  it('TC-282 builds a derived MAP scale with ordered mappings and else value', () => {
    const r = buildScales([
      table(SCALES_HEADER, [
        ['D1', 'derived', 'Name', 'Name EN', null, null, 'MAP', 'A | B', null, 99, 'fehlend'],
      ]),
      table(MAPPINGS_HEADER, [
        ['D1', 2, 'MORE_THAN', 549.99, null, 4, 'III'],
        ['D1', 1, 'LESS_THAN', '390', null, '0,5', 'Ia', 'Ia', 'unter Mindeststandard'],
      ]),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.scales).toHaveLength(1);
    expect(r.scales[0].type).toBe('derived');
    expect(r.scales[0].scale).toEqual({
      id: 'D1',
      name: [
        { lang: 'de', value: 'Name' },
        { lang: 'en', value: 'Name EN' },
      ],
      sources: ['A', 'B'],
      method: 'MAP',
      mappings: [
        {
          method: 'LESS_THAN',
          parameters: ['390'],
          newValue: {
            value: 0.5,
            label: [
              { lang: 'de', value: 'Ia' },
              { lang: 'en', value: 'Ia' },
            ],
            description: [{ lang: 'de', value: 'unter Mindeststandard' }],
          },
        },
        {
          method: 'MORE_THAN',
          parameters: ['549.99'],
          newValue: { value: 4, label: [{ lang: 'de', value: 'III' }] },
        },
      ],
      mappingsElse: { value: 99, label: [{ lang: 'de', value: 'fehlend' }] },
    });
    expect(validateDerivedScale(r.scales[0].scale).issues).toEqual([]);
  });

  it('TC-283 builds a base scale with items, weights, parameters and method parameter', () => {
    const r = buildScales([
      table(SCALES_HEADER, [
        [
          'B1',
          'BASE',
          'Basis',
          null,
          null,
          null,
          'SCORE_RATIO',
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          15,
          5,
        ],
      ]),
      table(ITEMS_HEADER, [
        ['B1', 2, 'i2.interact', '2', null, null],
        ['B1', 1, 'i1.interact', null, 'LOGIT_FULL_CREDIT', '-0,3'],
        ['B1', 1, 'i1.interact', null, 'LOGIT_PARTIAL_CREDIT_1', 0.4],
      ]),
    ]);
    expect(r.problems).toEqual([]);
    expect(r.scales[0].scale).toEqual({
      id: 'B1',
      name: [{ lang: 'de', value: 'Basis' }],
      method: 'SCORE_RATIO',
      methodParameters: { maxValue: 15 },
      items: [
        {
          id: 'i1.interact',
          parameters: [
            { key: 'LOGIT_FULL_CREDIT', value: '-0,3' },
            { key: 'LOGIT_PARTIAL_CREDIT_1', value: '0.4' },
          ],
        },
        { id: 'i2.interact', weight: 2 },
      ],
      minItemNumber: 5,
    });
    expect(validateBaseScale(r.scales[0].scale).issues).toEqual([]);
  });

  it('TC-284 CODE_COUNT uses codeValue; method parameter of other methods is reported', () => {
    const r = buildScales([
      table(SCALES_HEADER, [
        [
          'C',
          'base',
          null,
          null,
          null,
          null,
          'CODE_COUNT',
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          3,
        ],
        [
          'S',
          'base',
          null,
          null,
          null,
          null,
          'SCORE_SUM',
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          3,
        ],
      ]),
    ]);
    expect((r.scales[0].scale as { methodParameters?: unknown }).methodParameters).toEqual({
      codeValue: 3,
    });
    expect('methodParameters' in r.scales[1].scale).toBe(false);
    expect(r.problems).toEqual([
      'test, Zeile 3: method_parameter von S wird bei Methode SCORE_SUM nicht verwendet – ignoriert',
    ]);
  });

  it('TC-285 reports invalid rows: missing id, unknown type, duplicates, orphans, wrong type, bad numbers', () => {
    const r = buildScales([
      table(
        SCALES_HEADER,
        [
          [null, 'base'],
          ['X', 'other'],
          ['D', 'derived', 'D', null, null, null, 'MAP', 'S'],
          ['D', 'derived', 'D2'],
          ['B', 'base', null, null, null, null, 'SCORE_SUM'],
        ],
        'scales.csv',
      ),
      table(
        MAPPINGS_HEADER,
        [
          ['nope', 1, 'EQUALS', 'a', null, 1],
          ['B', 1, 'EQUALS', 'a', null, 1],
          ['D', 1, 'EQUALS', 'a', null, 'x'],
        ],
        'mappings.csv',
      ),
      table(ITEMS_HEADER, [['D', 1, 'i1']], 'items.csv'),
    ]);
    expect(r.scales.map((s) => s.scale.id)).toEqual(['D', 'B']);
    expect(r.problems).toEqual([
      'scales.csv, Zeile 2: scale_id fehlt – Zeile übersprungen',
      'scales.csv, Zeile 3: Typ „other“ von X unbekannt (erwartet base oder derived) – übersprungen',
      'scales.csv, Zeile 5: D ist mehrfach angegeben – nur das erste Vorkommen wird importiert',
      'mappings.csv, Zeile 2: Skala nope ist in keiner Skalen-Tabelle definiert – übersprungen',
      'mappings.csv, Zeile 3: Mappings gehören nur zu Skalen vom Typ derived, B ist base – übersprungen',
      'items.csv, Zeile 2: Items gehören nur zu Skalen vom Typ base, D ist derived – übersprungen',
      'mappings.csv, Zeile 4: „x“ in Spalte new_value ist keine Zahl – ignoriert',
    ]);
  });

  it('TC-286 jsonEqual ignores key order; describeDifferences lists changed fields', () => {
    expect(jsonEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(jsonEqual([1], { 0: 1 })).toBe(false);
    expect(
      describeDifferences(
        { id: 'x', method: 'SUM', items: [1, 2], name: [1] },
        { id: 'x', method: 'MEAN', items: [1], name: [2] },
      ),
    ).toEqual(['method: "SUM" → "MEAN"', 'items: 2 → 1 Einträge', 'name: Inhalt geändert']);
    expect(describeDifferences({ id: 'x' }, { id: 'x', minItemNumber: 2 })).toEqual([
      'minItemNumber: (nicht gesetzt) → 2',
    ]);
  });
});

describe('Import assessment part column (REQ-018)', () => {
  it('TC-309 reads assessment_part per scale row; empty means not given', () => {
    const r = buildScales([
      table(
        ['scale_id', 'type', 'assessment_part', 'method'],
        [
          ['A', 'base', ' sp1 ', 'SCORE_SUM'],
          ['B', 'base', null, 'SCORE_SUM'],
        ],
      ),
    ]);
    expect(r.scales.map((s) => s.part)).toEqual(['sp1', undefined]);
  });
});

describe('Import example files in docs/import-examples (REQ-018)', () => {
  const dir = 'docs/import-examples';
  const file = (name: string, type = '') =>
    new File([readFileSync(`${dir}/${name}`)], name, { type });

  it('TC-287 XLSX and CSV examples yield the same, schema-valid scales', async () => {
    const fromXlsx = await readImportFiles([file('import-example.xlsx')]);
    const fromCsv = await readImportFiles([
      file('scales.csv'),
      file('mappings.csv'),
      file('items.csv'),
    ]);
    expect(fromXlsx.problems).toEqual([]);
    expect(fromCsv.problems).toEqual([]);
    expect(fromXlsx.tables.map((t) => t.kind)).toEqual(['scales', 'mappings', 'items']);

    const a = buildScales(fromXlsx.tables);
    const b = buildScales(fromCsv.tables);
    expect(a.problems).toEqual([]);
    expect(b.problems).toEqual([]);
    expect(a.scales.map((s) => s.scale)).toEqual(b.scales.map((s) => s.scale));
    for (const s of a.scales) {
      const v = s.type === 'base' ? validateBaseScale(s.scale) : validateDerivedScale(s.scale);
      expect(v.issues, s.scale.id).toEqual([]);
    }
    const sp1 = a.scales.filter((s) => s.part === 'sp1');
    expect(sp1.filter((s) => s.type === 'base')).toHaveLength(12);
    const sum = sp1.find((s) => s.scale.id === 'WBA_RW1')!.scale as DerivedScale;
    expect([sum.method, sum.sources]).toEqual(['SUM', ['WS_S_RW1', 'WS_V_RW1', 'WS_A_RW1']]);
    expect(sp1.filter((s) => s.type === 'derived').map((s) => s.scale.id)).toEqual([
      'AE_RW1',
      'WBA_RW1',
      'SR_RW1',
      'SBA_RW1',
    ]);
    const pr = a.scales.find((s) => s.scale.id === 'D_LESEN_PR')!.scale as {
      mappings: { newValue: { value: number } }[];
    };
    expect(pr.mappings.map((m) => m.newValue.value)).toEqual([
      0.5, 2, 4.5, 8.5, 15, 25, 37, 50, 63, 77, 92,
    ]);
  });
});
