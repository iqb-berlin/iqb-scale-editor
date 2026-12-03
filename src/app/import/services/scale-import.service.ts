import { inject, Injectable } from '@angular/core';
import {
  ImportOp,
  IndexPartView,
  IndexWorkspaceService,
} from '../../index/services/index-workspace.service';
import { SCALE_TYPE_LABELS } from '../../shared/model/scale-type';
import { decodeText, parseCsv } from '../model/csv-reader';
import {
  buildScales,
  describeDifferences,
  ImportResult,
  ImportTable,
  IMPORT_TABLE_LABELS,
  jsonEqual,
  toImportTable,
} from '../model/scale-import';
import { readXlsx } from '../model/xlsx-reader';
import { ImportPrompts } from './import-prompts.service';

/** Summary of a finished import (null = cancelled). */
export interface ImportSummary {
  added: number;
  replaced: number;
  skipped: number;
  unchanged: number;
}

/** Tables read from the chosen files, plus problems found while reading. */
export interface ReadOutcome {
  tables: ImportTable[];
  problems: string[];
}

/** XLSX files start with the ZIP signature `PK\x03\x04`. */
function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Reads CSV and XLSX files into import tables (REQ-018). */
export async function readImportFiles(files: File[]): Promise<ReadOutcome> {
  const tables: ImportTable[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      if (isZip(bytes) || /\.xlsx$/i.test(file.name)) {
        for (const sheet of await readXlsx(bytes)) {
          const source = `${file.name} › ${sheet.name}`;
          const table = toImportTable(sheet.rows, source);
          if (table) tables.push(table);
          else if (sheet.rows.length)
            problems.push(`${source}: Tabelle nicht erkannt (Kopfzeile) – ignoriert`);
        }
      } else {
        const table = toImportTable(parseCsv(decodeText(bytes)), file.name);
        if (table) tables.push(table);
        else problems.push(`${file.name}: Tabelle nicht erkannt (Kopfzeile) – ignoriert`);
      }
    } catch (e) {
      problems.push(`${file.name}: ${(e as Error).message}`);
    }
  }
  return { tables, problems };
}

/**
 * Imports scales from CSV/XLSX files into the opened index (REQ-018, DEC-033, DEC-034):
 * preview with target part for scales without `assessment_part` → per scale already in the index
 * a question (replace/skip/cancel)
 * → all changes applied at once. Identical scales are left alone without asking.
 */
@Injectable({ providedIn: 'root' })
export class ScaleImportService {
  private readonly ws = inject(IndexWorkspaceService);
  private readonly prompts = inject(ImportPrompts);

  async importFiles(files: File[]): Promise<ImportSummary | null> {
    const read = await readImportFiles(files);
    const built = buildScales(read.tables);
    const result: ImportResult = {
      scales: built.scales,
      problems: [...read.problems, ...built.problems],
    };
    return this.importResult(
      result,
      read.tables,
      files.map((f) => f.name),
    );
  }

  /** Runs the dialogs for an already built result (separate for tests). */
  async importResult(
    result: ImportResult,
    tables: ImportTable[],
    fileNames: string[],
  ): Promise<ImportSummary | null> {
    const parts = this.ws.parts();
    if (parts.length === 0) throw new Error('Der Index enthält keine Assessment-Teile.');

    // part given in the file (id or name); unknown → reported, treated as not given
    const problems = [...result.problems];
    const specifiedPart = result.scales.map((s) => {
      if (s.part === undefined) return undefined;
      const p = findPart(parts, s.part);
      if (p === undefined) {
        problems.push(
          `${s.origin}: Assessment-Teil „${s.part}“ von ${s.scale.id} ist nicht im Index – es gilt der gewählte Teil`,
        );
      }
      return p;
    });

    const targetPart = await this.prompts.confirmImport({
      fileNames,
      tables: tables.map(
        (t) => `${t.source} (${IMPORT_TABLE_LABELS[t.kind]}, ${t.rows.length} Zeilen)`,
      ),
      baseCount: result.scales.filter((s) => s.type === 'base').length,
      derivedCount: result.scales.filter((s) => s.type === 'derived').length,
      withoutPartCount: specifiedPart.filter((p) => p === undefined).length,
      problems,
      parts: parts.map((p) => ({ index: p.index, label: p.label })),
      defaultPart: this.ws.selected()?.part ?? 0,
    });
    if (targetPart === null) return null;

    const summary: ImportSummary = { added: 0, replaced: 0, skipped: 0, unchanged: 0 };
    const ops: ImportOp[] = [];
    const planned = result.scales.map((imported, i) => {
      const existing = this.ws.findById(imported.scale.id)[0];
      const part = specifiedPart[i];
      // existing scales stay in their part unless the file names another one
      const moves = !!existing && part !== undefined && part !== existing.part;
      const identical =
        !!existing &&
        !moves &&
        existing.type === imported.type &&
        jsonEqual(existing.scale, imported.scale);
      return { imported, existing, part, moves, identical };
    });
    const conflictCount = planned.filter((p) => p.existing && !p.identical).length;
    let asked = 0;

    for (const { imported, existing, part, moves, identical } of planned) {
      if (!existing) {
        ops.push({
          kind: 'add',
          part: part ?? targetPart,
          type: imported.type,
          scale: imported.scale,
        });
        summary.added++;
        continue;
      }
      if (identical) {
        summary.unchanged++;
        continue;
      }
      asked++;
      const differences =
        existing.type === imported.type
          ? describeDifferences(existing.scale, imported.scale)
          : [`Typ: ${SCALE_TYPE_LABELS[existing.type]} → ${SCALE_TYPE_LABELS[imported.type]}`];
      if (moves) {
        differences.unshift(
          `Assessment-Teil: ${parts[existing.part]?.label} → ${parts[part!]?.label}`,
        );
      }
      const decision = await this.prompts.resolveConflict({
        id: imported.scale.id,
        position: asked,
        total: conflictCount,
        existingType: existing.type,
        importedType: imported.type,
        partLabel: parts[existing.part]?.label ?? '',
        origin: imported.origin,
        differences,
      });
      if (decision === 'cancel') return null;
      if (decision === 'replace') {
        ops.push({
          kind: 'replace',
          ref: existing,
          type: imported.type,
          scale: imported.scale,
          part,
        });
        summary.replaced++;
      } else {
        summary.skipped++;
      }
    }

    this.ws.applyImport(ops);
    return summary;
  }
}

/** Part index by id or name (trimmed, case-insensitive; id first). */
export function findPart(parts: IndexPartView[], value: string): number | undefined {
  const v = value.trim().toLowerCase();
  return (
    parts.find((p) => p.id.toLowerCase() === v) ?? parts.find((p) => p.label.toLowerCase() === v)
  )?.index;
}

/** German one-line summary for a snackbar. */
export function summaryText(s: ImportSummary): string {
  return `Import: ${s.added} neu, ${s.replaced} ersetzt, ${s.skipped} übersprungen, ${s.unchanged} unverändert.`;
}
