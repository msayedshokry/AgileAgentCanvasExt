// ─── Card drafts from code ───────────────────────────────────────────────────
// Turn a selection, a TODO comment or a reported problem into a card draft that
// points back at the file and lines it came from. Pure; editor-capture.ts wires
// it to the editor menu and the light bulb.

import type { CardDraft } from './quick-card';

const TODO_RE = /\b(TODO|FIXME|HACK|XXX)\b[\s:(\-–—]*(?:[\w.@-]+\)\s*[:\-–—]?\s*)?(.*)$/;
const MAX_QUOTE = 2000;

export interface CodeSpot {
  /** Path relative to the workspace (or absolute outside it). */
  readonly file: string;
  /** Zero-based, inclusive. */
  readonly startLine: number;
  readonly endLine: number;
  /** The selected text, or the line when nothing is selected. */
  readonly text: string;
  /** A problem reported at this spot (compiler, linter…). */
  readonly problem?: string;
}

/** The text of a TODO/FIXME comment on this line, without comment markers; null when there is none. */
export function todoText(line: string): string | null {
  const m = TODO_RE.exec(line);
  if (!m) return null;
  const text = m[2].replace(/\s*(\*\/|-->|#}|%>)\s*$/, '').trim();
  return text || m[1];
}

/** True when the line holds a TODO-style comment. */
export function isTodoLine(line: string): boolean {
  return TODO_RE.test(line);
}

const firstLine = (text: string): string => text.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? '';

export function lineRange(spot: Pick<CodeSpot, 'startLine' | 'endLine'>): string {
  return spot.startLine === spot.endLine ? `L${spot.startLine + 1}` : `L${spot.startLine + 1}-L${spot.endLine + 1}`;
}

/** The card for a spot in the code; null when there is nothing to name it by. */
export function captureDraft(spot: CodeSpot): CardDraft | null {
  const todo = spot.text.split(/\r?\n/).map(todoText).find((t): t is string => t !== null);
  const title = spot.problem ? `Fix: ${firstLine(spot.problem)}` : todo ?? firstLine(spot.text);
  if (!title) return null;
  const where = `${spot.file}:${spot.startLine + 1}`;
  const quote = spot.text.length > MAX_QUOTE ? `${spot.text.slice(0, MAX_QUOTE)}…` : spot.text;
  return {
    title,
    notes: [spot.problem ? `Problem reported at ${where}:\n${spot.problem}` : `From ${where}.`, '', '```', quote, '```'].join('\n'),
    references: [{
      source: spot.file,
      section: lineRange(spot),
      relevance: spot.problem ? 'Where the problem is reported' : 'The code this card is about',
      quote,
    }],
  };
}
