// ─── Next up: what the process says to do next ──────────────────────────────
// The development process is a fixed sequence of steps. Each step names who
// does it (role), what is missing (gap), and how to find the elements that
// are waiting on it. `nextUp` lists every waiting element, ranked by its step
// — so "what should I do now?" is a query, not a judgement call.
//
// Priority lives here, in PROCESS_STEPS, not in the tools that show it: to
// change the order (say, verify before planning), change this table. Steps
// that follow a validation rule disappear when the project turns that rule off.

import { DONE_STATUSES, EPIC_NOT_READY_STATUSES } from '../harness/relational-guards';
import { blockerIds, testFailed } from './project-index';
import type { ProjectIndex } from './project-index';
import { testCasesByRequirement } from './queries';
import { validateIndex } from './validate';
import type { ValidationConfig } from './config';
import type { ArtifactKind, ValidationReport, ValidationRuleId } from './types';

export type ProcessRole = 'analyst' | 'pm' | 'architect' | 'tester' | 'dev' | 'reviewer';

export interface NextUpRow {
  rank: number;
  role: ProcessRole;
  gap: string;
  id: string;
  /** What the element is; null only for an id the project does not define. */
  kind: ArtifactKind | null;
  title: string;
  /** What to do about it. */
  hint: string;
}

interface StepContext {
  index: ProjectIndex;
  report: ValidationReport;
}

interface Candidate {
  id: string;
  role?: ProcessRole;
  hint: string;
}

export interface ProcessStep {
  rank: number;
  /** Who does this step; `per-artifact` when it depends on the element (fixing errors). */
  role: ProcessRole | 'per-artifact';
  gap: string;
  /** The validation rule this step works off, if any. */
  rule?: ValidationRuleId;
  waiting(ctx: StepContext): Candidate[];
}

/** Who fixes a broken element of each kind. */
const OWNER: Record<ArtifactKind, ProcessRole> = {
  requirement: 'analyst',
  epic: 'pm',
  story: 'pm',
  'test-case': 'tester',
  decision: 'architect',
  'use-case': 'analyst',
  risk: 'pm',
};

function fromRule(ruleId: ValidationRuleId) {
  return ({ report }: StepContext): Candidate[] =>
    report.findings.filter(f => f.ruleId === ruleId).map(f => ({ id: f.artifactId, hint: f.hint }));
}

/** Requirements with tests, none passed — unless one is failing (that is "fix the failure"). */
function awaitingTestRun(ctx: StepContext): Candidate[] {
  const tests = testCasesByRequirement(ctx.index);
  return fromRule('unproven-requirement')(ctx)
    .filter(c => !(tests.get(c.id) ?? []).some(testFailed));
}

/** True when the story's epic is past draft and every blocker is done (its own status aside). */
function prerequisitesMet(index: ProjectIndex, storyId: string): boolean {
  const entry = index.stories.get(storyId);
  if (!entry) return false;
  const epicStatus = String(index.epics.get(entry.epicId)?.status ?? '');
  if (EPIC_NOT_READY_STATUSES.has(epicStatus)) return false;
  return blockerIds(entry.story).every(raw => {
    const id = index.resolveStoryId(raw);
    return id !== null && DONE_STATUSES.has(String(index.stories.get(id)!.story.status ?? ''));
  });
}

/** Stories a developer can pick up now: ready, epic past draft, every blocker done. */
export function readyToImplementIds(index: ProjectIndex): string[] {
  return [...index.stories.entries()]
    .filter(([id, { story }]) => story.status === 'ready-for-dev' && prerequisitesMet(index, id))
    .map(([id]) => id);
}

/**
 * May an agent start this story? False only when the project knows the story
 * and its epic is still draft or a blocker is unfinished — an id the project
 * does not know is left to the caller.
 */
export function mayStartStory(index: ProjectIndex, rawId: string): boolean {
  const id = index.resolveStoryId(rawId);
  return id === null || prerequisitesMet(index, id);
}

function readyToImplement({ index }: StepContext): Candidate[] {
  return readyToImplementIds(index)
    .map(id => ({ id, hint: `Implement ${id} against its acceptance criteria, then move it to review.` }));
}

