// ─── Next Up view (sidebar) ─────────────────────────────────────────────────
// What the process says to do next, grouped by step: the same answer as
// `aac query next-up` and the agileagentcanvas_validation_query tool.
// Click a row to open the artifact's form (its JSON when the canvas has no card for it); Start runs the step's
// skill in chat for that element; Open on Board shows a story's card. Filter
// by role from the view's title bar.

import { setLatestNextUpRows } from './next-up-latest';
import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import { createLogger } from '../utils/logger';
import { errMsg } from '../utils/error';
import { buildProjectIndex } from './project-index';
import { groupByStep, nextUp, PROCESS_ROLES, startPhrase } from './next-up';
import { resolveBundledSkillPath } from '../views/skill-launch';
import type { NextUpGroup, NextUpRow, ProcessRole } from './next-up';
import { openArtifact } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';
import type { ArtifactKind } from './types';

const logger = createLogger('validation');
const VIEW_ID = 'agileagentcanvas.nextUp';
const REFRESH_DEBOUNCE_MS = 1000;
const ALL_ROLES = 'All roles';

type Node = { kind: 'step'; group: NextUpGroup } | { kind: 'row'; row: NextUpRow };

const KIND_ICONS: Record<ArtifactKind, string> = {
  requirement: 'checklist',
  epic: 'layers',
  story: 'book',
  'test-case': 'beaker',
  decision: 'law',
  'use-case': 'person',
  risk: 'warning',
  ux: 'symbol-color',
};

class NextUpProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private groups: NextUpGroup[] = [];
  role: ProcessRole | undefined;

  constructor(private readonly store: ArtifactStore) {}

  dispose(): void {
    this.changed.dispose();
  }

  /** Every role's rows from the last reload (the board shows them all). */
  allRows: NextUpRow[] = [];

  /** Recompute; returns the number of waiting items shown (after the role filter). */
  reload(): number {
    try {
      this.allRows = nextUp(buildProjectIndex(this.store.getState()));
    } catch (err) {
      logger.warn(`[validation] Next Up failed: ${errMsg(err)}`);
      this.allRows = [];
    }
    const shown = this.role ? this.allRows.filter(r => r.role === this.role) : this.allRows;
    this.groups = groupByStep(shown);
    this.changed.fire();
    return shown.length;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'step') {
      const { group } = node;
      const roles = [...new Set(group.rows.map(r => r.role))].join(', ');
      const item = new vscode.TreeItem(`${group.rank}. ${capitalize(group.gap)}`, vscode.TreeItemCollapsibleState.Expanded);
      item.description = `${roles} · ${group.rows.length}`;
      item.contextValue = 'nextUpStep';
      return item;
    }
    const { row } = node;
    const item = new vscode.TreeItem(row.id, vscode.TreeItemCollapsibleState.None);
    item.description = row.title;
    // Plain text: titles and hints come from artifact data, which must not render links or images.
    item.tooltip = `${row.id} ${row.title}\n\n${row.role} — ${row.gap}\n\n${row.hint}`;
    item.iconPath = new vscode.ThemeIcon((row.kind && KIND_ICONS[row.kind]) || 'circle-outline');
    // Drives the row's inline buttons (package.json menus): Start runs the step's skill in chat.
    item.contextValue = ['nextUpRow', row.skill ? 'startable' : '', row.kind === 'story' ? 'story' : ''].filter(Boolean).join(' ');
    item.command = { command: 'agileagentcanvas.nextUp.open', title: 'Open', arguments: [row.id] };
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.groups.map(group => ({ kind: 'step', group }));
    return node.kind === 'step' ? node.group.rows.map(row => ({ kind: 'row', row })) : [];
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ── Next up on the board ──────────────────────────────────────────────────
// The board's Inbox lists the top of the same queue. It gets plain data only;
// Start sends back id + gap, and the row is looked up here again, so nothing
// the webview sends is trusted as a row.

const BOARD_ROWS = 8;
let latestRows: NextUpRow[] = [];
const rowListeners = new Set<(rows: readonly NextUpRow[]) => void>();

function publishRows(rows: NextUpRow[]): void {
  latestRows = rows;
  rowListeners.forEach(fn => fn(rows));
  setLatestNextUpRows(rows);
}

/** Called with every role's rows whenever Next Up recomputes. */
export function onNextUpRows(fn: (rows: readonly NextUpRow[]) => void): vscode.Disposable {
  rowListeners.add(fn);
  return { dispose: () => { rowListeners.delete(fn); } };
}

export interface BoardNextUpItem {
  rank: number;
  gap: string;
  role: string;
  id: string;
  title: string;
  /** Start opens chat with the step's skill (or a board run, below). */
  startable: boolean;
  /** Start runs the story on the board. */
  boardRun: boolean;
}

/** The first rows of the queue, as the board shows them. */
export function boardNextUp(rows: readonly NextUpRow[] = latestRows): { items: BoardNextUpItem[]; total: number } {
  const items = rows.slice(0, BOARD_ROWS).map(r => ({
    rank: r.rank, gap: r.gap, role: r.role, id: r.id, title: r.title,
    startable: startPhrase(r) !== null, boardRun: isBoardRun(r),
  }));
  return { items, total: rows.length };
}

