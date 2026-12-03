/**
 * Conversion of import tables (CSV files or XLSX sheets) into scales (DEC-033).
 * Three table kinds, recognized by their header row:
 * - scales:   one row per scale (`scale_id`, `type` = base|derived, `assessment_part`, names, method, …)
 * - mappings: rules of derived scales (`scale_id`, `order`, `method`, `param_…`, `new_value`, …)
 * - items:    items of base scales (`scale_id`, `order`, `item_id`, `weight`, `parameter_key`, …)
 */
import { BaseScale, ItemInScale, MethodParameters } from '../../base/model/base-scale.model';
import { DerivedScale, Mapping, NewValue } from '../../derived/model/derived-scale.model';
import { LanguageTaggedText } from '../../shared/model/language-tagged-text';
import { ScaleType } from '../../shared/model/scale-type';
import { Cell, Row } from './csv-reader';

export type ImportTableKind = 'scales' | 'mappings' | 'items';

export const IMPORT_TABLE_LABELS: Record<ImportTableKind, string> = {
  scales: 'Skalen',
  mappings: 'Mappings',
  items: 'Items',
};

/** One data row with its values by (normalized) column name and its 1-based row number. */
interface TableRow {
  line: number;
  values: Map<string, Cell>;
}

export interface ImportTable {
  kind: ImportTableKind;
  /** File name, or `file › sheet` for XLSX. */
  source: string;
  rows: TableRow[];
}

export interface ImportedScale {
  type: ScaleType;
  scale: BaseScale | DerivedScale;
  /** Where the scale row came from (for messages). */
  origin: string;
  /** Column `assessment_part` (id or name of the part); undefined = part chosen in the preview. */
  part?: string;
}

export interface ImportResult {
  scales: ImportedScale[];
  /** Human readable problems (German); affected rows/values were skipped. */
  problems: string[];
}

const REQUIRED_COLUMNS: Record<ImportTableKind, string[]> = {
  scales: ['scale_id', 'type'],
  mappings: ['scale_id', 'new_value'],
  items: ['scale_id', 'item_id'],
};

/** Normalized column name: trimmed, lower case. */
function columnName(c: Cell): string {
  return String(c ?? '')
    .trim()
    .toLowerCase();
}

/** Detects the table kind from the header row; null if not an import table. */
export function detectTableKind(header: Row): ImportTableKind | null {
  const cols = new Set(header.map(columnName));
  const kinds = (Object.keys(REQUIRED_COLUMNS) as ImportTableKind[]).filter((k) =>
    REQUIRED_COLUMNS[k].every((c) => cols.has(c)),
  );
  return kinds.length === 1 ? kinds[0] : null;
}

/** Turns raw rows (first row = header) into an import table; null if the kind is not recognized. */
export function toImportTable(rows: Row[], source: string): ImportTable | null {
  const headerIndex = rows.findIndex((r) => r.some((c) => columnName(c) !== ''));
  if (headerIndex < 0) return null;
  const header = rows[headerIndex].map(columnName);
  const kind = detectTableKind(header);
  if (!kind) return null;
  const data: TableRow[] = [];
  rows.forEach((r, i) => {
    if (i <= headerIndex || !r.some((c) => text(c) !== undefined)) return;
    const values = new Map<string, Cell>();
    header.forEach((col, c) => {
      if (col && !values.has(col)) values.set(col, r[c] ?? null);
    });
    data.push({ line: i + 1, values });
  });
  return { kind, source, rows: data };
}

/** Trimmed text of a cell; undefined if empty. Numbers are converted with `String`. */
function text(c: Cell | undefined): string | undefined {
  if (c === null || c === undefined) return undefined;
  const s = String(c).trim();
  return s === '' ? undefined : s;
}

/** Number of a cell; accepts a decimal comma (`0,5`). undefined if empty, NaN if invalid. */
export function parseNumber(c: Cell | undefined): number | undefined {
  if (typeof c === 'number') return c;
  const s = text(c);
  if (s === undefined) return undefined;
  const normalized = /^[+-]?\d+,\d+$/.test(s) ? s.replace(',', '.') : s;
  return normalized.trim() === '' ? NaN : Number(normalized);
}

function languageText(
  de: string | undefined,
  en: string | undefined,
): LanguageTaggedText | undefined {
  const t: LanguageTaggedText = [];
  if (de !== undefined) t.push({ lang: 'de', value: de });
  if (en !== undefined) t.push({ lang: 'en', value: en });
  return t.length ? t : undefined;
}

