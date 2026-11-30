// ─── Project validation ─────────────────────────────────────────────────────
// Checks the whole artifact graph and reports findings:
//   errors   — the model is inconsistent (broken links, impossible statuses)
//   warnings — gaps to fill (untested or unimplemented requirements, …)
// Deterministic and pure (the only outside input is ValidationConfig), so the
// extension, the `aac` CLI and git hooks all get the same answer.

import type { BmadArtifacts } from '../types';
import { COMMITTED_STATUSES, DONE_STATUSES, EPIC_NOT_READY_STATUSES, STARTED_STATUSES } from '../harness/relational-guards';
import { acceptanceCriterionIds, blockerIds, buildProjectIndex, criterionStory, epicRequirementIds, looksLikeId, storyFiles, stringList, testPassed, testQuarantined } from './project-index';
import type { ProjectIndex } from './project-index';
import { failingTestCases, nfrsWithoutDecision, unimplementedRequirements, unprovenRequirements, unverifiedRequirements } from './queries';
import { getValidationConfig, workspaceRelative } from './config';
import { readRunHistory } from './test-results';
import { changedTargets } from './suspect-links';
import { outdatedSignOffs } from './sign-off';
import { DEFAULT_COVERAGE_THRESHOLD, storyCoverage } from './line-coverage';
import { storyCodeFiles, storyLastCodeChange } from './code-links';
import type { ValidationConfig } from './config';
import type { RuleSetting, ValidationFinding, ValidationReport, ValidationRuleId } from './types';

type Rule = (index: ProjectIndex, config: ValidationConfig) => ValidationFinding[];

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
      ref: { field, target },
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
    // relatedRequirements may also name acceptance criteria (the test-cases schema says so).
    for (const id of stringList(tc.relatedRequirements)) {
      if (index.requirements.has(id)) continue;
      const story = criterionStory(index, tc, id);
      if (story === 'ambiguous') {
        findings.push({
          ruleId: 'dangling-reference', severity: 'error', artifactId: tc.id, artifactType: 'test-case',
          message: `relatedRequirements names ${id}, which several stories have`,
          hint: `Set ${tc.id}.storyId to the story whose ${id} it checks.`,
          ref: { field: 'relatedRequirements', target: id },
        });
      } else if (!story) {
        dangling(tc.id, 'test-case', 'relatedRequirements', id);
      }
    }
    if (typeof tc.storyId === 'string' && !index.resolveStoryId(tc.storyId)) dangling(tc.id, 'test-case', 'storyId', tc.storyId);
    if (typeof tc.epicId === 'string' && !index.resolveEpicId(tc.epicId)) dangling(tc.id, 'test-case', 'epicId', tc.epicId);
  }
  for (const d of index.decisions.values()) {
    for (const id of stringList(d.relatedRequirements)) {
      if (!index.requirements.has(id)) dangling(d.id, 'decision', 'relatedRequirements', id);
    }
  }
  for (const e of index.linked.values()) {
    for (const id of stringList(e.data.relatedRequirements)) {
      if (!index.requirements.has(id)) dangling(e.id, e.kind, 'relatedRequirements', id);
    }
    for (const id of stringList(e.data.relatedStories)) {
      if (!index.resolveStoryId(id)) dangling(e.id, e.kind, 'relatedStories', id);
    }
    if (typeof e.data.relatedEpic === 'string' && e.data.relatedEpic && !index.resolveEpicId(e.data.relatedEpic)) {
      dangling(e.id, e.kind, 'relatedEpic', e.data.relatedEpic);
    }
  }
  return findings;
};

