// ─── Project validation ─────────────────────────────────────────────────────
// Checks the whole artifact graph and reports findings:
//   errors   — the model is inconsistent (broken links, impossible statuses)
//   warnings — gaps to fill (untested or unimplemented requirements, …)
// Deterministic and pure, so the extension, the `aac` CLI and git hooks all
// get the same answer.

import type { BmadArtifacts } from '../types';
import { COMMITTED_STATUSES, DONE_STATUSES, EPIC_NOT_READY_STATUSES, STARTED_STATUSES } from '../harness/relational-guards';
import { blockerIds, buildProjectIndex, epicRequirementIds, looksLikeId, stringList } from './project-index';
import type { ProjectIndex } from './project-index';
import { unimplementedRequirements, unverifiedRequirements } from './queries';
import type { ValidationFinding, ValidationReport } from './types';

type Rule = (index: ProjectIndex) => ValidationFinding[];

const duplicateIds: Rule = (index) =>
  index.duplicates.map(d => ({
    ruleId: 'duplicate-id', severity: 'error', artifactId: d.id, artifactType: d.kind,
    message: `More than one ${d.kind} has the id ${d.id}`,
    hint: `Give each ${d.kind} a unique id; references to ${d.id} are ambiguous until then.`,
  }));

const danglingReferences: Rule = (index) => {
  const findings: ValidationFinding[] = [];
  const dangling = (artifactId: string, artifactType: ValidationFinding['artifactType'], field: string, target: string) =>
    findings.push({
      ruleId: 'dangling-reference', severity: 'error', artifactId, artifactType,
      message: `${field} points to ${target}, which does not exist`,
      hint: `Create ${target}, or fix or remove the reference in ${artifactId}.${field}.`,
    });

  for (const epic of index.epics.values()) {
    for (const id of epicRequirementIds(epic)) {
      if (looksLikeId(id) && !index.requirements.has(id)) dangling(epic.id, 'epic', 'requirements', id);
    }
  }
  for (const [storyId, { story }] of index.stories) {
    for (const id of stringList(story.requirementRefs)) {
      if (!index.requirements.has(id)) dangling(storyId, 'story', 'requirementRefs', id);
    }
    for (const id of blockerIds(story)) {
      if (!index.resolveStoryId(id)) dangling(storyId, 'story', 'dependencies.blockedBy', id);
    }
  }
  for (const tc of index.testCases.values()) {
    for (const id of stringList(tc.relatedRequirements)) {
      if (!index.requirements.has(id)) dangling(tc.id, 'test-case', 'relatedRequirements', id);
    }
    if (typeof tc.storyId === 'string' && !index.resolveStoryId(tc.storyId)) dangling(tc.id, 'test-case', 'storyId', tc.storyId);
    if (typeof tc.epicId === 'string' && !index.resolveEpicId(tc.epicId)) dangling(tc.id, 'test-case', 'epicId', tc.epicId);
  }
  return findings;
};

const statusOrder: Rule = (index) => {
  const findings: ValidationFinding[] = [];
  for (const [storyId, { story, epicId }] of index.stories) {
    const status = String(story.status ?? '');
    const add = (message: string, hint: string) =>
      findings.push({ ruleId: 'status-order', severity: 'error', artifactId: storyId, artifactType: 'story', message, hint });

    // An epic with no status at all is not "draft": skip rather than guess.
    const epicStatus = String(index.epics.get(epicId)?.status ?? '');
    if (epicStatus && COMMITTED_STATUSES.has(status) && EPIC_NOT_READY_STATUSES.has(epicStatus)) {
      add(`Story is "${status}" but its epic ${epicId} is "${epicStatus}"`,
        `Move ${epicId} past ${epicStatus} first, or move ${storyId} back to backlog.`);
    }
    if (!STARTED_STATUSES.has(status)) continue;
    for (const raw of blockerIds(story)) {
      const blockerIdResolved = index.resolveStoryId(raw);
      if (!blockerIdResolved) continue; // reported as a dangling reference
      const blockerStatus = String(index.stories.get(blockerIdResolved)!.story.status ?? '');
      if (!DONE_STATUSES.has(blockerStatus)) {
        add(`Story is "${status}" but its blocker ${blockerIdResolved} is "${blockerStatus}" (must be done)`,
          `Finish ${blockerIdResolved} first, or remove it from ${storyId}'s blockedBy if it no longer blocks.`);
      }
    }
  }
  return findings;
};