/** Copy without undefined properties (optional fields are omitted). */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Order of a row: `order` column if numeric, else file order. */
function sortRows(rows: TableRow[]): TableRow[] {
  return rows
    .map((r, i) => ({ r, i, o: parseNumber(r.values.get('order')) }))
    .sort((a, b) => {
      const ao = Number.isFinite(a.o) ? a.o! : Infinity;
      const bo = Number.isFinite(b.o) ? b.o! : Infinity;
      return ao - bo || a.i - b.i;
    })
    .map((x) => x.r);
}

/** Collects problems with a location prefix. */
class Problems {
  readonly list: string[] = [];
  add(table: ImportTable, row: TableRow | null, message: string): void {
    this.list.push(
      row ? `${table.source}, Zeile ${row.line}: ${message}` : `${table.source}: ${message}`,
    );
  }
}

/** Reads a number column; reports invalid values and returns undefined for them. */
function numberAt(
  row: TableRow,
  col: string,
  table: ImportTable,
  problems: Problems,
): number | undefined {
  const n = parseNumber(row.values.get(col));
  if (n !== undefined && !Number.isFinite(n)) {
    problems.add(
      table,
      row,
      `„${text(row.values.get(col))}“ in Spalte ${col} ist keine Zahl – ignoriert`,
    );
    return undefined;
  }
  return n;
}

/** Builds scales from all tables. Rows of mappings/items tables are joined by `scale_id`. */
export function buildScales(tables: ImportTable[]): ImportResult {
  const problems = new Problems();
  const scaleRows: { table: ImportTable; row: TableRow; id: string; type: ScaleType }[] = [];
  const seen = new Set<string>();

  for (const table of tables.filter((t) => t.kind === 'scales')) {
    for (const row of table.rows) {
      const id = text(row.values.get('scale_id'));
      const type = text(row.values.get('type'))?.toLowerCase();
      if (!id) {
        problems.add(table, row, 'scale_id fehlt – Zeile übersprungen');
      } else if (type !== 'base' && type !== 'derived') {
        problems.add(
          table,
          row,
          `Typ „${type ?? ''}“ von ${id} unbekannt (erwartet base oder derived) – übersprungen`,
        );
      } else if (seen.has(id)) {
        problems.add(
          table,
          row,
          `${id} ist mehrfach angegeben – nur das erste Vorkommen wird importiert`,
        );
      } else {
        seen.add(id);
        scaleRows.push({ table, row, id, type });
      }
    }
  }

  const detailRows = (kind: 'mappings' | 'items') => {
    const byId = new Map<string, { table: ImportTable; rows: TableRow[] }[]>();
    for (const table of tables.filter((t) => t.kind === kind)) {
      for (const row of table.rows) {
        const id = text(row.values.get('scale_id'));
        const expected = kind === 'items' ? 'base' : 'derived';
        const target = scaleRows.find((s) => s.id === id);
        if (!id) problems.add(table, row, 'scale_id fehlt – Zeile übersprungen');
        else if (!target)
          problems.add(
            table,
            row,
            `Skala ${id} ist in keiner Skalen-Tabelle definiert – übersprungen`,
          );
        else if (target.type !== expected) {
          problems.add(
            table,
            row,
            `${IMPORT_TABLE_LABELS[kind]} gehören nur zu Skalen vom Typ ${expected}, ${id} ist ${target.type} – übersprungen`,
          );
        } else {
          const groups = byId.get(id) ?? [];
          let group = groups.find((g) => g.table === table);
          if (!group) groups.push((group = { table, rows: [] }));
          group.rows.push(row);
          byId.set(id, groups);
        }
      }
    }
    return byId;
  };
  const mappings = detailRows('mappings');
  const items = detailRows('items');

  const scales = scaleRows.map(({ table, row, id, type }) => ({
    type,
    origin: `${table.source}, Zeile ${row.line}`,
    part: text(row.values.get('assessment_part')),
    scale:
      type === 'base'
        ? buildBaseScale(id, table, row, items.get(id) ?? [], problems)
        : buildDerivedScale(id, table, row, mappings.get(id) ?? [], problems),
  }));
  return { scales, problems: problems.list };
}

