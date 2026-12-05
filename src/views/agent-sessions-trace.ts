// ─── What "View trace" opens in Agent Sessions ──────────────────────────────
// A run tied to a card is best read as that card's conversation (every step
// the agent took, live); its trace file holds only the launch decision. Other
// rows open the trace viewer, under the id the trace recorder used: the
// panel's own `term:` / `health:` row prefix is not part of it.

export type TraceTarget =
  | { readonly kind: 'card'; readonly artifactId: string }
  | { readonly kind: 'trace'; readonly sessionId: string };

const ROW_PREFIX = /^(?:term|health):/;

export function traceTarget(rowId: string | undefined, artifactId?: string): TraceTarget | null {
  if (artifactId) return { kind: 'card', artifactId };
  if (!rowId) return null;
  return { kind: 'trace', sessionId: rowId.replace(ROW_PREFIX, '') };
}
