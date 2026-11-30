// ─── Validation tool handlers ───────────────────────────────────────────────
// Input → JSON-ready output for the validate / trace / query operations.
// Shared by the Copilot LM tools and the `aac` CLI so both give the same
// answers. Inputs come from an LLM or a command line: validate them here.

import type { BmadArtifacts } from '../types';
import { buildProjectIndex } from './project-index';
import { traceElement, unimplementedRequirements, unprovenRequirements, unverifiedRequirements } from './queries';
import { validateIndex } from './validate';
import { nextUp, PROCESS_ROLES } from './next-up';
import type { NextUpRow } from './next-up';
import type { FindingSeverity, RequirementSummary, TraceRow, ValidationFinding } from './types';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

export interface ValidateInput {
  severity?: string;
  rule?: string;
  limit?: number;
}

export interface ValidateOutput {
  ok: true;
  /** True when there are no errors and no warnings. */
  clean: boolean;
  counts: Record<FindingSeverity, number>;
  artifactCount: number;
  findings: ValidationFinding[];
  truncated: boolean;
}

function clampLimit(limit: unknown): number {
  const n = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_LIMIT;
  return Math.min(Math.max(n, 1), MAX_LIMIT);
}

export function runValidateTool(state: Readonly<BmadArtifacts>, input: ValidateInput): ValidateOutput {
  const report = validateIndex(buildProjectIndex(state));
  const filtered = report.findings.filter(f =>
    (!input.severity || f.severity === input.severity) && (!input.rule || f.ruleId === input.rule));
  const limit = clampLimit(input.limit);
  return {
    ok: true,
    clean: report.findings.length === 0,
    counts: report.counts,
    artifactCount: report.artifactCount,
    findings: filtered.slice(0, limit),
    truncated: filtered.length > limit,
  };
}

export type ToolFailure = { ok: false; reason: string; message: string };

export type TraceOutput = { ok: true; id: string; rows: TraceRow[] } | ToolFailure;

export function runTraceTool(state: Readonly<BmadArtifacts>, input: { id?: string }): TraceOutput {
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) return { ok: false, reason: 'missing_id', message: 'Provide the id of a requirement, epic, story, test case or decision, or a file path, to trace.' };
  const rows = traceElement(buildProjectIndex(state), id);
  if (!rows) return { ok: false, reason: 'not_found', message: `Nothing has id "${id}", and no story's code includes a file by that path` };
  return { ok: true, id, rows };
}

export const QUERY_NAMES = ['next-up', 'unverified-requirements', 'unproven-requirements', 'unimplemented-requirements'] as const;
export type QueryName = typeof QUERY_NAMES[number];

export type QueryOutput =
  | { ok: true; name: 'next-up'; rows: NextUpRow[] }
  | { ok: true; name: Exclude<QueryName, 'next-up'>; rows: RequirementSummary[] }
  | ToolFailure;

export function runQueryTool(state: Readonly<BmadArtifacts>, input: { name?: string; role?: string }): QueryOutput {
  const name = input.name as QueryName;
  if (!QUERY_NAMES.includes(name)) {
    return { ok: false, reason: 'unknown_query', message: `Unknown query "${input.name ?? ''}". Use one of: ${QUERY_NAMES.join(', ')}` };
  }
  const role = typeof input.role === 'string' && input.role ? input.role : undefined;
  if (role && !(PROCESS_ROLES as readonly string[]).includes(role)) {
    return { ok: false, reason: 'unknown_role', message: `Unknown role "${role}". Use one of: ${PROCESS_ROLES.join(', ')}` };
  }
  const index = buildProjectIndex(state);
  if (name === 'next-up') return { ok: true, name, rows: nextUp(index, { role }) };
  const query = { 'unverified-requirements': unverifiedRequirements, 'unproven-requirements': unprovenRequirements, 'unimplemented-requirements': unimplementedRequirements }[name];
  return { ok: true, name, rows: query(index) };
}