function buildBaseScale(
  id: string,
  table: ImportTable,
  row: TableRow,
  itemGroups: { table: ImportTable; rows: TableRow[] }[],
  problems: Problems,
): BaseScale {
  const v = (c: string) => text(row.values.get(c));
  const method = (v('method') ?? '') as BaseScale['method'];
  const param = numberAt(row, 'method_parameter', table, problems);
  let methodParameters: MethodParameters | undefined;
  if (param !== undefined) {
    if (method === 'SCORE_RATIO') methodParameters = { maxValue: param };
    else if (method === 'CODE_COUNT') methodParameters = { codeValue: param };
    else
      problems.add(
        table,
        row,
        `method_parameter von ${id} wird bei Methode ${method || '(leer)'} nicht verwendet – ignoriert`,
      );
  }

  const byItem = new Map<string, ItemInScale>();
  for (const group of itemGroups) {
    for (const r of sortRows(group.rows)) {
      const itemId = text(r.values.get('item_id'));
      if (!itemId) {
        problems.add(group.table, r, `item_id von ${id} fehlt – Zeile übersprungen`);
        continue;
      }
      const item = byItem.get(itemId) ?? { id: itemId };
      const weight = numberAt(r, 'weight', group.table, problems);
      if (weight !== undefined) item.weight = weight;
      const key = text(r.values.get('parameter_key'));
      const value = text(r.values.get('parameter_value'));
      if (key) {
        item.parameters = [...(item.parameters ?? []), compact({ key: key as never, value })];
      } else if (value !== undefined) {
        problems.add(
          group.table,
          r,
          `parameter_value ohne parameter_key bei ${itemId} – ignoriert`,
        );
      }
      byItem.set(itemId, item);
    }
  }

  return compact<BaseScale>({
    id,
    name: languageText(v('name_de'), v('name_en')),
    description: languageText(v('description_de'), v('description_en')),
    method,
    methodParameters,
    items: [...byItem.values()],
    minItemNumber: numberAt(row, 'min_item_number', table, problems),
  });
}

function buildDerivedScale(
  id: string,
  table: ImportTable,
  row: TableRow,
  mappingGroups: { table: ImportTable; rows: TableRow[] }[],
  problems: Problems,
): DerivedScale {
  const v = (c: string) => text(row.values.get(c));
  const sources = (v('sources') ?? '')
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s !== '');

  const mappings: Mapping[] = [];
  for (const group of mappingGroups) {
    for (const r of sortRows(group.rows)) {
      const m = (c: string) => text(r.values.get(c));
      const parameters = [...r.values.keys()]
        .filter((k) => /^param_\d+$/.test(k))
        .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))
        .map((k) => m(k))
        .filter((p): p is string => p !== undefined);
      mappings.push({
        method: (m('method') ?? '') as Mapping['method'],
        parameters,
        newValue: newValue(r, '', group.table, problems),
      });
    }
  }

  const hasElse = [...row.values.keys()].some(
    (k) => k.startsWith('else_') && text(row.values.get(k)) !== undefined,
  );
  return compact<DerivedScale>({
    id,
    name: languageText(v('name_de'), v('name_en')) ?? [],
    description: languageText(v('description_de'), v('description_en')),
    sources,
    method: v('method') as DerivedScale['method'] | undefined,
    publicVocabularyUrl: v('public_vocabulary_url'),
    mappings: mappings.length ? mappings : undefined,
    mappingsElse: hasElse ? newValue(row, 'else_', table, problems) : undefined,
  });
}

/** New value from columns `<prefix>new_value`, `<prefix>label_de`, … (prefix '' or 'else_'). */
function newValue(row: TableRow, prefix: string, table: ImportTable, problems: Problems): NewValue {
  const v = (c: string) => text(row.values.get(prefix + c));
  const value = numberAt(row, `${prefix}new_value`, table, problems);
  if (value === undefined && parseNumber(row.values.get(`${prefix}new_value`)) === undefined) {
    problems.add(table, row, `${prefix}new_value fehlt`);
  }
  return compact<NewValue>({
    value: value as number,
    label: languageText(v('label_de'), v('label_en')),
    description: languageText(v('description_de'), v('description_en')),
    publicVocabularyEntry: v('public_vocabulary_entry'),
  });
}

/** Structural equality of JSON values (object key order ignored). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => jsonEqual(x, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const bkeys = Object.keys(bo).filter((k) => bo[k] !== undefined);
  return keys.length === bkeys.length && keys.every((k) => jsonEqual(ao[k], bo[k]));
}

/** Short German description of what differs between an existing and an imported scale. */
export function describeDifferences(existing: unknown, imported: unknown): string[] {
  const a = (existing ?? {}) as Record<string, unknown>;
  const b = (imported ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys
    .filter((k) => !jsonEqual(a[k], b[k]))
    .map((k) => {
      const x = a[k];
      const y = b[k];
      if (Array.isArray(x) && Array.isArray(y) && x.length !== y.length) {
        return `${k}: ${x.length} → ${y.length} Einträge`;
      }
      if (Array.isArray(x) && Array.isArray(y)) return `${k}: Inhalt geändert`;
      return `${k}: ${short(x)} → ${short(y)}`;
    });
}

function short(v: unknown): string {
  if (v === undefined) return '(nicht gesetzt)';
  const s = JSON.stringify(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}
