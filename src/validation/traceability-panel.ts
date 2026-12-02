// ─── Traceability panel (VS Code) ───────────────────────────────────────────
// Command "Show Traceability": the matrix in an editor tab, refreshed as the
// project changes; clicking an id opens the artifact where it is written.

import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import type { ArtifactStore } from '../state/artifact-store';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { getValidationConfig } from './config';
import { buildMatrix } from './matrix';
import { COVERAGE_HISTORY_FILE, readCoverageHistory } from './coverage';
import { TRACEABILITY_FILTERS, traceabilityHtml, type TraceabilityFilter } from './traceability-html';
import { openArtifact } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';

const REFRESH_DEBOUNCE_MS = 500;
export const SHOW_TRACEABILITY_COMMAND = 'agileagentcanvas.showTraceability';

/** The filter a caller asked for: "gaps", or { filter: "gaps" }; undefined for anything else (a tree item, nothing). */
export function traceabilityFilterOf(arg: unknown): TraceabilityFilter | undefined {
  const f = typeof arg === 'string' ? arg : arg && typeof arg === 'object' ? (arg as { filter?: unknown }).filter : undefined;
  return typeof f === 'string' && (TRACEABILITY_FILTERS as readonly string[]).includes(f) ? f as TraceabilityFilter : undefined;
}
const ID = /^[A-Za-z0-9][\w./:-]{0,119}$/;

async function readHistoryText(folder: vscode.Uri | null): Promise<string | undefined> {
  if (!folder) return undefined;
  try { return Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder, COVERAGE_HISTORY_FILE))).toString('utf8'); }
  catch { return undefined; }
}

export function registerTraceabilityPanel(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  let panel: vscode.WebviewPanel | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const render = async (filter?: TraceabilityFilter) => {
    if (!panel) return;
    const rows = buildMatrix(buildProjectIndex(store.getState()), getValidationConfig());
    const history = readCoverageHistory(await readHistoryText(outputUri()));
    panel.webview.html = traceabilityHtml({ rows, history, nonce: randomBytes(16).toString('base64'), cspSource: panel.webview.cspSource, ...(filter ? { filter } : {}) });
  };

  const show = async (filter?: TraceabilityFilter) => {
    if (panel) {
      panel.reveal();
      if (filter) void panel.webview.postMessage({ type: 'filter', filter });
      return;
    }
    panel = vscode.window.createWebviewPanel('agileagentcanvas.traceability', 'Traceability', vscode.ViewColumn.Active, {
      enableScripts: true, localResourceRoots: [],
    });
    const sub = store.onDidChangeArtifacts(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void render(); }, REFRESH_DEBOUNCE_MS);
    });
    panel.webview.onDidReceiveMessage(async (m: { type?: unknown; id?: unknown }) => {
      // From the webview: only an id to open, checked before use.
      if (m?.type !== 'open' || typeof m.id !== 'string' || !ID.test(m.id)) return;
      const opened = await openArtifact(outputUri, m.id).catch(() => false);
      if (!opened) void vscode.window.showInformationMessage(`${m.id} is not written in any artifact file.`);
    });
    panel.onDidDispose(() => { sub.dispose(); if (timer) clearTimeout(timer); panel = undefined; });
    await render(filter);
  };

  // From a link or button: optionally the filter to open on ("gaps", "failing"); anything else is ignored.
  context.subscriptions.push(vscode.commands.registerCommand(SHOW_TRACEABILITY_COMMAND, (arg?: unknown) =>
    show(traceabilityFilterOf(arg)).catch((err: unknown) => { void vscode.window.showErrorMessage(`Could not show traceability: ${errMsg(err)}`); })));
}
