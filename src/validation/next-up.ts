// ─── Next up: what the process says to do next ──────────────────────────────
// The development process is a fixed sequence of steps. Each step names who
// does it (role), what is missing (gap), and how to find the elements that
// are waiting on it. `nextUp` lists every waiting element, ranked by its step
// — so "what should I do now?" is a query, not a judgement call.
//
// Priority lives here, in PROCESS_STEPS, not in the tools that show it: to
// change the order (say, verify before planning), change this table.

import { DONE_STATUSES, EPIC_NOT_READY_STATUSES } from '../harness/relational-guards';
import { blockerIds } from './project-index';
import type { ProjectIndex } from './project-index';
import { validateIndex } from './validate';
import type { ArtifactKind, ValidationFinding, ValidationReport, ValidationRuleId } from './types';

export type ProcessRole = 'analyst' | 'pm' | 'tester' | 'dev' | 'reviewer';

export interface NextUpRow {
  rank: number;
  role: ProcessRole;
  gap: string;
  id: string;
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
  waiting(ctx: StepContext): Candidate[];
}

/** Who fixes a broken element of each kind. */
const OWNER: Record<ArtifactKind, ProcessRole> = {
  requirement: 'analyst',
  epic: 'pm',
  story: 'pm',
  'test-case': 'tester',
};

function fromRule(ruleId: ValidationRuleId) {
  return ({ report }: StepContext): Candidate[] =>
    report.findings.filter(f => f.ruleId === ruleId).map(f => ({ id: f.artifactId, hint: f.hint }));
}

function errors({ report }: StepContext): Candidate[] {
  return report.findings
    .filter((f: ValidationFinding) => f.severity === 'error')
    .map(f => ({ id: f.artifactId, role: OWNER[f.artifactType], hint: `${f.message}. ${f.hint}` }));
}

function readyToImplement({ index }: StepContext): Candidate[] {
  return [...index.stories.entries()]
    .filter(([, { story, epicId }]) => {
      if (story.status !== 'ready-for-dev') return false;
      const epicStatus = String(index.epics.get(epicId)?.status ?? '');
      if (EPIC_NOT_READY_STATUSES.has(epicStatus)) return false;
      return blockerIds(story).every(raw => {
        const id = index.resolveStoryId(raw);
        return id !== null && DONE_STATUSES.has(String(index.stories.get(id)!.story.status ?? ''));
      });
    })
    .map(([id]) => ({ id, hint: `Implement ${id} against its acceptance criteria, then move it to review.` }));
}

function awaitingReview({ index }: StepContext): Candidate[] {
  return [...index.stories.entries()]
    .filter(([, { story }]) => story.status === 'review' || story.status === 'in-review')
    .map(([id]) => ({ id, hint: `Review ${id}: approve it to done, or send it back with fixes.` }));
}

/** The process, in order. Lower rank = do it first. */
export const PROCESS_STEPS: readonly ProcessStep[] = [
  { rank: 1, role: 'per-artifact', gap: 'fix the model', waiting: errors },
  { rank: 2, role: 'pm', gap: 'plan the delivery', waiting: fromRule('unimplemented-requirement') },
  { rank: 3, role: 'pm', gap: 'split into stories', waiting: fromRule('epic-without-stories') },
  { rank: 4, role: 'analyst', gap: 'write acceptance criteria', waiting: fromRule('story-without-acceptance-criteria') },
  { rank: 5, role: 'tester', gap: 'design the tests', waiting: fromRule('unverified-requirement') },
  { rank: 6, role: 'tester', gap: 'link the test', waiting: fromRule('orphan-test-case') },
  { rank: 7, role: 'dev', gap: 'implement', waiting: readyToImplement },
  { rank: 8, role: 'reviewer', gap: 'review', waiting: awaitingReview },
];

export const PROCESS_ROLES: readonly ProcessRole[] = ['analyst', 'pm', 'tester', 'dev', 'reviewer'];

function titleOf(index: ProjectIndex, id: string): string {
  const data = index.lookup(id)?.artifact as { title?: unknown } | undefined;
  return typeof data?.title === 'string' ? data.title : '';
}

/** Every element waiting on a process step, ranked; optionally only one role's work. */
export function nextUp(index: ProjectIndex, opts: { role?: string } = {}): NextUpRow[] {
  const ctx: StepContext = { index, report: validateIndex(index) };
  const rows: NextUpRow[] = [];
  for (const step of PROCESS_STEPS) {
    const seen = new Set<string>();
    for (const c of step.waiting(ctx)) {
      if (seen.has(c.id)) continue; // one row per element per step
      seen.add(c.id);
      const role = step.role === 'per-artifact' ? (c.role ?? 'pm') : step.role;
      if (opts.role && role !== opts.role) continue;
      rows.push({ rank: step.rank, role, gap: step.gap, id: c.id, title: titleOf(index, c.id), hint: c.hint });
    }
  }
  return rows;
}
