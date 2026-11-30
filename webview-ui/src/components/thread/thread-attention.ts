/**
 * The board's "needs you" items (an agent's questions, an approval, a
 * stopped run, a pause) by card, for the Thread's run banner. Input comes
 * from the extension's kanban:inbox message; anything malformed is skipped.
 */
export interface ThreadAttention {
  kind: string;
  reason: string;
  /** An agent's questions, or proposed card titles. */
  details: string[];
}

const MAX_DETAILS = 5;

export function attentionByCard(items: unknown): Map<string, ThreadAttention> {
  const out = new Map<string, ThreadAttention>();
  for (const raw of Array.isArray(items) ? items : []) {
    const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    if (typeof it.artifactId !== 'string' || !it.artifactId) continue;
    const details = Array.isArray(it.details) ? it.details.filter((d): d is string => typeof d === 'string').slice(0, MAX_DETAILS) : [];
    out.set(it.artifactId, {
      kind: typeof it.kind === 'string' ? it.kind : 'attention',
      reason: typeof it.reason === 'string' ? it.reason : 'Needs you',
      details,
    });
  }
  return out;
}