/** Start the row with this id and step, if it is still waiting. */
export async function startFromBoard(id: unknown, gap: unknown): Promise<void> {
  const row = latestRows.find(r => r.id === id && r.gap === gap);
  if (!row) {
    void vscode.window.showInformationMessage('That item is no longer waiting.');
    return;
  }
  await vscode.commands.executeCommand('agileagentcanvas.nextUp.start', { kind: 'row', row });
}

/** Implement rows start a board run instead of a chat. */
export function isBoardRun(row: Readonly<NextUpRow>): boolean {
  return row.gap === 'implement' && row.kind === 'story';
}

/** Start a story's board run (worktree, agent, verdict, review), like Run again on its card. */
async function startOnBoard(store: ArtifactStore, storyId: string): Promise<void> {
  const found = store.findArtifactById(storyId);
  if (!found) {
    void vscode.window.showWarningMessage(`${storyId} is not in the project any more.`);
    return;
  }
  // Loaded on use, like the chat launch: the board's run machinery is large.
  const { kanbanOrchestrator } = await import('../workflow/kanban-orchestrator.js');
  if (!kanbanOrchestrator) {
    void vscode.window.showWarningMessage('The board is still starting; try again in a moment.');
    return;
  }
  await vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', storyId);
  // A run that can't start (already running, assigned to a person, locked) resolves
  // as blocked with its reasons rather than throwing: say why instead of doing nothing.
  // (The promise settles when the run ends; a finished run reports on its card.)
  kanbanOrchestrator.runAutonomous(found.artifact, {}).then((result) => {
    if (result?.status === 'blocked' && result.blockedBy?.length) {
      void vscode.window.showWarningMessage(`Board run for ${storyId}: ${result.blockedBy.join('; ')}`);
    }
  }, (err: unknown) => {
    void vscode.window.showErrorMessage(`Could not start ${storyId} on the board: ${errMsg(err)}`);
  });
}

/** The row behind a tree item a menu command was run on. */
function rowOf(node: unknown): NextUpRow | null {
  const n = node as Partial<Node> | undefined;
  return n?.kind === 'row' && n.row ? n.row : null;
}

export function registerNextUpView(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  const provider = new NextUpProvider(store);
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: provider });
  let timer: ReturnType<typeof setTimeout> | undefined;

  const reload = () => {
    const count = provider.reload();
    publishRows(provider.allRows);
    view.message = count ? undefined : provider.role
      ? `Nothing waiting on the ${provider.role}.`
      : 'Nothing waiting: every step of the process is clear.';
    view.description = provider.role;
    view.badge = count ? { value: count, tooltip: `${count} item${count === 1 ? '' : 's'} waiting` } : undefined;
  };
  const scheduleReload = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(reload, REFRESH_DEBOUNCE_MS);
  };

  context.subscriptions.push(
    view,
    provider,
    { dispose: () => { if (timer) clearTimeout(timer); } },
    store.onDidChangeArtifacts(scheduleReload),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('agileagentcanvas.validation') || e.affectsConfiguration('agileagentcanvas.outputFolder')) scheduleReload();
    }),
    vscode.commands.registerCommand('agileagentcanvas.nextUp.refresh', reload),
    vscode.commands.registerCommand('agileagentcanvas.nextUp.filterRole', async () => {
      const picked = await vscode.window.showQuickPick([ALL_ROLES, ...PROCESS_ROLES], {
        title: 'Next Up: show one role’s work',
        placeHolder: provider.role ?? ALL_ROLES,
      });
      if (!picked) return;
      provider.role = picked === ALL_ROLES ? undefined : picked as ProcessRole;
      reload();
    }),
    vscode.commands.registerCommand('agileagentcanvas.nextUp.open', async (id: unknown) => {
      if (typeof id !== 'string' || !id) return;
      const opened = await openArtifact(outputUri, id).catch((err: unknown) => {
        logger.warn(`[validation] Could not open ${id}: ${errMsg(err)}`);
        return false;
      });
      if (!opened) void vscode.window.showInformationMessage(`Could not find where ${id} is defined in the artifacts folder.`);
    }),
    vscode.commands.registerCommand('agileagentcanvas.nextUp.start', async (node: unknown) => {
      const row = rowOf(node);
      const phrase = row ? startPhrase(row) : null;
      if (!row?.skill || !phrase) {
        if (row) void vscode.window.showWarningMessage(`Can't start "${row.id}" automatically: it is not a plain id.`);
        return;
      }
      // A story ready to implement runs on the board, with the agent picked there.
      if (isBoardRun(row)) {
        await startOnBoard(store, row.id);
        return;
      }
      const skillPath = resolveBundledSkillPath(context.extensionPath, row.skill);
      if (!skillPath) {
        void vscode.window.showWarningMessage(`The ${row.skill} skill is not installed with this version of the extension.`);
        return;
      }
      // Loaded on use: the chat-launch module is large and not needed to show the view.
      const { launchBmmWorkflow } = await import('../commands/artifact-commands.js');
      await launchBmmWorkflow(phrase, store, skillPath);
    }),
    vscode.commands.registerCommand('agileagentcanvas.nextUp.openOnBoard', async (node: unknown) => {
      const row = rowOf(node);
      if (row?.kind === 'story') await vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', row.id);
    }),
  );
  reload();
}
