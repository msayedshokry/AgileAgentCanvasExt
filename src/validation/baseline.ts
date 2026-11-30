// ─── Baselines (releases) ───────────────────────────────────────────────────
// A baseline records the project as it stood at a release: each requirement's
// text hash and latest sign-off, each story's status and text hash, each test
// case's result, and the coverage numbers. Comparing two baselines (or one
// with now) shows requirements added, removed or reworded, stories and tests
// whose state moved, and how coverage changed. Files live in
// <artifacts>/baselines/<name>.json with their own artifactType, so the
// project loader leaves them alone. Pure.

import type { ProjectIndex } from './project-index';
import { buildMatrix } from './matrix';
import { coverageOf, percent } from './coverage';
import type { Coverage } from './coverage';
import { signOffHash, readSignOffs } from './sign-off';
import type { ValidationConfig } from './config';

export const BASELINE_DIR = 'baselines';
export const BASELINE_NAME = /^[A-Za-z0-9][\w.-]{0,59}$/;

export interface BaselineSnapshot {
  requirements: Record<string, { title: string; hash: string; signedOffBy?: string }>;
  stories: Record<string, { title: string; status: string; hash: string }>;
  tests: Record<string, { title: string; status: string }>;
  coverage: Coverage;
}

export interface Baseline {
  metadata: { artifactType: 'aac-baseline'; name: string; createdAt: string };
  snapshot: BaselineSnapshot;
}

export function takeBaseline(index: ProjectIndex, name: string, at: Date, config: ValidationConfig = {}): Baseline {
  const requirements: BaselineSnapshot['requirements'] = {};
  for (const r of index.requirements.values()) {
    const data = r.data as { title?: unknown; signOffs?: unknown };
    const last = readSignOffs(data.signOffs).at(-1);
    requirements[r.id] = { title: String(data.title ?? ''), hash: signOffHash(index, r.id) ?? '', ...(last ? { signedOffBy: last.by } : {}) };
  }
  const stories: BaselineSnapshot['stories'] = {};
  for (const [id, { story }] of index.stories) {
    stories[id] = { title: String(story.title ?? ''), status: String(story.status ?? ''), hash: signOffHash(index, id) ?? '' };
  }
  const tests: BaselineSnapshot['tests'] = {};
  for (const tc of index.testCases.values()) {
    tests[tc.id] = { title: String(tc.title ?? ''), status: `${String(tc.status ?? 'none')}${(tc as { quarantined?: unknown }).quarantined === true ? ' (quarantined)' : ''}` };
  }
  return {
    metadata: { artifactType: 'aac-baseline', name, createdAt: at.toISOString() },
    snapshot: { requirements, stories, tests, coverage: coverageOf(buildMatrix(index, config)) },
  };
}

/** A baseline file's content, or null when it isn't one. */
export function readBaseline(text: string): Baseline | null {
  try {
    const b = JSON.parse(text) as Baseline;
    const isObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
    const s = b?.snapshot;
    const ok = b?.metadata?.artifactType === 'aac-baseline' && typeof b.metadata.name === 'string' && typeof b.metadata.createdAt === 'string'
      && isObj(s) && isObj(s.requirements) && isObj(s.stories) && isObj(s.tests) && isObj(s.coverage)
      && ['requirements', 'implemented', 'tested', 'passing'].every(k => typeof (s.coverage as unknown as Record<string, unknown>)[k] === 'number');
    return ok ? b : null;
  } catch {
    return null;
  }
}

export interface Change { id: string; title: string; from?: string; to?: string }

export interface BaselineDiff {
  requirements: { added: Change[]; removed: Change[]; reworded: Change[] };
  stories: { added: Change[]; removed: Change[]; moved: Change[]; reworded: Change[] };
  tests: { added: Change[]; removed: Change[]; changed: Change[] };
  coverage: { from: Coverage; to: Coverage };
}

function compare<T extends { title: string }>(a: Record<string, T>, b: Record<string, T>) {
  const added = Object.keys(b).filter(id => !(id in a)).map(id => ({ id, title: b[id].title }));
  const removed = Object.keys(a).filter(id => !(id in b)).map(id => ({ id, title: a[id].title }));
  const both = Object.keys(b).filter(id => id in a);
  return { added, removed, both };
}

export function diffBaselines(a: BaselineSnapshot, b: BaselineSnapshot): BaselineDiff {
  const r = compare(a.requirements, b.requirements);
  const s = compare(a.stories, b.stories);
  const t = compare(a.tests, b.tests);
  return {
    requirements: {
      added: r.added, removed: r.removed,
      reworded: r.both.filter(id => a.requirements[id].hash !== b.requirements[id].hash).map(id => ({ id, title: b.requirements[id].title })),
    },
    stories: {
      added: s.added, removed: s.removed,
      moved: s.both.filter(id => a.stories[id].status !== b.stories[id].status)
        .map(id => ({ id, title: b.stories[id].title, from: a.stories[id].status, to: b.stories[id].status })),
      reworded: s.both.filter(id => a.stories[id].hash !== b.stories[id].hash).map(id => ({ id, title: b.stories[id].title })),
    },
    tests: {
      added: t.added, removed: t.removed,
      changed: t.both.filter(id => a.tests[id].status !== b.tests[id].status)
        .map(id => ({ id, title: b.tests[id].title, from: a.tests[id].status, to: b.tests[id].status })),
    },
    coverage: { from: a.coverage, to: b.coverage },
  };
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, ' ');

function section(title: string, list: readonly Change[]): string[] {
  if (!list.length) return [];
  return [`### ${title} (${list.length})`, '', ...list.map(c => `- **${esc(c.id)}** ${esc(c.title)}${c.from !== undefined ? ` — ${esc(c.from || 'none')} → ${esc(c.to || 'none')}` : ''}`), ''];
}

export function diffMarkdown(d: BaselineDiff, fromName: string, toName: string): string {
  const pct = (c: Coverage, k: keyof Coverage) => `${percent(c[k], c.requirements)}%`;
  const cov = (label: string, k: keyof Coverage) => `| ${label} | ${pct(d.coverage.from, k)} | ${pct(d.coverage.to, k)} |`;
  const lines = [
    `# ${esc(fromName)} → ${esc(toName)}`, '',
    '| Coverage | Before | After |', '| --- | --- | --- |',
    `| Requirements | ${d.coverage.from.requirements} | ${d.coverage.to.requirements} |`,
    cov('Implemented', 'implemented'), cov('With test cases', 'tested'), cov('Passing', 'passing'), '',
    '## Requirements', '',
    ...section('Added', d.requirements.added), ...section('Removed', d.requirements.removed), ...section('Reworded', d.requirements.reworded),
    '## Stories', '',
    ...section('Added', d.stories.added), ...section('Removed', d.stories.removed), ...section('Status changed', d.stories.moved), ...section('Reworded', d.stories.reworded),
    '## Test cases', '',
    ...section('Added', d.tests.added), ...section('Removed', d.tests.removed), ...section('Result changed', d.tests.changed),
  ];
  return lines.join('\n').replace(/(## [^\n]+\n\n)(?=##|$)/g, '$1No changes.\n\n') + '\n';
}
