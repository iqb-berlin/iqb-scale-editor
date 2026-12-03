import { TestBed } from '@angular/core/testing';
import { ImportConflictData, ImportPreviewData, ImportPrompts } from './import-prompts.service';

const PREVIEW: ImportPreviewData = {
  fileNames: ['a.xlsx'],
  tables: ['a.xlsx › scales (Skalen, 2 Zeilen)'],
  baseCount: 1,
  derivedCount: 1,
  withoutPartCount: 2,
  problems: ['a.xlsx › scales, Zeile 3: Hinweis'],
  parts: [
    { index: 0, label: 'Teil 1' },
    { index: 1, label: 'Teil 2' },
  ],
  defaultPart: 1,
};
const CONFLICT: ImportConflictData = {
  id: 'S1',
  position: 1,
  total: 3,
  existingType: 'base',
  importedType: 'derived',
  partLabel: 'Teil 1',
  origin: 'scales.csv, Zeile 2',
  differences: ['Typ: Basis-Skala → Abgeleitete Skala'],
};

/** Waits for the dialog to render and returns the element with the test id. */
async function byTestId(id: string): Promise<HTMLElement> {
  for (let i = 0; i < 20; i++) {
    TestBed.tick();
    const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    if (el) return el;
    await new Promise((r) => setTimeout(r));
  }
  throw new Error(`${id} not found`);
}

describe('Import dialogs (REQ-018)', () => {
  let prompts: ImportPrompts;
  beforeEach(() => (prompts = TestBed.inject(ImportPrompts)));
  afterEach(() =>
    document.querySelectorAll('.cdk-overlay-container').forEach((e) => (e.innerHTML = '')),
  );

  it('TC-300 preview shows counts and problems; confirm returns the default part, cancel null', async () => {
    let result = prompts.confirmImport(PREVIEW);
    expect((await byTestId('import-counts')).textContent).toContain('1');
    expect((await byTestId('import-problems')).textContent).toContain('Zeile 3: Hinweis');
    (await byTestId('import-confirm')).click();
    expect(await result).toBe(1);

    result = prompts.confirmImport({ ...PREVIEW, defaultPart: 7 });
    (await byTestId('import-cancel')).click();
    expect(await result).toBeNull();
  });

  it('TC-301 preview without scales cannot be confirmed', async () => {
    void prompts.confirmImport({ ...PREVIEW, baseCount: 0, derivedCount: 0 });
    expect(((await byTestId('import-confirm')) as HTMLButtonElement).disabled).toBe(true);
  });

  it('TC-311 part selection only if some scales have no assessment_part', async () => {
    void prompts.confirmImport(PREVIEW);
    expect(await byTestId('import-part')).toBeTruthy();
    (await byTestId('import-cancel')).click();
    await new Promise((r) => setTimeout(r));
    document.querySelectorAll('.cdk-overlay-container').forEach((e) => (e.innerHTML = ''));

    const result = prompts.confirmImport({ ...PREVIEW, withoutPartCount: 0 });
    await byTestId('import-part-hint');
    expect(document.querySelector('[data-testid="import-part"]')).toBeNull();
    (await byTestId('import-confirm')).click();
    expect(await result).toBe(1);
  });

  it('TC-302 conflict dialog shows scale, types, differences and returns the chosen action', async () => {
    for (const action of ['replace', 'skip', 'cancel'] as const) {
      const result = prompts.resolveConflict(CONFLICT);
      const text = (await byTestId('conflict-text')).textContent!;
      expect(text).toContain('Basis-Skala');
      expect(text).toContain('S1');
      expect(text).toContain('abgeleitete Skala');
      expect((await byTestId('conflict-differences')).textContent).toContain('Typ:');
      (await byTestId(`conflict-${action}`)).click();
      expect(await result).toBe(action);
    }
  });
});
