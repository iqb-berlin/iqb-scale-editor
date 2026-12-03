import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import type { ImportPreviewData } from '../services/import-prompts.service';

/** Import preview: recognized tables, scale counts, problems and target part for new scales. */
@Component({
  selector: 'app-import-preview-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  template: `
    <h2 mat-dialog-title>Skalen importieren</h2>
    <mat-dialog-content>
      <p data-testid="import-counts">
        Gefunden: <strong>{{ data.baseCount }}</strong> Basis-Skala/-Skalen,
        <strong>{{ data.derivedCount }}</strong> abgeleitete Skala/Skalen.
      </p>
      @if (data.tables.length) {
        <ul class="tables">
          @for (t of data.tables; track $index) {
            <li>{{ t }}</li>
          }
        </ul>
      }
      @if (data.problems.length) {
        <div class="problems" data-testid="import-problems">
          <div class="problems-head">
            <mat-icon>warning</mat-icon> {{ data.problems.length }} Hinweis(e)
          </div>
          <ul>
            @for (p of data.problems; track $index) {
              <li>{{ p }}</li>
            }
          </ul>
        </div>
      }
      @if (total > 0) {
        @if (data.withoutPartCount > 0) {
          @if (data.parts.length > 1) {
            <mat-form-field class="part" subscriptSizing="dynamic">
              <mat-label
                >Assessment-Teil für {{ data.withoutPartCount }} neue Skala/Skalen ohne
                Teil-Angabe</mat-label
              >
              <mat-select
                data-testid="import-part"
                [value]="part()"
                (valueChange)="part.set($event)"
              >
                @for (p of data.parts; track p.index) {
                  <mat-option [value]="p.index">{{ p.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          } @else {
            <p>Neue Skalen ohne Teil-Angabe werden in „{{ data.parts[0].label }}“ angelegt.</p>
          }
        }
        <p class="hint" data-testid="import-part-hint">
          Skalen mit Spalte <code>assessment_part</code> (ID oder Name des Teils) kommen in diesen
          Teil. Bereits vorhandene Skalen (gleiche ID) werden einzeln abgefragt; identische bleiben
          unverändert.
        </p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close data-testid="import-cancel">
        Abbrechen
      </button>
      <button
        mat-flat-button
        type="button"
        data-testid="import-confirm"
        [disabled]="total === 0"
        [mat-dialog-close]="part()"
      >
        Importieren
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .tables {
      margin: 0 0 12px;
      padding-left: 20px;
    }
    .problems {
      margin: 8px 0 16px;
      max-height: 220px;
      overflow: auto;
      font-size: 13px;
    }
    .problems-head {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 500;
    }
    .problems ul {
      margin: 4px 0 0;
      padding-left: 20px;
    }
    .part {
      width: 100%;
      margin-top: 8px;
    }
    .hint {
      font-size: 13px;
      opacity: 0.8;
    }
  `,
})
export class ImportPreviewDialog {
  protected readonly data = inject<ImportPreviewData>(MAT_DIALOG_DATA);
  protected readonly total = this.data.baseCount + this.data.derivedCount;
  protected readonly part = signal(
    this.data.parts.some((p) => p.index === this.data.defaultPart)
      ? this.data.defaultPart
      : (this.data.parts[0]?.index ?? 0),
  );
}
