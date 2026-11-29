// ─── Project validation: shared types ───────────────────────────────────────

export type FindingSeverity = 'error' | 'warning';

export type ValidationRuleId =
  | 'duplicate-id'
  | 'dangling-reference'
  | 'status-order'
  | 'unverified-requirement'
  | 'unimplemented-requirement'
  | 'epic-without-stories'
  | 'story-without-acceptance-criteria'
  | 'orphan-test-case';

export type ArtifactKind = 'requirement' | 'epic' | 'story' | 'test-case';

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
}

export interface ValidationReport {
  /** Errors first, then warnings, each in rule order. */
  findings: ValidationFinding[];
  counts: Record<FindingSeverity, number>;
  /** Requirements + epics + stories + test cases that were checked. */
  artifactCount: number;
}

/** One row of a trace: an element reachable from the traced one. */
export interface TraceRow {
  direction: 'upstream' | 'downstream';
  id: string;
  type: ArtifactKind;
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
