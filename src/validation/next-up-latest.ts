// ─── Latest Next Up rows, without the view's dependencies ───────────────────
// The Next Up view recomputes on a timer after each project change. The canvas
// transform reads the latest rows from here (importing the view itself would
// pull VS Code tree-view and board code into the transform) and re-renders
// when they change, so canvas cards never lag a step behind Next Up.

export interface LatestNextUpRow { rank: number; gap: string; role: string; id: string }

let latest: readonly LatestNextUpRow[] = [];
const listeners = new Set<() => void>();

export function latestNextUpRows(): readonly LatestNextUpRow[] {
  return latest;
}

export function setLatestNextUpRows(rows: readonly LatestNextUpRow[]): void {
  latest = rows;
  listeners.forEach(fn => {
    try { fn(); } catch { /* a closed panel must not stop the others */ }
  });
}

/**
 * Something else behind the canvas's card signals changed (e.g. new commits
 * for code links): tell the same listeners to re-render.
 */
export function notifyCardSignalsChanged(): void {
  setLatestNextUpRows(latest);
}

/** Called after every Next Up recompute; returns an unsubscribe function. */
export function onLatestNextUpRows(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
