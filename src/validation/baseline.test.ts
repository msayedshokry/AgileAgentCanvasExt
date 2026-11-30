// ─── Unit tests: baselines ──────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { diffBaselines, diffMarkdown, readBaseline, takeBaseline } from './baseline';
import { runCli } from '../cli/aac-cli';

type Loose = Record<string, unknown>;
function project(parts: { fr1?: Loose; extraFr?: Loose[]; story?: Loose; tc?: Loose } = {}): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: { functional: [{ id: 'FR-1', title: 'Order', description: 'Place an order', ...parts.fr1 }, ...(parts.extraFr ?? [])], nonFunctional: [], additional: [] },
    epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [{ id: 'S-1.1', title: 'Place order', status: 'draft', requirementRefs: ['FR-1'], ...parts.story }] }],
    testCases: [{ id: 'TC-1', title: 'Order two', status: 'draft', relatedRequirements: ['FR-1'], ...parts.tc }],
  } as unknown as BmadArtifacts;
}
const AT = new Date('2026-11-30T12:00:00Z');

describe('baselines', () => {
  it('records requirements, stories, tests and coverage, and reads back only baseline files', () => {
    const b = takeBaseline(buildProjectIndex(project({ fr1: { signOffs: [{ by: 'Ada', at: 't', hash: 'h' }] } })), 'v1', AT);
    expect(b.metadata).toEqual({ artifactType: 'aac-baseline', name: 'v1', createdAt: '2026-11-30T12:00:00.000Z' });
    expect(b.snapshot.requirements['FR-1']).toMatchObject({ title: 'Order', signedOffBy: 'Ada' });
    expect(b.snapshot.stories['S-1.1'].status).toBe('draft');
    expect(b.snapshot.coverage).toEqual({ requirements: 1, implemented: 1, tested: 1, passing: 0 });
    expect(readBaseline(JSON.stringify(b))).toEqual(b);
    expect(readBaseline('{"metadata":{"artifactType":"prd"}}')).toBeNull();
  });

  it('shows what changed between two baselines', () => {
    const v1 = takeBaseline(buildProjectIndex(project()), 'v1', AT).snapshot;
    const v2 = takeBaseline(buildProjectIndex(project({
      fr1: { description: 'Place an order with a coupon' }, extraFr: [{ id: 'FR-2', title: 'Refund' }],
      story: { status: 'done' }, tc: { status: 'passed' },
    })), 'v2', AT).snapshot;
    const d = diffBaselines(v1, v2);
    expect(d.requirements).toEqual({ added: [{ id: 'FR-2', title: 'Refund' }], removed: [], reworded: [{ id: 'FR-1', title: 'Order' }] });
    expect(d.stories.moved).toEqual([{ id: 'S-1.1', title: 'Place order', from: 'draft', to: 'done' }]);
    expect(d.tests.changed).toEqual([{ id: 'TC-1', title: 'Order two', from: 'draft', to: 'passed' }]);
    const md = diffMarkdown(d, 'v1', 'v2');
    expect(md).toContain('| Passing | 0% | 50% |');
    expect(md).toContain('- **S-1.1** Place order — draft → done');
    expect(diffMarkdown(diffBaselines(v1, v1), 'v1', 'v1')).toContain('## Stories\n\nNo changes.');
  });

  it('aac baseline create, list and diff against now', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-baseline-'));
    try {
      const folder = path.join(dir, '.ctx');
      fs.mkdirSync(folder);
      const out: string[] = [];
      const io = { stdout: (s: string) => out.push(s), stderr: (s: string) => out.push(s) };
      expect(await runCli(['baseline', 'create', 'v1', '--folder', folder], io, async () => project(), dir)).toBe(0);
      expect(fs.existsSync(path.join(folder, 'baselines', 'v1.json'))).toBe(true);
      expect(await runCli(['baseline', 'list', '--folder', folder], io, async () => project(), dir)).toBe(0);
      expect(await runCli(['baseline', 'diff', 'v1', '--folder', folder], io, async () => project({ story: { status: 'done' } }), dir)).toBe(0);
      expect(out.join('')).toContain('# v1 → now');
      expect(out.join('')).toContain('draft → done');
      expect(await runCli(['baseline', 'create', '../evil', '--folder', folder], io, async () => project(), dir)).toBe(2);
      expect(await runCli(['baseline', 'diff', 'nope', '--folder', folder], io, async () => project(), dir)).toBe(2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('baseline files', () => {
  it('rejects a baseline missing what Compare needs', () => {
    expect(readBaseline(JSON.stringify({ metadata: { artifactType: 'aac-baseline', name: 'x' }, snapshot: {} }))).toBeNull();
    expect(readBaseline('not json')).toBeNull();
  });
});
