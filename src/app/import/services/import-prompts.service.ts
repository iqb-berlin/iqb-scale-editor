import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ScaleType } from '../../shared/model/scale-type';
import { ImportConflictDialog } from '../dialogs/import-conflict-dialog';
import { ImportPreviewDialog } from '../dialogs/import-preview-dialog';

export interface ImportPreviewData {
  fileNames: string[];
  /** Recognized tables, e.g. "scales.csv (Skalen, 4 Zeilen)". */
  tables: string[];
  baseCount: number;
  derivedCount: number;
  /** Scales without (valid) `assessment_part`; they go to the part chosen here. */
  withoutPartCount: number;
  problems: string[];
  parts: { index: number; label: string }[];
  defaultPart: number;
}

export interface ImportConflictData {
  id: string;
  /** 1-based number of this question and number of questions. */
  position: number;
  total: number;
  existingType: ScaleType;
  importedType: ScaleType;
  partLabel: string;
  origin: string;
  differences: string[];
}

export type ConflictDecision = 'replace' | 'skip' | 'cancel';

/** Modal questions of the import (DEC-034); replaceable in tests. */
@Injectable({ providedIn: 'root' })
export class ImportPrompts {
  private readonly dialog = inject(MatDialog);

  /** Preview; resolves with the target part for scales without part, null on cancel. */
  async confirmImport(data: ImportPreviewData): Promise<number | null> {
    const ref = this.dialog.open<ImportPreviewDialog, ImportPreviewData, number>(
      ImportPreviewDialog,
      {
        data,
        width: '640px',
        maxWidth: '95vw',
      },
    );
    const part = await firstValueFrom(ref.afterClosed());
    return typeof part === 'number' ? part : null;
  }

  /** Asks what to do with one scale already in the index; closing the dialog cancels the import. */
  async resolveConflict(data: ImportConflictData): Promise<ConflictDecision> {
    const ref = this.dialog.open<ImportConflictDialog, ImportConflictData, ConflictDecision>(
      ImportConflictDialog,
      {
        data,
        width: '560px',
        maxWidth: '95vw',
        disableClose: true,
      },
    );
    return (await firstValueFrom(ref.afterClosed())) ?? 'cancel';
  }
}
