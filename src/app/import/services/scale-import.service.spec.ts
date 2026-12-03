import { TestBed } from '@angular/core/testing';
import { makeIndex } from '../../../testing/fixtures-index';
import { VALID_BASE_WLE_SCALE } from '../../../testing/fixtures-base';
import { VALID_DERIVED_MAP_SCALE } from '../../../testing/fixtures';
import { BaseScale } from '../../base/model/base-scale.model';
import { DerivedScale } from '../../derived/model/derived-scale.model';
import { IndexWorkspaceService } from '../../index/services/index-workspace.service';
import { ImportResult } from '../model/scale-import';
import {
  ConflictDecision,
  ImportConflictData,
  ImportPreviewData,
  ImportPrompts,
} from './import-prompts.service';
import { findPart, ScaleImportService, summaryText } from './scale-import.service';

class FakePrompts {
  preview: ImportPreviewData | null = null;
  part: number | null = 0;
  questions: ImportConflictData[] = [];
  answers: ConflictDecision[] = [];
  async confirmImport(data: ImportPreviewData) {
    this.preview = data;
    return this.part;
  }
  async resolveConflict(data: ImportConflictData) {
    this.questions.push(data);
    return this.answers.shift() ?? 'cancel';
  }
}

const NEW_BASE: BaseScale = { id: 'new.base', method: 'SCORE_SUM', items: [{ id: 'U1.i1' }] };
const NEW_DERIVED: DerivedScale = {
  id: 'new.derived',
  name: [{ lang: 'de', value: 'N' }],
  sources: ['new.base'],
};
const CHANGED_BASE: BaseScale = { ...structuredClone(VALID_BASE_WLE_SCALE), method: 'SCORE_SUM' };
const CHANGED_DERIVED: DerivedScale = {
  ...structuredClone(VALID_DERIVED_MAP_SCALE),
  sources: ['other'],
};

/** Scale with an `assessment_part` value from the file. */
function inPart(scale: BaseScale | DerivedScale, part: string) {
  return { scale, part };
}

function result(
  ...scales: (BaseScale | DerivedScale | { scale: BaseScale | DerivedScale; part: string })[]
): ImportResult {
  return {
    scales: scales.map((entry) => {
      const { scale, part } = 'part' in entry ? entry : { scale: entry, part: undefined };
      return { type: 'items' in scale ? 'base' : 'derived', scale, origin: 'test, Zeile 2', part };
    }),
    problems: ['a problem'],
  };
}

