// ─── /convert-to-json ────────────────────────────────────────────────────────
// Markdown artifacts become one epics.json. The board's agent converts them (a
// CLI such as Claude Code, so a subscription works), or the selected model,
// held to the epics schema where the provider has structured output. The
// answer must be that one object.

import type * as vscode from 'vscode';
import { extractJson } from '../lib/json-extract';
import { askBoardModel, NO_MODEL_ERROR, signalFor } from '../workflow/harness/board-ask';
import { CONVERT_WORKFLOW } from '../workflow/harness/one-off-runs';

/** The artifact type the conversion writes (epics.json); its schema guides the model. */
export const CONVERT_ARTIFACT_TYPE = 'epics';
/** A whole project's markdown can take an agent a while to read. */
const CONVERT_TIMEOUT_MS = 15 * 60_000;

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

const SCHEMA_VERSION = /^\d+\.\d+\.\d+$/;

/**
 * The metadata the epics schema requires, set by the extension rather than
 * trusted to the model (a live run left out artifactType and timestamps).
 * The model's other metadata, such as the project name, is kept.
 */
export function withEpicsMetadata(data: ConvertedEpics, now: Date): ConvertedEpics {
  const given = data.metadata ?? {};
  const at = now.toISOString();
  return {
    ...data,
    metadata: {
      ...given,
      schemaVersion: typeof given.schemaVersion === 'string' && SCHEMA_VERSION.test(given.schemaVersion) ? given.schemaVersion : '1.0.0',
      artifactType: CONVERT_ARTIFACT_TYPE,
      timestamps: { created: at, lastModified: at },
    },
  };
}

export type ConvertOutcome =
  | { readonly ok: true; readonly data: ConvertedEpics; readonly via: string }
  | { readonly ok: false; readonly error: string; readonly noModel?: boolean };

/** Ask the board's agent for the conversion and read its answer. Never throws. */
export async function convertWithBoardAgent(prompt: string, token: vscode.CancellationToken): Promise<ConvertOutcome> {
  const cancel = signalFor(token);
  try {
    const answer = await askBoardModel(prompt, {
      workflowId: CONVERT_WORKFLOW, artifactType: CONVERT_ARTIFACT_TYPE, signal: cancel.signal, timeoutMs: CONVERT_TIMEOUT_MS,
    });
    if (!answer.ok) return { ok: false, error: answer.error, noModel: answer.error === NO_MODEL_ERROR };
    const read = readConversion(answer.text);
    return read.ok ? { ok: true, data: withEpicsMetadata(read.data, new Date()), via: answer.via } : read;
  } finally {
    cancel.dispose();
  }
}

/** The prompt that turns a project's markdown artifacts into one epics.json. */
export function buildConversionPrompt(combinedContent: string, now: Date): string {
  return `You are a BMAD (Business Method for AI Development) expert. Convert the following markdown artifacts into a structured JSON format following the BMAD schema.

${combinedContent}

Generate a complete JSON file with this structure:
{
    "metadata": {
        "schemaVersion": "1.0.0",
        "artifactType": "epics",
        "projectName": "extracted from content",
        "generatedAt": "${now.toISOString()}",
        "generator": "Agile Agent Canvas Converter"
    },
    "content": {
        "overview": {
            "projectName": "name",
            "problemStatement": "extracted problem",
            "targetUsers": ["user types"],
            "valueProposition": "value"
        },
        "requirementsInventory": {
            "functional": [
                {"id": "FR-1", "title": "title", "description": "desc", "capabilityArea": "area"}
            ],
            "nonFunctional": [
                {"id": "NFR-1", "title": "title", "description": "desc", "category": "Performance|Security|etc"}
            ]
        },
        "epics": [
            {
                "id": "EPIC-1",
                "title": "Epic Title",
                "goal": "what this epic achieves",
                "valueDelivered": "business value",
                "functionalRequirements": ["FR-1"],
                "status": "draft",
                "stories": [
                    {
                        "id": "STORY-1-1",
                        "title": "Story Title",
                        "userStory": {
                            "asA": "user role",
                            "iWant": "capability",
                            "soThat": "benefit"
                        },
                        "acceptanceCriteria": [
                            {"given": "context", "when": "action", "then": "result"}
                        ],
                        "storyPoints": 3,
                        "status": "draft"
                    }
                ]
            }
        ]
    }
}

Extract ALL epics and stories from the markdown. Be thorough - don't miss any content.
Output ONLY the JSON, no explanation.`;
}
