// ─── Competency questions on the demo project ───────────────────────────────
// Expected answers over resources/sample-project, loaded from disk through
// the real ArtifactStore with the CLI's `vscode` shim — the same path the
// `aac` CLI and git hook use. If an answer changes, either the demo data or
// the validation model changed; update deliberately.

import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

vi.mock('vscode', () => vi.importActual('../cli/vscode-shim'));

import { loadProjectFromFolder } from './load-project';
import { buildProjectIndex } from './project-index';
import type { ProjectIndex } from './project-index';
import { traceElement, unimplementedRequirements, unverifiedRequirements } from './queries';
import { validateIndex } from './validate';
import { nextUp } from './next-up';

const SAMPLE = path.resolve(__dirname, '../../resources/sample-project');
let index: ProjectIndex;

beforeAll(async () => {
  index = buildProjectIndex(await loadProjectFromFolder(SAMPLE));
});

describe('demo project (TaskFlow Pro)', () => {
  it('loads read-only: the demo project on disk is left untouched', async () => {
    const shim = (await import('vscode')) as unknown as { skippedWrites: string[] }; // the shim, via vi.mock
    expect(shim.skippedWrites.length).toBeGreaterThan(0); // the loader did try to migrate
    expect(fs.existsSync(path.join(SAMPLE, 'solutioning', 'requirements.json'))).toBe(false);
  });

  it('loads every requirement, epic, story and test case', () => {
    expect(index.requirements.size).toBe(11); // epics inventory + prd.json (adds NFR-4)
    expect(index.epics.size).toBe(4);
    expect(index.stories.size).toBe(12);
    expect(index.testCases.size).toBe(19); // test-cases.json + test-design coverage plans
  });

  it('CQ: which requirements does no test case verify?', () => {
    expect(unverifiedRequirements(index).map(r => r.id)).toEqual(['FR-5', 'NFR-2', 'NFR-3', 'NFR-4', 'ADD-1']);
  });

  it('CQ: which requirements does no epic or story implement?', () => {
    expect(unimplementedRequirements(index).map(r => r.id)).toEqual(['NFR-3', 'NFR-4']);
  });

  it('CQ: what traces to FR-1, and what does S-1.1 trace to?', () => {
    const down = traceElement(index, 'FR-1')!.filter(r => r.direction === 'downstream').map(r => r.id);
    expect(down).toEqual(expect.arrayContaining(['EPIC-1', 'S-1.1', 'S-1.2']));
    const up = traceElement(index, 'S-1.1')!.filter(r => r.direction === 'upstream').map(r => r.id);
    expect(up).toEqual(expect.arrayContaining(['EPIC-1', 'FR-1', 'NFR-1']));
  });

  it('validate: no errors, and every warning is a gap the demo really has', () => {
    const report = validateIndex(index);
    expect(report.findings.filter(f => f.severity === 'error')).toEqual([]);
    expect(report.findings.map(f => `${f.ruleId} ${f.artifactId}`)).toEqual([
      'unverified-requirement FR-5',
      'unverified-requirement NFR-2',
      'unverified-requirement NFR-3',
      'unverified-requirement NFR-4',
      'unverified-requirement ADD-1',
      'unimplemented-requirement NFR-3',
      'unimplemented-requirement NFR-4',
    ]);
  });

  it('CQ: what does the process say to do next?', () => {
    expect(nextUp(index).map(r => `${r.rank} ${r.role} ${r.id}`)).toEqual([
      '2 pm NFR-3',
      '2 pm NFR-4',
      '5 tester FR-5',
      '5 tester NFR-2',
      '5 tester NFR-3',
      '5 tester NFR-4',
      '5 tester ADD-1',
    ]);
  });
});