describe('ScaleImportService (REQ-018)', () => {
  let ws: IndexWorkspaceService;
  let service: ScaleImportService;
  let prompts: FakePrompts;

  beforeEach(() => {
    prompts = new FakePrompts();
    TestBed.configureTestingModule({ providers: [{ provide: ImportPrompts, useValue: prompts }] });
    ws = TestBed.inject(IndexWorkspaceService);
    service = TestBed.inject(ScaleImportService);
    ws.load(makeIndex(), 'index.json', null);
  });

  it('TC-290 preview shows counts, problems, parts; new scales go to the chosen part', async () => {
    prompts.part = 1;
    const summary = await service.importResult(result(NEW_BASE, NEW_DERIVED), [], ['a.xlsx']);
    expect(prompts.preview).toMatchObject({
      fileNames: ['a.xlsx'],
      baseCount: 1,
      derivedCount: 1,
      withoutPartCount: 2,
      problems: ['a problem'],
      parts: [
        { index: 0, label: 'Teil 1' },
        { index: 1, label: 'Part 2' },
      ],
      defaultPart: 0,
    });
    expect(prompts.questions).toEqual([]);
    expect(summary).toEqual({ added: 2, replaced: 0, skipped: 0, unchanged: 0 });
    const part2 = ws.index()!.assessmentParts![1];
    expect(part2.baseScales).toEqual([NEW_BASE]);
    expect(part2.derivedScales).toEqual([NEW_DERIVED]);
    expect(ws.dirty()).toBe(true);
  });

  it('TC-291 cancelling the preview changes nothing', async () => {
    prompts.part = null;
    expect(await service.importResult(result(NEW_BASE), [], [])).toBeNull();
    expect(ws.dirty()).toBe(false);
    expect(ws.index()!.assessmentParts![1].baseScales).toBeUndefined();
  });

  it('TC-292 asks once per existing scale; replace and skip are applied in place', async () => {
    prompts.answers = ['replace', 'skip'];
    const summary = await service.importResult(
      result(CHANGED_BASE, NEW_BASE, CHANGED_DERIVED),
      [],
      [],
    );
    expect(prompts.questions.map((q) => [q.id, q.position, q.total, q.partLabel])).toEqual([
      [VALID_BASE_WLE_SCALE.id, 1, 2, 'Teil 1'],
      [VALID_DERIVED_MAP_SCALE.id, 2, 2, 'Teil 1'],
    ]);
    expect(prompts.questions[0].differences).toEqual(['method: "WLE" → "SCORE_SUM"']);
    expect(summary).toEqual({ added: 1, replaced: 1, skipped: 1, unchanged: 0 });
    const part1 = ws.index()!.assessmentParts![0];
    expect(part1.baseScales).toEqual([CHANGED_BASE, NEW_BASE]);
    expect(part1.derivedScales).toEqual([VALID_DERIVED_MAP_SCALE]);
  });

  it('TC-293 identical scales are not asked about and stay unchanged', async () => {
    const summary = await service.importResult(
      result(structuredClone(VALID_BASE_WLE_SCALE)),
      [],
      [],
    );
    expect(prompts.questions).toEqual([]);
    expect(summary).toEqual({ added: 0, replaced: 0, skipped: 0, unchanged: 1 });
  });

  it('TC-294 "Import abbrechen" in a question discards all decisions', async () => {
    prompts.answers = ['replace', 'cancel'];
    expect(
      await service.importResult(result(NEW_BASE, CHANGED_BASE, CHANGED_DERIVED), [], []),
    ).toBeNull();
    expect(ws.dirty()).toBe(false);
    expect(JSON.parse(ws.serialize())).toEqual(makeIndex());
  });

  it('TC-295 same id with other type: question names both types; replace moves it to the other list', async () => {
    prompts.answers = ['replace'];
    const asDerived: DerivedScale = {
      id: VALID_BASE_WLE_SCALE.id,
      name: [{ lang: 'de', value: 'X' }],
      sources: ['a'],
    };
    await service.importResult(result(asDerived), [], []);
    expect(prompts.questions[0]).toMatchObject({ existingType: 'base', importedType: 'derived' });
    expect(prompts.questions[0].differences).toEqual(['Typ: Basis-Skala → Abgeleitete Skala']);
    const part1 = ws.index()!.assessmentParts![0];
    expect(part1.baseScales).toBeUndefined();
    expect(part1.derivedScales).toEqual([VALID_DERIVED_MAP_SCALE, asDerived]);
  });

  it('TC-296 summary text', () => {
    expect(summaryText({ added: 2, replaced: 1, skipped: 0, unchanged: 3 })).toBe(
      'Import: 2 neu, 1 ersetzt, 0 übersprungen, 3 unverändert.',
    );
  });

  it('TC-304 assessment_part (id or name) places new scales; others go to the chosen part', async () => {
    prompts.part = 0;
    const named = { ...NEW_DERIVED, id: 'named' };
    await service.importResult(
      result(inPart(NEW_BASE, 'part2'), inPart(named, ' part 2 '), NEW_DERIVED),
      [],
      [],
    );
    expect(prompts.preview!.withoutPartCount).toBe(1);
    const [p1, p2] = ws.index()!.assessmentParts!;
    expect(p2.baseScales).toEqual([NEW_BASE]);
    expect(p2.derivedScales).toEqual([named]);
    expect(p1.derivedScales).toEqual([VALID_DERIVED_MAP_SCALE, NEW_DERIVED]);
  });

  it('TC-305 unknown assessment_part is reported and treated as not given', async () => {
    prompts.part = 1;
    await service.importResult(result(inPart(NEW_BASE, 'nope')), [], []);
    expect(prompts.preview!.problems).toEqual([
      'a problem',
      'test, Zeile 2: Assessment-Teil „nope“ von new.base ist nicht im Index – es gilt der gewählte Teil',
    ]);
    expect(prompts.preview!.withoutPartCount).toBe(1);
    expect(ws.index()!.assessmentParts![1].baseScales).toEqual([NEW_BASE]);
  });

  it('TC-306 existing scale with another assessment_part: asked even if identical, replace moves it', async () => {
    prompts.answers = ['replace'];
    const same = structuredClone(VALID_BASE_WLE_SCALE);
    const summary = await service.importResult(result(inPart(same, 'part2')), [], []);
    expect(prompts.questions[0].differences).toEqual(['Assessment-Teil: Teil 1 → Part 2']);
    expect(summary).toMatchObject({ replaced: 1 });
    const [p1, p2] = ws.index()!.assessmentParts!;
    expect(p1.baseScales).toBeUndefined();
    expect(p2.baseScales).toEqual([same]);
  });

  it('TC-307 existing scale in the named part stays in place; without part it is not moved', async () => {
    const summary = await service.importResult(
      result(inPart(structuredClone(VALID_BASE_WLE_SCALE), 'part1')),
      [],
      [],
    );
    expect(summary).toMatchObject({ unchanged: 1 });
    prompts.part = 1;
    prompts.answers = ['replace'];
    await service.importResult(result(CHANGED_BASE), [], []);
    expect(ws.index()!.assessmentParts![0].baseScales).toEqual([CHANGED_BASE]);
  });

  it('TC-308 findPart matches id before name, trimmed and case-insensitive', () => {
    const parts = [
      { index: 0, id: 'a', label: 'B', scales: { base: [], derived: [] } },
      { index: 1, id: 'b', label: 'Zwei', scales: { base: [], derived: [] } },
    ];
    expect(findPart(parts, ' B ')).toBe(1);
    expect(findPart(parts, 'zwei')).toBe(1);
    expect(findPart(parts, 'A')).toBe(0);
    expect(findPart(parts, 'x')).toBeUndefined();
  });
});
