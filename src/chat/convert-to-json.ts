// ─── /convert-to-json ────────────────────────────────────────────────────────
// Markdown artifacts become one epics.json, so the model is held to the epics
// schema (structured output where the provider has it) and its answer must be
// that one object.

import { extractJson } from '../lib/json-extract';

/** The artifact type the conversion writes (epics.json); its schema guides the model. */
export const CONVERT_ARTIFACT_TYPE = 'epics';
/** Cost-tracking workflow name. */
export const CONVERT_WORKFLOW = 'convert-to-json';

/** The converted document, as the rest of the command reads it. */
export interface ConvertedEpics {
  readonly metadata?: Record<string, unknown>;
  readonly content?: {
    readonly epics?: Array<{ id?: string; title?: string; goal?: string; stories?: Array<string | { id?: string; title?: string; status?: string }> }>;
    readonly requirementsInventory?: { functional?: unknown[] };
  };
}

export type ConversionResult =
  | { readonly ok: true; readonly data: ConvertedEpics }
  | { readonly ok: false; readonly error: string };

/** The model's answer as the epics document: one JSON object with a content.epics list. */
export function readConversion(answer: string): ConversionResult {
  const parsed = extractJson(answer);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (Array.isArray(parsed.data)) return { ok: false, error: 'expected one JSON object, got a list' };
  const content = (parsed.data as ConvertedEpics).content;
  if (!content || typeof content !== 'object' || !Array.isArray(content.epics)) {
    return { ok: false, error: 'the JSON has no content.epics list' };
  }
  return { ok: true, data: parsed.data as ConvertedEpics };
}
