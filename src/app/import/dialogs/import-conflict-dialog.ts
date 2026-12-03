import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { ScaleType } from '../../shared/model/scale-type';
import type { ImportConflictData } from '../services/import-prompts.service';

/** Asks per scale what to do when its id already exists in the index (DEC-034). */
@Component({
  selector: 'app-import-conflict-dialog',
  imports: [MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>Skala bereits vorhanden ({{ data.position }}/{{ data.total }})</h2>
    <mat-dialog-content>
      <p data-testid="conflict-text">
        Die {{ labels[data.existingType] }} <strong>{{ data.id }}</strong> ist bereits im Index
        (Teil „{{ data.partLabel }}“).
        @if (data.existingType !== data.importedType) {
          Die importierte Skala ist eine {{ labels[data.importedType] }}.
        }
      </p>
      <p class="origin">Import aus: {{ data.origin }}</p>
      @if (data.differences.length) {
        <div>Unterschiede (vorhanden → Import):</div>
        <ul class="diff" data-testid="conflict-differences">
          @for (d of data.differences; track $index) {
            <li>{{ d }}</li>
          }
        </ul>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" data-testid="conflict-cancel" mat-dialog-close="cancel">
        Import abbrechen
      </button>
      <button mat-stroked-button type="button" data-testid="conflict-skip" mat-dialog-close="skip">
        Überspringen
      </button>
      <button
        mat-flat-button
        type="button"
        data-testid="conflict-replace"
        mat-dialog-close="replace"
      >
        Ersetzen
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .origin {
      font-size: 13px;
      opacity: 0.8;
    }
    .diff {
      margin: 4px 0 0;
      padding-left: 20px;
      font-family: monospace;
      font-size: 13px;
      word-break: break-word;
    }
  `,
})
export class ImportConflictDialog {
  protected readonly data = inject<ImportConflictData>(MAT_DIALOG_DATA);
  /** Labels for use inside a sentence. */
  protected readonly labels: Record<ScaleType, string> = {
    base: 'Basis-Skala',
    derived: 'abgeleitete Skala',
  };
}
