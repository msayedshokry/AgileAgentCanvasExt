// ─── Per-card signals for the canvas views ──────────────────────────────────
// Adds what the project model knows beyond the card itself, so the mind map
// and thread view can show it without re-deriving the model in the webview:
//   tests   — test cases that cover the card, passed / failed (JUnit imports)
//   code    — files that implement a story (dev record + commits naming it)
//   ux      — UX journeys / wireframes that cover a requirement or story
//   links   — other cards this card traces to (relation fields, not parentage)
//   nextUp  — the card's row in Next Up: rank, step and role
// Pure: index, config and Next Up rows in, new card objects out.

import type { ProjectIndex } from '../validation/project-index';
import { testFailed, testPassed } from '../validation/project-index';
import type { ValidationConfig } from '../validation/config';
import { storyCodeFiles, storyCommits } from '../validation/code-links';

export interface CardTests {
  passed: number;
  failed: number;
  total: number;
  /** The failing test cases (first few), for the thread view. */
  failing?: { id: string; title: string }[];
}

const MAX_FAILING_LISTED = 5;
export interface CardNextUp { rank: number; step: string; role: string }

export interface CardSignals {
  tests?: CardTests;
  code?: { files: number; commits: number };
  ux?: string[];
  links?: string[];
  nextUp?: CardNextUp;
}

export interface NextUpRowLike { rank: number; gap: string; role: string; id: string }

type CardLike = { id: string; type: string };

/** Test cases → the stories, epics and requirements they cover. */
function testsByTarget(index: ProjectIndex): Map<string, CardTests> {
  const out = new Map<string, CardTests>();
  for (const edge of index.edges) {
    const tc = index.testCases.get(edge.from);
    if (!tc) continue;
    const t = out.get(edge.to) ?? { passed: 0, failed: 0, total: 0 };
    const failed = testFailed(tc);
    const failing = failed && (t.failing?.length ?? 0) < MAX_FAILING_LISTED
      ? [...(t.failing ?? []), { id: tc.id, title: tc.title ?? '' }]
      : t.failing;
    out.set(edge.to, {
      passed: t.passed + (testPassed(tc) ? 1 : 0),
      failed: t.failed + (failed ? 1 : 0),
      total: t.total + 1,
      ...(failing ? { failing } : {}),
    });
  }
  return out;
}

/** UX journey / wireframe ids by the requirement or story they cover. */
function uxByTarget(index: ProjectIndex): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const edge of index.edges) {
    if (index.linked.get(edge.from)?.kind !== 'ux') continue;
    out.set(edge.to, [...(out.get(edge.to) ?? []), edge.from]);
  }
  return out;
}

/** Non-containment trace targets by source card id. */
function linksBySource(index: ProjectIndex, cardIds: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const edge of index.edges) {
    if (edge.kind === 'contains' || !cardIds.has(edge.from) || !cardIds.has(edge.to)) continue;
    out.set(edge.from, [...(out.get(edge.from) ?? []), edge.to]);
  }
  return out;
}

/** First (best-ranked) Next Up row per artifact id. */
function nextUpById(rows: readonly NextUpRowLike[]): Map<string, CardNextUp> {
  const out = new Map<string, CardNextUp>();
  for (const r of [...rows].sort((a, b) => a.rank - b.rank)) {
    if (!out.has(r.id)) out.set(r.id, { rank: r.rank, step: r.gap, role: r.role });
  }
  return out;
}

export function attachCardSignals<T extends CardLike>(
  cards: readonly T[],
  index: ProjectIndex,
  config: ValidationConfig,
  nextUpRows: readonly NextUpRowLike[],
): (T & CardSignals)[] {
  const tests = testsByTarget(index);
  const ux = uxByTarget(index);
  const links = linksBySource(index, new Set(cards.map(c => c.id)));
  const nextUp = nextUpById(nextUpRows);

  return cards.map(card => {
    const signals: CardSignals = {};
    const t = tests.get(card.id);
    if (t) signals.tests = t;
    if (card.type === 'story') {
      const files = storyCodeFiles(index, card.id, config).length;
      const commits = config.commits?.length ? storyCommits(card.id, config.commits).length : 0;
      if (files > 0 || commits > 0) signals.code = { files, commits };
    }
    const u = ux.get(card.id);
    if (u?.length) signals.ux = u;
    const l = links.get(card.id);
    if (l?.length) signals.links = l;
    const n = nextUp.get(card.id);
    if (n) signals.nextUp = n;
    return Object.keys(signals).length ? { ...card, ...signals } : card;
  });
}
