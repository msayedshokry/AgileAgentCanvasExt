// ─── Project validation: shared types ───────────────────────────────────────

export type FindingSeverity = 'error' | 'warning';
/** A rule's configured severity; `off` drops its findings. */
export type RuleSetting = FindingSeverity | 'off';

export type ValidationRuleId =
  | 'duplicate-id'
  | 'dangling-reference'
  | 'status-order'
  | 'unverified-requirement'
  | 'unimplemented-requirement'
  | 'epic-without-stories'
  | 'story-without-acceptance-criteria'
  | 'orphan-test-case'
  | 'failing-test-case'
  | 'unproven-requirement'
  | 'done-story-without-code'
  | 'missing-code-file'
  | 'nfr-without-decision'
  | 'untested-acceptance-criterion'
  | 'stale-test-result'
  | 'flaky-test-case'
  | 'suspect-link'
  | 'quarantined-test-case'
  | 'outdated-sign-off'
  | 'uncovered-story-code'
  | 'definition-of-done-unconfirmed';

export type ArtifactKind = 'requirement' | 'epic' | 'story' | 'test-case' | 'decision' | 'use-case' | 'risk' | 'ux';

/** One problem found in the project's artifacts. */
export interface ValidationFinding {
  ruleId: ValidationRuleId;
  /** Errors break the model and block commits; warnings are gaps to fill. */
  severity: FindingSeverity;
  artifactId: string;
  artifactType: ArtifactKind;
  message: string;
  /** What to do about it, phrased for a person or an agent. */
  hint: string;
  /** For a broken reference (or a missing file): the field holding it and the missing id or path. */
  ref?: { field: string; target: string };
  /** For an impossible status: the furthest status the story may have now. */
  suggestedStatus?: string;
}

export interface ValidationReport {
  /** Errors first, then warnings, each in rule order. */
  findings: ValidationFinding[];
  counts: Record<FindingSeverity, number>;
  /** Requirements + epics + stories + test cases + decisions that were checked. */
  artifactCount: number;
}

/** One row of a trace: an element reachable from the traced one (or a file a story changed). */
export interface TraceRow {
  direction: 'upstream' | 'downstream';
  id: string;
  type: ArtifactKind | 'file';
  status: string;
  title: string;
}

/** A requirement as returned by the gap queries. */
export interface RequirementSummary {
  id: string;
  title: string;
  status: string;
  verificationMethod: string;
}