const statusOrder: Rule = (index) => {
  const findings: ValidationFinding[] = [];
  for (const [storyId, { story, epicId }] of index.stories) {
    const status = String(story.status ?? '');
    const add = (message: string, hint: string, suggestedStatus: string) =>
      findings.push({ ruleId: 'status-order', severity: 'error', artifactId: storyId, artifactType: 'story', message, hint, suggestedStatus });

    // An epic with no status at all is not "draft": skip rather than guess.
    const epicStatus = String(index.epics.get(epicId)?.status ?? '');
    if (epicStatus && COMMITTED_STATUSES.has(status) && EPIC_NOT_READY_STATUSES.has(epicStatus)) {
      add(`Story is "${status}" but its epic ${epicId} is "${epicStatus}"`,
        `Move ${epicId} past ${epicStatus} first, or move ${storyId} back to backlog.`, 'backlog');
    }
    if (!STARTED_STATUSES.has(status)) continue;
    for (const raw of blockerIds(story)) {
      const blockerIdResolved = index.resolveStoryId(raw);
      if (!blockerIdResolved) continue; // reported as a dangling reference
      const blockerStatus = String(index.stories.get(blockerIdResolved)!.story.status ?? '');
      if (!DONE_STATUSES.has(blockerStatus)) {
        add(`Story is "${status}" but its blocker ${blockerIdResolved} is "${blockerStatus}" (must be done)`,
          `Finish ${blockerIdResolved} first, or remove it from ${storyId}'s blockedBy if it no longer blocks.`, 'ready-for-dev');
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

const failingTests: Rule = (index) =>
  failingTestCases(index).map(tc => ({
    ruleId: 'failing-test-case', severity: 'warning', artifactId: tc.id, artifactType: 'test-case',
    message: `Test case "${tc.title ?? tc.id}" is failing`,
    hint: `Fix the code (or the test) until ${tc.id} passes, then set its status to passed.`,
  }));

const unproven: Rule = (index) =>
  unprovenRequirements(index).map(r => ({
    ruleId: 'unproven-requirement', severity: 'warning', artifactId: r.id, artifactType: 'requirement',
    message: `Requirement "${r.title}" has test cases, but none has passed`,
    hint: `Run the test cases for ${r.id} and record the result (status passed or failed).`,
  }));

const doneWithoutCode: Rule = (index, config) =>
  [...index.stories.entries()]
    .filter(([id, { story }]) => DONE_STATUSES.has(String(story.status ?? '')) && storyCodeFiles(index, id, config).length === 0)
    .map(([id, { story }]) => ({
      ruleId: 'done-story-without-code', severity: 'warning', artifactId: id, artifactType: 'story',
      message: `Story "${story.title ?? id}" is done but lists no changed files`,
      hint: `Name ${id} in the commit messages that implement it, or list the files in devAgentRecord.filesModified; move it back if nothing was built.`,
    }));

/** Only runs when the caller can check the workspace (config.fileExists). */
const missingCodeFiles: Rule = (index, config) => {
  const exists = config.fileExists;
  if (!exists) return [];
  const findings: ValidationFinding[] = [];
  for (const [id, { story }] of index.stories) {
    for (const file of storyFiles(story)) {
      if (exists(file.path)) continue;
      const outside = workspaceRelative(file.path) === null;
      findings.push({
        ruleId: 'missing-code-file', severity: 'warning', artifactId: id, artifactType: 'story',
        message: outside
          ? `Lists ${file.path} as changed, but that path is outside the workspace`
          : `Lists ${file.path} as changed, but that file is not in the workspace`,
        hint: `Fix the path in ${id}'s devAgentRecord.filesModified, or mark the entry as deleted if the file was removed.`,
        ref: { field: 'devAgentRecord.filesModified', target: file.path },
      });
    }
  }
  return findings;
};

const nfrWithoutDecision: Rule = (index) =>
  nfrsWithoutDecision(index).map(r => ({
    ruleId: 'nfr-without-decision', severity: 'warning', artifactId: r.id, artifactType: 'requirement',
    message: `Non-functional requirement "${r.title}" is not addressed by any architecture decision`,
    hint: `Add ${r.id} to the relatedRequirements of the architecture decision that addresses it, or record a new decision.`,
  }));

/**
 * Acceptance criteria (with an id) of a committed story that no test case
 * names in relatedRequirements. Draft and backlog stories are left out: their
 * criteria still change. Only once the project links tests to criteria at
 * all (any test case names one): before that every criterion would be
 * flagged at once, which says nothing about where the gaps are. Setting the
 * rule explicitly in `validation.rules` turns it on from the start.
 */
const untestedAcceptanceCriteria: Rule = (index, config) => {
  // Covered criteria, per story: "S-1.1 AC-1" (ids repeat across stories).
  const covered = new Set<string>();
  for (const tc of index.testCases.values()) {
    for (const id of stringList(tc.relatedRequirements)) {
      const story = criterionStory(index, tc, id);
      if (story && story !== 'ambiguous') covered.add(`${story} ${id}`);
    }
  }
  if (covered.size === 0 && !config.rules?.['untested-acceptance-criterion']) return [];
  const findings: ValidationFinding[] = [];
  for (const [storyId, { story }] of index.stories) {
    if (!COMMITTED_STATUSES.has(String(story.status ?? ''))) continue;
    for (const acId of acceptanceCriterionIds(story)) {
      if (covered.has(`${storyId} ${acId}`) || index.requirements.has(acId)) continue;
      findings.push({
        ruleId: 'untested-acceptance-criterion', severity: 'warning', artifactId: storyId, artifactType: 'story',
        message: `Acceptance criterion ${acId} is not covered by any test case`,
        hint: `Write a test case for ${acId} and put "${acId}" in its relatedRequirements (with the requirement it verifies).`,
        ref: { field: 'acceptanceCriteria', target: acId },
      });
    }
  }
  return findings;
};

/** The stories a test case checks: its storyId, and the stories of the criteria it names. */
function storiesOfTest(index: ProjectIndex, tc: { storyId?: unknown; relatedRequirements?: unknown }): string[] {
  const out = new Set<string>();
  const direct = typeof tc.storyId === 'string' ? index.resolveStoryId(tc.storyId) : null;
  if (direct) out.add(direct);
  for (const id of stringList(tc.relatedRequirements)) {
    const story = criterionStory(index, tc, id);
    if (story && story !== 'ambiguous') out.add(story);
  }
  return [...out];
}

/**
 * The stories whose code a test case's result depends on: the stories it
 * checks, or, for a test linked only to requirements, the stories that
 * implement those requirements (their code is what the test exercises).
 */
function storiesCheckedBy(index: ProjectIndex, tc: { storyId?: unknown; relatedRequirements?: unknown }): string[] {
  const own = storiesOfTest(index, tc);
  if (own.length) return own;
  const reqs = new Set(stringList(tc.relatedRequirements).filter(id => index.requirements.has(id)));
  if (!reqs.size) return [];
  return [...index.stories].filter(([, { story }]) => stringList(story.requirementRefs).some(r => reqs.has(r))).map(([id]) => id);
}

const ZONED_TIME = /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * A passed test case whose last run (lastRunAt, set by importing results) is
 * older than the latest git change to the code of a story it checks (or, when
 * it names no story, of a story implementing its requirements). Results
 * typed in by hand carry no run time and are left alone.
 */
const staleTestResults: Rule = (index, config) => {
  if (!config.commits?.length) return [];
  const findings: ValidationFinding[] = [];
  for (const tc of index.testCases.values()) {
    // Only a full timestamp with a zone compares the same on every machine (imports write UTC).
    const ranAt = typeof tc.lastRunAt === 'string' && ZONED_TIME.test(tc.lastRunAt) ? Date.parse(tc.lastRunAt) : NaN;
    if (!testPassed(tc) || Number.isNaN(ranAt)) continue;
    for (const storyId of storiesCheckedBy(index, tc)) {
      const changedAt = storyLastCodeChange(index, storyId, config);
      if (changedAt === undefined || changedAt <= ranAt) continue;
      findings.push({
        ruleId: 'stale-test-result', severity: 'warning', artifactId: tc.id, artifactType: 'test-case',
        message: `Passed on ${new Date(ranAt).toISOString().slice(0, 10)}, before ${storyId}'s code last changed (${new Date(changedAt).toISOString().slice(0, 10)})`,
        hint: `Run ${tc.id} again and import the result; the change may have broken it.`,
      });
      break;
    }
  }
  return findings;
};

/** Runs looked at for flakiness: the latest ones, so a fixed test stops being flagged. */
export const FLAKY_WINDOW = 5;

/**
 * A test case whose result flipped at least twice within its latest runs
 * (pass → fail → pass, or fail → pass → fail): its result can't be trusted.
 * One flip is a break or a fix, not flakiness.
 */
const flakyTestCases: Rule = (index) => {
  const findings: ValidationFinding[] = [];
  for (const tc of index.testCases.values()) {
    if (testQuarantined(tc)) continue; // already set aside: quarantined-test-case reports it
    const recent = readRunHistory(tc.runHistory).slice(-FLAKY_WINDOW);
    const passed = recent.filter(r => r.status === 'passed').length;
    const failed = recent.length - passed;
    const flips = recent.filter((r, i) => i > 0 && r.status !== recent[i - 1].status).length;
    if (flips < 2) continue;
    findings.push({
      ruleId: 'flaky-test-case', severity: 'warning', artifactId: tc.id, artifactType: 'test-case',
      message: `Flaky: passed ${passed} and failed ${failed} of its last ${recent.length} runs`,
      hint: `Find what makes ${tc.id} unreliable (timing, test order, shared state) and fix it; until then its passes prove little.`,
    });
  }
  return findings;
};

/**
 * A passed test case or a done story whose requirement or criterion text
 * changed after it was checked (its recorded `verifiedAgainst` hash no longer
 * matches). Nothing is flagged until a hash has been recorded.
 */
const suspectLinks: Rule = (index) => {
  const findings: ValidationFinding[] = [];
  const flag = (id: string, artifactType: 'test-case' | 'story', recorded: unknown, what: string) => {
    for (const key of changedTargets(index, recorded)) {
      findings.push({
        ruleId: 'suspect-link', severity: 'warning', artifactId: id, artifactType,
        message: `${key} changed after ${id} ${what}`,
        hint: `Check that ${id} still fits the new ${key}; then confirm it (quick fix), or update ${id}.`,
        ref: { field: 'verifiedAgainst', target: key },
      });
    }
  };
  for (const tc of index.testCases.values()) {
    if (testPassed(tc)) flag(tc.id, 'test-case', (tc as { verifiedAgainst?: unknown }).verifiedAgainst, 'last passed against it');
  }
  for (const [storyId, { story }] of index.stories) {
    if (DONE_STATUSES.has(String(story.status ?? ''))) flag(storyId, 'story', (story as { verifiedAgainst?: unknown }).verifiedAgainst, 'was done against it');
  }
  return findings;
};

/** A quarantined test: kept visible until it is fixed and released, since it proves nothing meanwhile. */
const quarantinedTestCases: Rule = (index) =>
  [...index.testCases.values()].filter(testQuarantined).map(tc => ({
    ruleId: 'quarantined-test-case', severity: 'warning', artifactId: tc.id, artifactType: 'test-case',
    message: 'Quarantined: its passes prove nothing until it is released (failures still show)',
    hint: `Fix what makes ${tc.id} unreliable, then take it out of quarantine (quick fix) so it counts again.`,
  }));

/** A done story whose code its tests exercise less than the threshold (needs lcov reports). */
const uncoveredStoryCode: Rule = (index, config) => {
  const threshold = config.coverageThreshold ?? DEFAULT_COVERAGE_THRESHOLD;
  const findings: ValidationFinding[] = [];
  for (const [storyId, { story }] of index.stories) {
    if (!DONE_STATUSES.has(String(story.status ?? ''))) continue;
    const c = storyCoverage(index, storyId, config);
    if (!c || c.pct >= threshold) continue;
    findings.push({
      ruleId: 'uncovered-story-code', severity: 'warning', artifactId: storyId, artifactType: 'story',
      message: `Its tests cover ${c.pct}% of the lines in its ${c.files} code file${c.files === 1 ? '' : 's'} (below ${threshold}%)`,
      hint: `Add tests for the untested paths in ${storyId}'s files, then run the coverage report again.`,
    });
  }
  return findings;
};

const REVIEW_OR_DONE = new Set(['review', 'in-review', ...DONE_STATUSES]);

/** A story in review or done that has not confirmed every required Definition of Done item. */
const dodUnconfirmed: Rule = (index) => {
  const required = index.requiredDod;
  if (!required.size) return [];
  const findings: ValidationFinding[] = [];
  for (const [storyId, { story }] of index.stories) {
    if (!REVIEW_OR_DONE.has(String(story.status ?? ''))) continue;
    // An item only a person may confirm counts only when ticked on the card page ("you"); a tick
    // with no record of who made it (older data, a hand or agent edit) doesn't. This guards
    // against agent mistakes; it is not tamper-proof, the file is plain JSON.
    const by = (story as { dodConfirmedBy?: Record<string, unknown> }).dodConfirmedBy ?? {};
    const confirmed = new Set(stringList((story as { dodConfirmed?: unknown }).dodConfirmed)
      .filter(id => !index.personOnlyDod.has(id) || by[id] === 'you'));
    const missing = [...required.keys()].filter(id => !confirmed.has(id));
    if (!missing.length) continue;
    findings.push({
      ruleId: 'definition-of-done-unconfirmed', severity: 'warning', artifactId: storyId, artifactType: 'story',
      message: `${missing.length} required Definition of Done item${missing.length === 1 ? '' : 's'} not confirmed: ${missing.join(', ')}`,
      hint: `Check each item for ${storyId} and confirm it on the card page (or add its id to dodConfirmed).`,
    });
  }
  return findings;
};

interface RuleDefinition {
  id: ValidationRuleId;
  /** Severity unless the project configures another (`off` = not reported). */
  defaultSetting: RuleSetting;
  check: Rule;
}

/** Rules in report order; within a severity, findings keep this order. */
const RULES: readonly RuleDefinition[] = [
  { id: 'duplicate-id', defaultSetting: 'error', check: duplicateIds },
  { id: 'dangling-reference', defaultSetting: 'error', check: danglingReferences },
  { id: 'status-order', defaultSetting: 'error', check: statusOrder },
  { id: 'unverified-requirement', defaultSetting: 'warning', check: unverified },
  { id: 'unimplemented-requirement', defaultSetting: 'warning', check: unimplemented },
  { id: 'epic-without-stories', defaultSetting: 'warning', check: epicsWithoutStories },
  { id: 'story-without-acceptance-criteria', defaultSetting: 'warning', check: storiesWithoutAcceptanceCriteria },
  { id: 'orphan-test-case', defaultSetting: 'warning', check: orphanTestCases },
  { id: 'failing-test-case', defaultSetting: 'warning', check: failingTests },
  { id: 'unproven-requirement', defaultSetting: 'warning', check: unproven },
  { id: 'done-story-without-code', defaultSetting: 'warning', check: doneWithoutCode },
  { id: 'missing-code-file', defaultSetting: 'warning', check: missingCodeFiles },
  // Off by default: architecture files written before decisions linked to
  // requirements would flag every NFR.
  { id: 'nfr-without-decision', defaultSetting: 'off', check: nfrWithoutDecision },
  { id: 'untested-acceptance-criterion', defaultSetting: 'warning', check: untestedAcceptanceCriteria },
  { id: 'stale-test-result', defaultSetting: 'warning', check: staleTestResults },
  { id: 'flaky-test-case', defaultSetting: 'warning', check: flakyTestCases },
  { id: 'suspect-link', defaultSetting: 'warning', check: suspectLinks },
  { id: 'quarantined-test-case', defaultSetting: 'warning', check: quarantinedTestCases },
  { id: 'outdated-sign-off', defaultSetting: 'warning', check: outdatedSignOffs },
  { id: 'uncovered-story-code', defaultSetting: 'off', check: uncoveredStoryCode },
  { id: 'definition-of-done-unconfirmed', defaultSetting: 'warning', check: dodUnconfirmed },
];

export const RULE_IDS: readonly ValidationRuleId[] = RULES.map(r => r.id);

/** The severity a rule reports at under `config` (`off` = not run). */
export function ruleSetting(ruleId: ValidationRuleId, config: ValidationConfig = getValidationConfig()): RuleSetting {
  return config.rules?.[ruleId] ?? RULES.find(r => r.id === ruleId)?.defaultSetting ?? 'off';
}

export function validateIndex(index: ProjectIndex, config: ValidationConfig = getValidationConfig()): ValidationReport {
  const all = RULES.flatMap(rule => {
    const setting = ruleSetting(rule.id, config);
    if (setting === 'off') return [];
    return rule.check(index, config).map(f => ({ ...f, severity: setting }));
  });
  const findings = [...all.filter(f => f.severity === 'error'), ...all.filter(f => f.severity === 'warning')];
  return {
    findings,
    counts: {
      error: findings.filter(f => f.severity === 'error').length,
      warning: findings.filter(f => f.severity === 'warning').length,
    },
    artifactCount: index.requirements.size + index.epics.size + index.stories.size + index.testCases.size + index.decisions.size + index.linked.size,
  };
}

export function validateProject(state: Readonly<BmadArtifacts>, config: ValidationConfig = getValidationConfig()): ValidationReport {
  return validateIndex(buildProjectIndex(state), config);
}
