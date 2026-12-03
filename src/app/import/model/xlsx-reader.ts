import { Cell, Row } from './csv-reader';
import { readZip } from './zip-reader';

export interface Sheet {
  name: string;
  rows: Row[];
}

/**
 * Reads all worksheets of an XLSX file as rows of cell values (shared/inline strings, numbers,
 * booleans). Formulas yield their cached value; formatting and dates are not interpreted.
 */
export async function readXlsx(data: Uint8Array): Promise<Sheet[]> {
  const files = await readZip(data);
  const text = (path: string): string | null => {
    const bytes = files.get(path);
    return bytes ? new TextDecoder().decode(bytes) : null;
  };
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('Keine Excel-Arbeitsmappe (xl/workbook.xml fehlt).');

  const targets = new Map<string, string>();
  const rels = text('xl/_rels/workbook.xml.rels');
  if (rels) {
    for (const rel of elements(parseXml(rels), 'Relationship')) {
      targets.set(rel.getAttribute('Id') ?? '', resolveTarget(rel.getAttribute('Target') ?? ''));
    }
  }
  const sharedXml = text('xl/sharedStrings.xml');
  const shared = sharedXml ? elements(parseXml(sharedXml), 'si').map(stringItemText) : [];

  return elements(parseXml(workbook), 'sheet').map((sheet, i) => {
    const relId = sheet.getAttribute('r:id') ?? '';
    const path = targets.get(relId) ?? `xl/worksheets/sheet${i + 1}.xml`;
    const xml = text(path);
    return {
      name: sheet.getAttribute('name') ?? `Sheet${i + 1}`,
      rows: xml ? readRows(parseXml(xml), shared) : [],
    };
  });
}

function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length)
    throw new Error('Beschädigte Excel-Datei (XML).');
  return doc;
}

/** Elements by local name, regardless of namespace prefix. */
function elements(root: Document | Element, localName: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', localName));
}

/** Relationship targets are relative to `xl/` unless absolute. */
function resolveTarget(target: string): string {
  return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
}

/** Text of a shared/inline string item: all `<t>` except phonetic runs (`<rPh>`). */
function stringItemText(si: Element): string {
  return elements(si, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('');
}

function readRows(doc: Document, shared: string[]): Row[] {
  const rows: Row[] = [];
  let nextRow = 0;
  for (const rowEl of elements(doc, 'row')) {
    const r = Number(rowEl.getAttribute('r'));
    const rowIndex = Number.isInteger(r) && r > 0 ? r - 1 : nextRow;
    nextRow = rowIndex + 1;
    const row: Row = [];
    let nextCol = 0;
    for (const c of elements(rowEl, 'c')) {
      const ref = c.getAttribute('r');
      const col = ref ? columnIndex(ref) : nextCol;
      nextCol = col + 1;
      row[col] = cellValue(c, shared);
    }
    rows[rowIndex] = Array.from(row, (v) => v ?? null);
  }
  return Array.from(rows, (r) => r ?? []);
}

/** Zero-based column of a cell reference like `AB12`. */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

function cellValue(c: Element, shared: string[]): Cell {
  const type = c.getAttribute('t');
  if (type === 'inlineStr') {
    const is = elements(c, 'is')[0];
    return is ? stringItemText(is) : null;
  }
  const v = elements(c, 'v')[0]?.textContent ?? null;
  if (v === null) return null;
  switch (type) {
    case 's':
      return shared[Number(v)] ?? null;
    case 'str':
    case 'e':
      return v;
    case 'b':
      return v === '1';
    default: {
      const n = Number(v);
      return Number.isFinite(n) ? n : v;
    }
  }
}
