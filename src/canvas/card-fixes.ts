// ─── One-click fixes for a card's findings (thread view) ────────────────────
// For each finding that has a quick fix (the same ones the Problems panel's
// light bulb offers), the card carries { message, kind, title } so the thread
// can show a button; clicking sends the message back and the extension
// re-plans from the current project before changing anything.
// Pure: findings and a planner in, a map out.

import type { ValidationFinding } from '../validation/types';

export type CardFixKind = 'fix' | 'draft-test';

export interface CardFix {
  /** The finding's message (how the extension finds it again). */
  message: string;
  kind: CardFixKind;
  /** What the button says, e.g. "Remove the reference to FR-9". */
  title: string;
  /** For an untested acceptance criterion: its id. */
  ac?: string;
}

/** What a finding's fix would be, or null when it has none. */
export type FixPlanner = (f: ValidationFinding) => { kind: CardFixKind; title: string } | null;

const UNTESTED_AC = /^Acceptance criterion (\S+) is not covered/;

export function fixesByCard(findings: readonly ValidationFinding[], plan: FixPlanner): Map<string, CardFix[]> {
  const out = new Map<string, CardFix[]>();
  for (const f of findings) {
    let planned: ReturnType<FixPlanner>;
    try {
      planned = plan(f);
    } catch {
      planned = null; // a planner failing on odd JSON must not hide the other fixes
    }
    if (!planned) continue;
    const ac = f.ruleId === 'untested-acceptance-criterion' ? UNTESTED_AC.exec(f.message)?.[1] : undefined;
    const fix: CardFix = { message: f.message, ...planned, ...(ac ? { ac } : {}) };
    out.set(f.artifactId, [...(out.get(f.artifactId) ?? []), fix]);
  }
  return out;
}

/** Cards with their fixes attached (new objects; cards without fixes unchanged). */
export function attachCardFixes<T extends { id: string }>(cards: readonly T[], fixes: ReadonlyMap<string, CardFix[]>): (T & { fixes?: CardFix[] })[] {
  return cards.map(c => (fixes.has(c.id) ? { ...c, fixes: fixes.get(c.id) } : c));
}
