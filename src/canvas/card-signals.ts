// ─── Per-card signals for the canvas views ──────────────────────────────────
// Adds what the project model knows beyond the card itself, so the mind map
// and thread view can show it without re-deriving the model in the webview:
//   tests   — test cases that cover the card, passed / failed (JUnit imports)
//   code    — files that implement a story (dev record + commits naming it)
//   ux      — UX journeys / wireframes that cover a requirement or story
//   links   — other cards this card traces to (relation fields, not parentage)
//   nextUp  — the card's row in Next Up: rank, step and role
//   dod     — a story's Definition of Done checklist (project items, ticked)
//   untestedAcs — a story's acceptance criteria no test case covers
//   recentCommits — the latest commits naming a story (thread activity)
//   suspect — requirement / criterion keys whose text changed after the card was checked
//   quarantined — covering test cases set aside as flaky
//   signOff — a requirement's or story's latest sign-off, and whether it is outdated
// Pure: index, config and Next Up rows in, new card objects out.

import type { ProjectIndex } from '../validation/project-index';
import { testFailed, testPassed, testQuarantined } from '../validation/project-index';
import { readSignOffs } from '../validation/sign-off';
import { storyCoverage } from '../validation/line-coverage';
import type { ValidationConfig } from '../validation/config';
import { storyCodeFiles, storyCommits } from '../validation/code-links';
import type { ValidationFinding } from '../validation/types';
import type { BoardDodItem } from '../validation/dod';

export interface CardTests {
  passed: number;
  failed: number;
  total: number;
  /** The failing test cases (first few), for the thread view. */
  failing?: { id: string; title: string }[];
  /** The covering test cases themselves (first few), for the thread's list. */
  cases?: CardTestCase[];
  /** Covering test cases whose recent runs flip between pass and fail. */
  flaky?: string[];
  /** Covering test cases that passed before the code last changed. */
  stale?: string[];
}

export interface CardDodItem { id: string; item: string; required: boolean; confirmed: boolean }

/** What validation found beyond the index, for the thread view. */
export interface CardSignalExtras {
  findings?: readonly ValidationFinding[];
  dod?: readonly BoardDodItem[];
}

const MAX_FAILING_LISTED = 5;
const MAX_CASES_LISTED = 20;

export interface CardTestCase {
  id: string; title: string; status: string;
  /** Last recorded runs, oldest first. */
  runs: ('passed' | 'failed')[];
  /** Requirement / criterion ids it names. */
  covers: string[];
}

function caseOf(tc: { id: string; title?: string; status?: string; relatedRequirements?: string[]; runHistory?: { status?: string }[] }): CardTestCase {
  const runs = (Array.isArray(tc.runHistory) ? tc.runHistory : [])
    .map(r => r?.status).filter((s): s is 'passed' | 'failed' => s === 'passed' || s === 'failed');
  return {
    id: tc.id, title: tc.title ?? '', status: tc.status ?? 'draft', runs,
    covers: Array.isArray(tc.relatedRequirements) ? tc.relatedRequirements.filter(r => typeof r === 'string') : [],
  };
}
export interface CardNextUp { rank: number; step: string; role: string }

export interface CardSignals {
  tests?: CardTests;
  code?: { files: number; commits: number };
  ux?: string[];
  links?: string[];
  nextUp?: CardNextUp;
  dod?: CardDodItem[];
  untestedAcs?: string[];
  recentCommits?: CardCommit[];
  suspect?: string[];
  quarantined?: string[];
  signOff?: CardSignOff;
  /** Line coverage of a story's code files (lcov reports). */
  lineCoverage?: { pct: number; files: number };
}

export interface CardSignOff { by: string; at: string; outdated: boolean }

export interface CardCommit { sha: string; date?: string; message: string }

const MAX_RECENT_COMMITS = 3;
const MAX_COMMIT_SUBJECT = 120;

export interface NextUpRowLike { rank: number; gap: string; role: string; id: string }

type CardLike = { id: string; type: string };