const unverified: Rule = (index) =>
  unverifiedRequirements(index).map(r => ({
    ruleId: 'unverified-requirement', severity: 'warning', artifactId: r.id, artifactType: 'requirement',
    message: `Requirement "${r.title}" has no test case verifying it`,
    hint: `Write test cases with relatedRequirements: ["${r.id}"] — one for the expected behaviour and one for each boundary or failure it names. If it is verified another way, set verificationMethod (inspection, demonstration or analysis).`,
  }));

const unimplemented: Rule = (index) =>
  unimplementedRequirements(index).map(r => ({
    ruleId: 'unimplemented-requirement', severity: 'warning', artifactId: r.id, artifactType: 'requirement',
    message: `Requirement "${r.title}" is not implemented by any epic or story`,
    hint: `Add ${r.id} to an epic's requirement list or a story's requirementRefs, or create a story for it.`,
  }));

const epicsWithoutStories: Rule = (index) =>
  [...index.epics.values()]
    .filter(e => !(Array.isArray(e.stories) && e.stories.length))
    .map(e => ({
      ruleId: 'epic-without-stories', severity: 'warning', artifactId: e.id, artifactType: 'epic',
      message: `Epic "${e.title ?? e.id}" has no stories`,
      hint: `Break ${e.id} into stories.`,
    }));

const storiesWithoutAcceptanceCriteria: Rule = (index) =>
  [...index.stories.entries()]
    .filter(([, { story }]) => !(Array.isArray(story.acceptanceCriteria) && story.acceptanceCriteria.length))
    .map(([id, { story }]) => ({
      ruleId: 'story-without-acceptance-criteria', severity: 'warning', artifactId: id, artifactType: 'story',
      message: `Story "${story.title ?? id}" has no acceptance criteria`,
      hint: `Add acceptance criteria to ${id} (given / when / then).`,
    }));

/** Test cases with no link fields at all (broken links are reported as dangling instead). */
const orphanTestCases: Rule = (index) =>
  [...index.testCases.values()]
    .filter(tc => stringList(tc.relatedRequirements).length === 0
      && typeof tc.storyId !== 'string'
      && typeof (tc.epicId ?? tc.epicInfo?.epicId) !== 'string')
    .map(tc => ({
      ruleId: 'orphan-test-case', severity: 'warning', artifactId: tc.id, artifactType: 'test-case',
      message: `Test case "${tc.title ?? tc.id}" does not verify any requirement, story or epic`,
      hint: `Set relatedRequirements (or storyId) on ${tc.id}.`,
    }));

/** Rules in report order; within a severity, findings keep this order. */
const RULES: readonly Rule[] = [
  duplicateIds,
  danglingReferences,
  statusOrder,
  unverified,
  unimplemented,
  epicsWithoutStories,
  storiesWithoutAcceptanceCriteria,
  orphanTestCases,
];

export function validateIndex(index: ProjectIndex): ValidationReport {
  const all = RULES.flatMap(rule => rule(index));
  const findings = [...all.filter(f => f.severity === 'error'), ...all.filter(f => f.severity === 'warning')];
  return {
    findings,
    counts: {
      error: findings.filter(f => f.severity === 'error').length,
      warning: findings.filter(f => f.severity === 'warning').length,
    },
    artifactCount: index.requirements.size + index.epics.size + index.stories.size + index.testCases.size,
  };
}

export function validateProject(state: Readonly<BmadArtifacts>): ValidationReport {
  return validateIndex(buildProjectIndex(state));
}
