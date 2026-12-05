// ─── Webviews that show the Agentic board ────────────────────────────────────
// The board can live in more than one webview: the Canvas editor tab (where
// people use it), the canvas sidebar view, and the dedicated board view.
// Live updates (a run ended, progress lines, Inbox, team changes) must reach
// every one of them, not only the dedicated view, which is usually hidden.
// A webview joins when it sends the board handler a message; one that has
// been closed drops out the first time a post to it fails.

import * as vscode from 'vscode';

const hosts = new Set<vscode.Webview>();
const added = new vscode.EventEmitter<vscode.Webview>();

/** Fires once per webview when it starts talking to the board. */
export const onBoardHostAdded = added.event;

const mounted = new vscode.EventEmitter<vscode.Webview>();
/**
 * Fires each time a board mounts in a webview (it posts `kanban:boardMounted`).
 * A webview can join before its board is on screen (the Canvas starts on
 * Plan), so per-card state is replayed here, when the board can take it.
 */
export const onBoardMounted = mounted.event;

export function boardMounted(webview: vscode.Webview): void {
  addBoardHost(webview);
  mounted.fire(webview);
  // A card asked for before the board was on screen (the canvas was closed, or on Plan).
  if (pendingFocus && Date.now() < pendingFocus.until) {
    try { void webview.postMessage({ type: 'kanban:focusCard', artifactId: pendingFocus.artifactId }); } catch { /* disposed */ }
  }
  pendingFocus = undefined;
}

/** How long a card asked for waits for a board to mount. */
const FOCUS_WAIT_MS = 15_000;
let pendingFocus: { artifactId: string; until: number } | undefined;

/** Open this card on the next board that mounts (soon), as well as on any board already showing. */
export function focusCardWhenMounted(artifactId: string): void {
  pendingFocus = { artifactId, until: Date.now() + FOCUS_WAIT_MS };
}

export function addBoardHost(webview: vscode.Webview): void {
  if (hosts.has(webview)) return;
  hosts.add(webview);
  added.fire(webview);
}

/** Post to every board webview except `skip` (already posted to by the caller). */
export function postToBoardHosts(message: unknown, skip?: vscode.Webview): void {
  for (const webview of [...hosts]) {
    if (webview === skip) continue;
    try {
      void Promise.resolve(webview.postMessage(message)).then(undefined, () => hosts.delete(webview));
    } catch {
      hosts.delete(webview); // disposed panel
    }
  }
}

/** For tests. */
export function boardHostCount(): number {
  return hosts.size;
}

export function clearBoardHosts(): void {
  hosts.clear();
}
