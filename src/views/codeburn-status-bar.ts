import * as vscode from 'vscode';
import { detectCodeburn, runCodeburn, CB, clearCodeburnCache } from '../integrations/codeburn';
import { createLogger } from '../utils/logger';

const logger = createLogger('codeburn-status-bar');

let _item: vscode.StatusBarItem | undefined;
let _refreshTimer: ReturnType<typeof setTimeout> | undefined;
let _lastCost = '';
let _workspaceListener: vscode.Disposable | undefined;
let _isVisible = false;
let _inFlight = false;
let _last: CodeburnTotals | undefined;
let _lastProblem: string | undefined;

/** `codeburn status` reads every agent's logs; a long history takes a minute or more. */
const STATUS_TIMEOUT_MS = 90_000;

/** Today's and this month's spend, as `codeburn status --format json` reports them. */
export interface CodeburnTotals {
    readonly today: number;
    readonly month?: number;
    readonly calls?: number;
}

export interface CodeburnStatusView {
    readonly text: string;
    readonly tooltip: string;
    /** The totals to remember (undefined: keep the previous ones). */
    readonly last?: CodeburnTotals;
    /** What went wrong, for the log (logged once per distinct problem). */
    readonly problem?: string;
}

const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * What the status bar shows for one refresh. A failed refresh keeps the last
 * totals with a warning, never a bare "error": one unreadable source (an
 * agent's broken log database, a slow run) must not hide the rest. Pure.
 */
export function statusView(json: unknown, failure: string | undefined, last: CodeburnTotals | undefined): CodeburnStatusView {
    const menu = 'Click for menu (Dashboard · Report · Optimize · Compare)';
    if (!failure && json && typeof json === 'object') {
        const j = json as { cost?: number | { total?: number }; today?: { cost?: number; calls?: number }; month?: { cost?: number } };
        const today = (typeof j.cost === 'object' ? j.cost?.total : j.cost) ?? j.today?.cost ?? 0;
        const totals: CodeburnTotals = { today, month: j.month?.cost, calls: j.today?.calls };
        const lines = ['Codeburn — AI spend', `Today: ${money(today)}${totals.calls !== undefined ? ` (${totals.calls.toLocaleString('en-US')} calls)` : ''}`];
        if (totals.month !== undefined) lines.push(`This month: ${money(totals.month)}`);
        return { text: `$(flame) ${money(today)}`, tooltip: `${lines.join('\n')}\n\n${menu}`, last: totals };
    }
    const why = (failure ?? 'no answer').split(/\r?\n/).find((l) => l.trim())?.replace(/^codeburn:\s*/i, '').slice(0, 200) ?? 'no answer';
    const tooltip = `Codeburn could not refresh: ${why}\n${last ? `Showing the last total (${money(last.today)} today).` : ''}\n\n${menu}`;
    return { text: last ? `$(flame) ${money(last.today)} $(warning)` : '$(flame) Codeburn $(warning)', tooltip, problem: why };
}

/**
 * Create and register the Codeburn status bar item (Menu Bar equivalent).
 * Shows today's AI coding cost. Click opens the Codeburn quick-pick menu.
 * Refreshes on demand rather than polling, with an initial refresh and
 * periodic re-checks only when the item is visible.
 */
export function createCodeburnStatusBar(context: vscode.ExtensionContext): vscode.StatusBarItem {
    _item = vscode.window.createStatusBarItem(
        'agileagentcanvas.codeburnStatus',
        vscode.StatusBarAlignment.Right,
        85  // priority: just left of graphify status
    );
    _item.name = 'Codeburn AI Cost';
    context.subscriptions.push(_item);

    _refresh();
    // Schedule next refresh in 60s — the chain continues only while visible/enabled
    _scheduleRefresh(60_000);

    // Re-detect when workspace folders change
    _workspaceListener = vscode.workspace.onDidChangeWorkspaceFolders(() => {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
        if (root) { clearCodeburnCache(root); } // force full re-detection
        _scheduleRefresh(300);
    });
    context.subscriptions.push(_workspaceListener);

    return _item;
}

/**
 * Force a status bar refresh — call after codeburn commands that may change data.
 */
export function refreshCodeburnStatusBar(): void {
    _scheduleRefresh(0);
}

// ─── Internals ───────────────────────────────────────────────────────────────

function _scheduleRefresh(delayMs = 300): void {
    if (_refreshTimer) { clearTimeout(_refreshTimer); }
    _refreshTimer = setTimeout(() => _refresh().catch(err => {
        logger.warn('Codeburn status refresh failed:', err);
    }), delayMs);
}

async function _refresh(): Promise<void> {
    if (!_item) { return; }

    const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
    if (!root) {
        _item.hide();
        _isVisible = false;
        _scheduleRefresh(60_000);
        return;
    }

    const enabled = vscode.workspace
        .getConfiguration('agileagentcanvas')
        .get<boolean>('codeburn.enabled', true);

    if (!enabled) {
        _item.hide();
        _isVisible = false;
        _scheduleRefresh(60_000);
        return;
    }

    const status = detectCodeburn(root);

    if (!status.available) {
        _item.text = '$(flame) Codeburn: install';
        _item.tooltip = 'Codeburn not found. Click to install instructions.\n\nnpm install -g codeburn';
        _item.command = 'agileagentcanvas.codeburn.menu';
        _item.show();
        _isVisible = true;
        _scheduleRefresh(60_000);
        return;
    }

    // Fetch current status silently. On a long history codeburn takes a minute
    // or more, so it gets time, and a run never overlaps the previous one.
    if (_inFlight) { _scheduleRefresh(60_000); return; }
    _inFlight = true;
    try {
        const result = await runCodeburn(CB.status(), { cwd: root, timeoutMs: STATUS_TIMEOUT_MS, showChannel: false });
        const view = statusView(result.success ? result.json : undefined, result.success ? undefined : (result.stderr || 'no answer'), _last);
        if (view.last) _last = view.last;
        _item.text = view.text;
        _item.tooltip = view.tooltip;
        if (view.problem && view.problem !== _lastProblem) logger.warn('Codeburn status:', view.problem);
        _lastProblem = view.problem;
    } catch (err) {
        const view = statusView(undefined, err instanceof Error ? err.message : String(err), _last);
        _item.text = view.text;
        _item.tooltip = view.tooltip;
    } finally {
        _inFlight = false;
    }
    _lastCost = _last ? `$${_last.today}` : '';

    _item.command = 'agileagentcanvas.codeburn.menu';
    _item.show();
    _isVisible = true;
    logger.debug(`Codeburn status bar updated: ${_lastCost}`);

    // Only schedule next refresh if the item is still visible
    if (_isVisible) {
        _scheduleRefresh(60_000);
    }
}