function awaitingReview({ index }: StepContext): Candidate[] {
  return [...index.stories.entries()]
    .filter(([, { story }]) => story.status === 'review' || story.status === 'in-review')
    .map(([id]) => ({ id, hint: `Review ${id}: approve it to done, or send it back with fixes.` }));
}

const step = (rank: number, role: ProcessStep['role'], gap: string, rule: ValidationRuleId): ProcessStep =>
  ({ rank, role, gap, rule, waiting: fromRule(rule) });

/** The process, in order. Lower rank = do it first. */
export const PROCESS_STEPS: readonly ProcessStep[] = [
  { rank: 1, role: 'per-artifact', gap: 'fix the model', waiting: modelErrors },
  step(2, 'dev', 'fix the failure', 'failing-test-case'),
  step(3, 'pm', 'plan the delivery', 'unimplemented-requirement'),
  step(4, 'architect', 'decide the architecture', 'nfr-without-decision'),
  step(5, 'pm', 'split into stories', 'epic-without-stories'),
  step(6, 'analyst', 'write acceptance criteria', 'story-without-acceptance-criteria'),
  step(7, 'tester', 'design the tests', 'unverified-requirement'),
  { rank: 8, role: 'tester', gap: 'run the tests', rule: 'unproven-requirement', waiting: awaitingTestRun },
  step(9, 'tester', 'link the test', 'orphan-test-case'),
  { rank: 10, role: 'dev', gap: 'implement', waiting: readyToImplement },
  { rank: 11, role: 'reviewer', gap: 'review', waiting: awaitingReview },
  step(12, 'dev', 'record the code', 'done-story-without-code'),
  step(13, 'dev', 'fix the code links', 'missing-code-file'),
];

/** Rules with a step of their own: their findings are not repeated under "fix the model". */
const RULES_WITH_STEPS = new Set(PROCESS_STEPS.map(s => s.rule).filter((r): r is ValidationRuleId => !!r));

/** Errors from rules without a step of their own (called after module init). */
function modelErrors({ report }: StepContext): Candidate[] {
  return report.findings
    .filter(f => f.severity === 'error' && !RULES_WITH_STEPS.has(f.ruleId))
    .map(f => ({ id: f.artifactId, role: OWNER[f.artifactType], hint: `${f.message}. ${f.hint}` }));
}

export const PROCESS_ROLES: readonly ProcessRole[] = ['analyst', 'pm', 'architect', 'tester', 'dev', 'reviewer'];

function titleOf(index: ProjectIndex, id: string): string {
  const data = index.lookup(id)?.artifact as { title?: unknown } | undefined;
  return typeof data?.title === 'string' ? data.title : '';
}

/** Every element waiting on a process step, ranked; optionally only one role's work. */
export function nextUp(index: ProjectIndex, opts: { role?: string; config?: ValidationConfig } = {}): NextUpRow[] {
  const ctx: StepContext = { index, report: validateIndex(index, opts.config) };
  const rows: NextUpRow[] = [];
  for (const s of PROCESS_STEPS) {
    const seen = new Set<string>();
    for (const c of s.waiting(ctx)) {
      if (seen.has(c.id)) continue; // one row per element per step
      seen.add(c.id);
      const role = s.role === 'per-artifact' ? (c.role ?? 'pm') : s.role;
      if (opts.role && role !== opts.role) continue;
      rows.push({ rank: s.rank, role, gap: s.gap, id: c.id, kind: index.kindOf(c.id), title: titleOf(index, c.id), hint: c.hint });
    }
  }
  return rows;
}

export interface NextUpGroup {
  rank: number;
  gap: string;
  rows: NextUpRow[];
}

/** Rows grouped by process step, in rank order (rows come ranked already). */
export function groupByStep(rows: readonly NextUpRow[]): NextUpGroup[] {
  const groups: NextUpGroup[] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.rank === row.rank && last.gap === row.gap) last.rows.push(row);
    else groups.push({ rank: row.rank, gap: row.gap, rows: [row] });
  }
  return groups;
}
