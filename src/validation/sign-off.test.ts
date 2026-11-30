// ─── Unit tests: sign-off and audit trail ───────────────────────────────────

import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));
vi.mock('./vscode-config', () => ({ localProjectFolder: () => null }));

import type { BmadArtifacts } from '../types';
import type { ArtifactStore } from '../state/artifact-store';
import { buildProjectIndex } from './project-index';
import { validateProject } from './validate';
import { addSignOff, auditCsv, auditMarkdown, parseArtifactLog, signOffHash, signOffRows, sortAudit } from './sign-off';
import { signOff } from './sign-off-command';

type Loose = Record<string, unknown>;
function project(parts: { fr?: Loose; nfr?: Loose; story?: Loose } = {}): BmadArtifacts {
  return {
    projectName: 'T', currentStep: 'vision',
    requirements: {
      functional: [{ id: 'FR-1', title: 'Order', description: 'Place an order', ...parts.fr }],
      nonFunctional: [{ id: 'NFR-1', title: 'Fast', description: 'Under 200 ms', ...parts.nfr }], additional: [],
    },
    epics: [{ id: 'EPIC-1', title: 'E', functionalRequirements: ['FR-1'], stories: [
      { id: 'S-1.1', title: 'Place order', status: 'draft', requirementRefs: ['FR-1'], acceptanceCriteria: [{ id: 'AC-1', then: 'an order' }], ...parts.story },
    ] }],
    testCases: [],
  } as unknown as BmadArtifacts;
}

const outdated = (s: BmadArtifacts) => validateProject(s, {}).findings.filter(f => f.ruleId === 'outdated-sign-off').map(f => `${f.artifactId}: ${f.message}`);

describe('sign-off', () => {
  const hashOf = (s: BmadArtifacts, id: string) => signOffHash(buildProjectIndex(s), id)!;

  it('stays current until the text changes, then is outdated (status changes do not count)', () => {
    const fr = [{ by: 'Ada', at: '2026-11-01T09:00:00Z', hash: hashOf(project(), 'FR-1') }];
    const story = [{ by: 'Ada', at: '2026-11-01T09:00:00Z', hash: hashOf(project(), 'S-1.1') }];
    expect(outdated(project({ fr: { signOffs: fr }, story: { signOffs: story, status: 'done' } }))).toEqual([]);
    expect(outdated(project({ fr: { signOffs: fr, description: 'Place two orders' }, story: { signOffs: story, acceptanceCriteria: [{ id: 'AC-1', then: 'two' }] } }))).toEqual([
      'FR-1: Signed off by Ada on 2026-11-01, but changed since',
      'S-1.1: Signed off by Ada on 2026-11-01, but changed since',
    ]);
  });

  it('keeps the latest 20 sign-offs and drops junk', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ by: 'A', at: `t${i}`, hash: 'h' }));
    const next = addSignOff([...many, { by: 1 }], { by: 'B', at: 'now', hash: 'h' });
    expect(next).toHaveLength(20);
    expect(next.at(-1)).toEqual({ by: 'B', at: 'now', hash: 'h' });
  });

  it('saves on a story, a functional requirement, and a non-functional one (through the bulk update)', async () => {
    const state = project();
    const updates: unknown[][] = [];
    const store = { getState: () => state, updateArtifact: async (...a: unknown[]) => { updates.push(a); } } as unknown as ArtifactStore;
    const now = new Date('2026-11-30T12:00:00Z');
    expect(await signOff(store, 'S-1.1', 'Ada', now)).toBe(true);
    expect(await signOff(store, 'FR-1', 'Ada', now)).toBe(true);
    expect(await signOff(store, 'NFR-1', 'Ada', now)).toBe(true);
    expect(await signOff(store, 'TC-9', 'Ada', now)).toBe(false);
    expect(updates.map(u => `${u[0]} ${u[1]}`)).toEqual(['story S-1.1', 'requirement FR-1', 'requirements NFR-1']);
    expect(updates[1][2]).toEqual({ metadata: { signOffs: [{ by: 'Ada', at: '2026-11-30T12:00:00.000Z', hash: hashOf(state, 'FR-1') }] } });
    expect((updates[2][2] as { nonFunctional: Loose[] }).nonFunctional[0].signOffs).toHaveLength(1);
  });
});

describe('audit trail', () => {
  it('lists sign-offs and artifact commits newest first, as Markdown and CSV', () => {
    const state = project({ fr: { signOffs: [{ by: 'Ada', at: '2026-11-02T09:00:00Z', hash: 'stale' }] } });
    const log = '\x1eabcdef1234567\x1f2026-11-03T10:00:00+00:00\x1fBo\x1fS-1.1: add refunds\n\n.ctx/planning/epics.json\n'
      + '\x1e0123456789ab\x1f2026-11-01T08:00:00+00:00\x1fCy\x1f=cmd|x\n\n.ctx/a.json\n.ctx/b.json\n';
    const rows = sortAudit([...signOffRows(buildProjectIndex(state)), ...parseArtifactLog(log)]);
    expect(rows.map(r => `${r.date.slice(0, 10)} ${r.kind} ${r.who} ${r.what}`)).toEqual([
      '2026-11-03 change Bo S-1.1: add refunds (1 file: .ctx/planning/epics.json)',
      '2026-11-02 sign-off Ada FR-1 signed off (text changed since)',
      '2026-11-01 change Cy =cmd|x (2 files: .ctx/a.json, .ctx/b.json)',
    ]);
    expect(auditMarkdown(rows)).toContain('| 2026-11-01 08:00:00 | change | Cy | =cmd\\|x (2 files: .ctx/a.json, .ctx/b.json) | `0123456789` |');
    expect(auditCsv(rows).split('\r\n')[3]).toBe("2026-11-01T08:00:00+00:00,change,Cy,\"'=cmd|x (2 files: .ctx/a.json, .ctx/b.json)\",,0123456789");
  });
});