/** Test cases → the stories, epics and requirements they cover. */
function testsByTarget(index: ProjectIndex): Map<string, CardTests> {
  const out = new Map<string, CardTests>();
  const seen = new Set<string>();
  for (const edge of index.edges) {
    const tc = index.testCases.get(edge.from);
    if (!tc) continue;
    // Two edges from the same test case to the same card count once.
    const key = `${edge.to} ${tc.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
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
      cases: (t.cases?.length ?? 0) < MAX_CASES_LISTED ? [...(t.cases ?? []), caseOf(tc)] : t.cases,
    });
  }
  return out;
}

/** Flaky and stale test cases, attached to every card they cover. */
function testFlagsByTarget(index: ProjectIndex, findings: readonly ValidationFinding[]): Map<string, { flaky: string[]; stale: string[] }> {
  const flaky = new Set(findings.filter(f => f.ruleId === 'flaky-test-case').map(f => f.artifactId));
  const stale = new Set(findings.filter(f => f.ruleId === 'stale-test-result').map(f => f.artifactId));
  const out = new Map<string, { flaky: string[]; stale: string[] }>();
  for (const edge of index.edges) {
    if (!index.testCases.has(edge.from) || (!flaky.has(edge.from) && !stale.has(edge.from))) continue;
    const t = out.get(edge.to) ?? { flaky: [], stale: [] };
    if (flaky.has(edge.from) && !t.flaky.includes(edge.from)) t.flaky.push(edge.from);
    if (stale.has(edge.from) && !t.stale.includes(edge.from)) t.stale.push(edge.from);
    out.set(edge.to, t);
  }
  return out;
}

const UNTESTED_AC = /^Acceptance criterion (\S+) is not covered/;

/** Story id → acceptance criterion ids no test case covers. */
function untestedAcsByStory(findings: readonly ValidationFinding[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of findings) {
    const ac = f.ruleId === 'untested-acceptance-criterion' ? UNTESTED_AC.exec(f.message)?.[1] : undefined;
    if (ac) out.set(f.artifactId, [...(out.get(f.artifactId) ?? []), ac]);
  }
  return out;
}

function dodFor(index: ProjectIndex, storyId: string, items: readonly BoardDodItem[]): CardDodItem[] | undefined {
  const story = index.stories.get(storyId)?.story as { dodConfirmed?: unknown } | undefined;
  if (!story || items.length === 0) return undefined;
  const confirmed = new Set(Array.isArray(story.dodConfirmed) ? story.dodConfirmed.filter((i): i is string => typeof i === 'string') : []);
  return items.map(i => ({ ...i, confirmed: confirmed.has(i.id) }));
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

/** Changed requirement / criterion keys per card (suspect-link findings). */
function suspectByCard(findings: readonly ValidationFinding[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of findings) {
    if (f.ruleId !== 'suspect-link' || !f.ref) continue;
    out.set(f.artifactId, [...(out.get(f.artifactId) ?? []), f.ref.target]);
  }
  return out;
}

/** Quarantined test cases by the cards they cover. */
function quarantinedByTarget(index: ProjectIndex): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const edge of index.edges) {
    const tc = index.testCases.get(edge.from);
    if (!tc || !testQuarantined(tc)) continue;
    const list = out.get(edge.to) ?? [];
    if (!list.includes(tc.id)) out.set(edge.to, [...list, tc.id]);
  }
  return out;
}

function signOffOf(index: ProjectIndex, id: string, outdated: ReadonlySet<string>): CardSignOff | undefined {
  const raw = index.requirements.get(id)?.data ?? index.stories.get(id)?.story;
  const last = readSignOffs((raw as { signOffs?: unknown } | undefined)?.signOffs).at(-1);
  return last ? { by: last.by, at: last.at, outdated: outdated.has(id) } : undefined;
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
  extras: CardSignalExtras = {},
): (T & CardSignals)[] {
  const tests = testsByTarget(index);
  const flags = testFlagsByTarget(index, extras.findings ?? []);
  const untested = untestedAcsByStory(extras.findings ?? []);
  const ux = uxByTarget(index);
  const links = linksBySource(index, new Set(cards.map(c => c.id)));
  const nextUp = nextUpById(nextUpRows);
  const suspect = suspectByCard(extras.findings ?? []);
  const quarantined = quarantinedByTarget(index);
  const outdated = new Set((extras.findings ?? []).filter(f => f.ruleId === 'outdated-sign-off').map(f => f.artifactId));

  return cards.map(card => {
    const signals: CardSignals = {};
    const t = tests.get(card.id);
    const fl = flags.get(card.id);
    if (t) {
      signals.tests = {
        ...t,
        ...(fl?.flaky.length ? { flaky: fl.flaky } : {}),
        ...(fl?.stale.length ? { stale: fl.stale } : {}),
      };
    }
    if (card.type === 'story') {
      const dod = dodFor(index, card.id, extras.dod ?? []);
      if (dod) signals.dod = dod;
      const acs = untested.get(card.id);
      if (acs?.length) signals.untestedAcs = acs;
      const files = storyCodeFiles(index, card.id, config).length;
      const named = config.commits?.length ? storyCommits(card.id, config.commits) : [];
      const commits = named.length;
      if (files > 0 || commits > 0) signals.code = { files, commits };
      const cov = storyCoverage(index, card.id, config);
      if (cov) signals.lineCoverage = { pct: cov.pct, files: cov.files };
      if (named.length) {
        signals.recentCommits = [...named]
          .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
          .slice(0, MAX_RECENT_COMMITS)
          .map(c => ({ sha: c.sha.slice(0, 7), ...(c.date ? { date: c.date } : {}), message: c.message.split(/\r?\n/)[0].slice(0, MAX_COMMIT_SUBJECT) }));
      }
    }
    const u = ux.get(card.id);
    if (u?.length) signals.ux = u;
    const l = links.get(card.id);
    if (l?.length) signals.links = l;
    const n = nextUp.get(card.id);
    if (n) signals.nextUp = n;
    const sus = suspect.get(card.id);
    if (sus?.length) signals.suspect = sus;
    const q = quarantined.get(card.id);
    if (q?.length) signals.quarantined = q;
    const so = signOffOf(index, card.id, outdated);
    if (so) signals.signOff = so;
    return Object.keys(signals).length ? { ...card, ...signals } : card;
  });
}
