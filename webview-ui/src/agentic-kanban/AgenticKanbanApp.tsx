import { useState, useEffect, useMemo, useRef } from 'react';
import { KanbanColumn } from '../components/kanban/KanbanColumn';
import type { AgentFailureInfo, KanbanItem, KanbanColumnKey } from '../components/kanban/KanbanTypes';
import { KANBAN_COLUMNS, normalizeToKanbanColumn } from '../components/kanban/KanbanTypes';
import { vscode } from '../vscodeApi';
import '../components/kanban/Kanban.css';

import { TerminalGrid, type TerminalGridSession } from './TerminalGrid';
import { Popover } from './Popover';
import { cardAction } from '../components/kanban/KanbanCard';
import { AgenticDetailPanel } from './AgenticDetailPanel';
import { ContextMenu } from './ContextMenu';
import { useEvent } from './useEvent';
import { AutonomyBar, buildSystemInboxItems, type SchedulerStateMessage, type BudgetStatus, type ProposedGoal, type SystemicIssue } from './AutonomyBar';
import { TracePanel } from './TracePanel';
import { DiffPanel, type GitDiffMessage } from './DiffPanel';
import { VisualPlanSections } from '../visual-plan/VisualPlanSections';
import type { VisualPlan } from '../visual-plan/types';
import type { ApprovalRequest } from './ApprovalBanner';
import { InboxView, inboxCount } from './Inbox';
import { readNextUp, type NextUpData } from './NextUpList';
import { readDod, type DodItem } from './DodChecklist';
import { BoardNav, type BoardView } from './BoardNav';
import { CardList } from './CardList';
import { buildInboxEntries, type InboxItem } from './inbox-model';
import { AgentEditor } from './AgentEditor';
import { assigneeFor, parseTeamMessage, EMPTY_TEAM_VIEW, type AgentTeamView } from './agent-team-view';
import { GoalDecomposerModal } from './GoalDecomposerModal';
import { BoardOptions } from './BoardOptions';
import { Icon } from '../components/Icon';
import type { TraceBreakdownMessage } from '../types';
import './Autonomy.css';
import type { DependencyBadge } from './kanban-helpers';
import {
  ArtifactLike,
  AgentInfo,
  KanbanToast,
  artifactToKanbanItem,
  hasUsefulTrace,
  isAgenticType,
} from './kanban-helpers';

interface AgenticKanbanAppProps {
  /** Pre-populated artifacts (canvas mode). When provided, no extension request. */
  initialArtifacts?: ArtifactLike[];
}

// ── Constants ────────────────────────────────────────────────────────────────

/** Stable column order used for keyboard navigation (←/→). */
const KANBAN_ORDER: KanbanColumnKey[] = [
  'backlog', 'ready-for-dev', 'in-progress', 'review', 'done',
];

/** Priority sort order: P0 (highest) → P3 → MoSCoW → no priority (lowest). */
const PRIORITY_ORDER: Record<string, number> = {
  'P0': 0, 'P1': 1, 'P2': 2, 'P3': 3,
  'must-have': 4, 'should-have': 5, 'could-have': 6, "won't-have": 7,
};

/** WIP limits applied when no `agileagentcanvas.kanban.wipLimits` setting is sent. */
const DEFAULT_WIP_LIMITS: Record<string, number> = { 'in-progress': 5, 'review': 4 };

/** Max time to wait for the last batch transition result before discarding the batch. */
const BATCH_STUCK_TIMEOUT_MS = 10_000;

/** Toast auto-dismiss duration. */
const TOAST_DISMISS_MS = 5_000;

/** Skeleton cards for the loading state. */
const SKELETON_CARDS = [
  { lines: ['long', 'medium'] },
  { lines: ['long', 'short'] },
  { lines: ['medium', 'long'] },
] as const;

const EMPTY_TEXT: Record<KanbanColumnKey, string> = {
  'backlog': 'Drop a story or epic here to begin',
  'ready-for-dev': 'Drop a story here to start development',
  'in-progress': 'Drop a story here to run a workflow',
  'review': 'Drop a completed story here for review',
  'done': 'Stories land here when complete',
  'optional': 'Drop here',
};

// ── Component ────────────────────────────────────────────────────────────────

export function AgenticKanbanApp({ initialArtifacts }: AgenticKanbanAppProps) {
  const [items, setItems] = useState<KanbanItem[]>(
    () => initialArtifacts?.filter(isAgenticType).map(a => artifactToKanbanItem(a)) ?? [],
  );
  // Unified selection: a single Set is the source of truth for which cards are
  // selected. The detail panel opens when exactly one card is selected.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Shift-range anchor (formerly `lastClickedId`). Tracks the most recently
  // clicked card so shift+click can compute a range from anchor → current.
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [pendingTransitions, setPendingTransitions] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<KanbanToast | null>(null);
  const [loading, setLoading] = useState<boolean>(!initialArtifacts);
  const [view, setView] = useState<BoardView>('board');
  /** Epic the board is narrowed to from the sidebar, if any. */
  const [epicFilter, setEpicFilter] = useState<string | null>(null);
  const [terminalInteractive, setTerminalInteractive] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const agentInfoCache = useRef<Map<string, { info: AgentInfo; status: string }>>(new Map());
  const [resumingArtifactId, setResumingArtifactId] = useState<string | null>(null);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(false);
  const [expandedEpics, setExpandedEpics] = useState<Set<string>>(new Set());
  const [sortBy, setSortBy] = useState<'title' | 'status' | 'type' | 'priority'>('title');
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: KanbanItem; focusIndex: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [wipLimits, setWipLimits] = useState<Record<string, number>>(DEFAULT_WIP_LIMITS);
  // ── Autonomy UI state (issue #22) ──────────────────────────────────────
  const [schedulerState, setSchedulerState] = useState<SchedulerStateMessage | null>(null);
  const [budgetStatus, setBudgetStatus] = useState<BudgetStatus | null>(null);
  const [pendingGoal, setPendingGoal] = useState<ProposedGoal | null>(null);
  const [goalReviewOpen, setGoalReviewOpen] = useState<boolean>(false);
  // Cross-artifact systemic issues from the harness engine (issue #4).
  const [systemicIssue, setSystemicIssue] = useState<SystemicIssue | null>(null);
  // Trace breakdown for the most recent Kanban autonomous-loop run window
  // (audit follow-up to gap #20/#42). Pulled on mount and refreshable.
  const [traceBreakdown, setTraceBreakdown] = useState<TraceBreakdownMessage | null>(null);
  // Dependency badges pushed by the extension's autonomy lifecycle.
  // Keyed by story id; merged into displayItems so the KanbanCard badge
  // (🔗/⛔ Blocked by N) stays in sync with the live dependency graph.
  const [depBadges, setDepBadges] = useState<Map<string, DependencyBadge>>(() => new Map());
  // Named agents and card assignments (agent-team.json), pushed by the extension.
  const [team, setTeam] = useState<AgentTeamView>(EMPTY_TEAM_VIEW);
  // Latest output line per running card ("what is the agent doing now").
  const [agentEditorOpen, setAgentEditorOpen] = useState(false);
  const [progressById, setProgressById] = useState<Map<string, string>>(() => new Map());
  // Latest harness policy results per card, pushed by the extension after
  // every evaluation. Drives the card's "Policy failed" badge and the detail
  // panel's policy list.
  const [harnessById, setHarnessById] = useState<Map<string, NonNullable<KanbanItem['harnessResults']>>>(() => new Map());

  // ── In-canvas diff review (P0 #3) ──────────────────────────────────────
  // Holds the latest agent commit diff pushed by the extension. The panel
  // opens automatically when a gitDiff message arrives; the user can dismiss
  // it with the close button. Null = no diff to review.
  const [commitDiff, setCommitDiff] = useState<GitDiffMessage | null>(null);

  // ── Visual Plan inline panel (P1) ───────────────────────────────────────
  // When a plan is generated or fetched, render it inline below the board
  // (same pattern as DiffPanel). Null = no plan to display.
  const [pendingPlan, setPendingPlan] = useState<VisualPlan | null>(null);

  // ── Agent take-over (P1 #4) ────────────────────────────────────────────
  // When the user clicks "Take Over" on a running agent, we switch to
  // terminals view and flash the specific tile. focusedSessionId drives
  // TerminalGrid's scroll-to + flash animation; cleared on completion.
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);

  // ── Approval checkpoint (P1 #5) ────────────────────────────────────────
  // When the orchestrator hits a blocking harness failure and the user has
  // opted into approval checkpoints, it pauses and broadcasts an approval
  // request, shown at the top of the Inbox. Null = no pending request.
  const [approvalRequest, setApprovalRequest] = useState<ApprovalRequest | null>(null);
  // Everything else waiting on the user, from the extension's needs-you tracker.
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [nextUp, setNextUp] = useState<NextUpData>({ items: [], total: 0 });
  const [dodItems, setDodItems] = useState<DodItem[]>([]);

  // ── Imperative refs (NOT state mirrors) ──────────────────────────────────
  // These track backend IPC bookkeeping, not React state. They survive
  // re-renders without participating in the render cycle.
  const preDropStatus = useRef<Map<string, string>>(new Map());
  // Latest agent state per card, so a state replayed before the cards load
  // (a reopened board) is applied when they arrive instead of dropped.
  const knownAgentStates = useRef<Map<string, Pick<KanbanItem, 'agentState' | 'lockInfo'>>>(new Map());
  const lastDroppedTarget = useRef<Map<string, string>>(new Map());
  const preDropType = useRef<Map<string, string>>(new Map());
  const pendingBatch = useRef<{
    ids: Set<string>;
    count: number;
    targetColumn: KanbanColumnKey;
    targetStatus: string;
    undoData: Array<{ id: string; fromStatus: string; toStatus: string; artifactType: string }>;
    /** Cards of the batch the extension refused to move. */
    failed?: number;
  } | null>(null);

  // ── Selection-derived values ──────────────────────────────────────────────
  // The detail panel is open when exactly one card is selected. This unifies
  // the three previously-separate pieces of state (selectedId, selectedIds,
  // lastClickedId) into a single source of truth.
  const detailOpenId = useMemo(
    () => (selectedIds.size === 1 ? Array.from(selectedIds)[0] : null),
    [selectedIds],
  );

  // ── Message handler (useEvent: stable identity, latest closure) ──────────
  // Previously: pendingRef mirrored pendingTransitions. Now the handler
  // closes over pendingTransitions directly, but its identity is stable so
  // the useEffect listener doesn't churn.
  const onMessage = useEvent((message: any) => {
    switch (message.type) {
      case 'updateArtifacts': {
        setLoading(false);
        // A deleted card leaves the selection, so a later multi-select never moves a card that is gone.
        const present = new Set((message.artifacts as Array<{ id?: string }> ?? []).map(a => a?.id).filter(Boolean) as string[]);
        setSelectedIds(prev => ([...prev].every(id => present.has(id)) ? prev : new Set([...prev].filter(id => present.has(id)))));
        setAnchorId(prev => (prev && !present.has(prev) ? null : prev));
      }
        // Preserve optimistically-set status, agentState, lockInfo, and
        // harnessResults from the previous render so a refresh doesn't
        // snap a card back to its origin column while its drop is in flight.
        setItems(prev => {
          const prevMeta = new Map(prev.map(i => [i.id, {
            agentState: i.agentState,
            lockInfo: i.lockInfo,
            harnessResults: i.harnessResults,
            status: i.status,
          }]));
          // pendingTransitions is captured from the message-handler closure
          // (not read from a ref). Intentional: the value at event time is
          // what we want to preserve status against, not the latest value at
          // render time (which a ref would give us). In practice the values
          // are identical because the updater runs in the next microtask and
          // no user drop can interleave, but capturing deliberately avoids
          // a class of bugs where stale state is read inside the updater.
          return (message.artifacts as ArtifactLike[])
            .filter(isAgenticType)
            .map(a => {
              const item = artifactToKanbanItem(a);
              const meta = prevMeta.get(item.id);
              if (!meta) {
                const known = knownAgentStates.current.get(item.id);
                return known?.agentState ? { ...item, agentState: known.agentState, lockInfo: known.lockInfo } : item;
              }
              // If the card is in flight (pending transition), keep the
              // optimistic status; otherwise use the backend's status.
              const status = pendingTransitions.has(item.id) ? meta.status : item.status;
              return {
                ...item,
                status,
                agentState: meta.agentState,
                lockInfo: meta.lockInfo,
                harnessResults: meta.harnessResults,
              };
            });
        });
        break;
      case 'autoAdvanceState':
        setAutoAdvance(!!message.enabled);
        break;
      case 'schedulerState': {
        setSchedulerState(message as SchedulerStateMessage);
        break;
      }
      case 'budgetStatus': {
        setBudgetStatus(message as BudgetStatus);
        break;
      }
      case 'goalSubmitted': {
        if (message.goalId) {
          setToast({ message: 'Goal submitted (decomposing…)', type: 'info' });
        }
        break;
      }
      case 'kanban:systemNotice': {
        if (typeof message.message === 'string') setToast({ message: message.message, type: 'info' });
        break;
      }
      case 'goalSubmitError': {
        setToast({ message: `Goal submit failed: ${message.error ?? 'unknown'}`, type: 'error' });
        break;
      }
      case 'goalReadyForReview': {
        // Agent proposals wait in the Inbox; only a goal you typed opens the review.
        if ((message.goal as ProposedGoal)?.source) break;
        setPendingGoal(message.goal as ProposedGoal);
        setGoalReviewOpen(true);
        setToast({ message: 'Goal decomposed — review the proposed stories', type: 'info' });
        break;
      }
      case 'kanban:openProposalReview': {
        setPendingGoal(message.goal as ProposedGoal);
        setGoalReviewOpen(true);
        break;
      }
      case 'circuitStatus': {
        if (message.status?.state === 'open') {
          setToast({ message: `Circuit breaker open for ${message.workflowId}`, type: 'error' });
        }
        break;
      }
      case 'goalReviewed': {
        // Decomposer finished approving stories (either auto-approved or all
        // rejected). Close the modal and refresh so new stories appear.
        setGoalReviewOpen(false);
        setPendingGoal(null);
        if (message.goal?.status === 'approved') {
          setToast({ message: `Goal approved — ${message.goal.approvedStories?.length ?? 0} story(ies) dispatched`, type: 'success' });
        } else {
          setToast({ message: 'Goal review complete (no stories approved)', type: 'info' });
        }
        break;
      }
      case 'goalDispatched': {
        // Stories were persisted + scheduler notified. Refresh board to show
        // the new artifacts in the ready-for-dev column.
        vscode.postMessage({ type: 'agenticKanban:refresh' });
        break;
      }
      case 'goalStoryPersisted': {
        // A single story was persisted (e.g. from goal decomposer).
        // Refresh the board so the new card appears.
        vscode.postMessage({ type: 'agenticKanban:refresh' });
        break;
      }
      // #24: Autonomous git events — show as informational toasts.
      case 'gitBranch': {
        if (message.branchName) {
          setToast({ message: `Branch created: ${message.branchName}`, type: 'info' });
        }
        break;
      }
      case 'gitCommit': {
        if (message.sha) {
          setToast({ message: `Committed: ${String(message.sha).slice(0, 7)}`, type: 'info' });
        }
        break;
      }
      case 'gitPR': {
        if (message.url) {
          setToast({ message: `PR created: ${message.url}`, type: 'success' });
        }
        break;
      }
      // P0 #3: structured diff data for in-canvas review — opens DiffPanel
      // below the board so the user can review what the agent changed.
      case 'gitDiff': {
        setCommitDiff(message as GitDiffMessage);
        if (message.storyId) {
          setToast({
            message: `Diff ready: ${String(message.sha ?? '').slice(0, 7)} — ${message.files?.length ?? 0} file(s)`,
            type: 'info',
          });
        }
        break;
      }
      case 'visualPlan:ready': {
        setPendingPlan(message.plan);
        setToast({ message: 'Plan ready for review', type: 'success' });
        break;
      }
      case 'visualPlan:generating': {
        setToast({ message: `Generating plan: ${message.goal}`, type: 'info' });
        break;
      }
      case 'visualPlan:error': {
        setToast({ message: `Plan generation failed: ${message.error}`, type: 'error' });
        break;
      }
      case 'visualPlan:deleted': {
        setPendingPlan((p) => (p?.id === message.planId ? null : p));
        break;
      }
      case 'terminalReconnected': {
        // Issue #35: the autonomy lifecycle restored the stream for an
        // orphaned terminal after VS Code restart / network blip. Show a
        // toast so the user knows the agent is back online.
        const name = message.terminalName ?? message.sessionId ?? 'terminal';
        if (message.artifactId) {
          setView('terminals');
        }
        setToast({ message: `Terminal reconnected: ${name}`, type: 'success' });
        break;
      }
      case 'systemicIssue': {
        // Cross-artifact harness pattern detected — display as a dismissable
        // banner in the AutonomyBar (issue #4).
        setSystemicIssue(message as SystemicIssue);
        break;
      }
      case 'traceBreakdownResponse': {
        // Audit follow-up to gap #20/#42 — per-workflow tool-call aggregation
        // for the most recent Kanban autonomous-loop run window. Drives the
        // Trace panel below AutonomyBar.
        setTraceBreakdown(message as TraceBreakdownMessage);
        break;
      }
      case 'kanban:wipLimits':
        // An empty object `{}` from settings means "no limits" — replace
        // defaults entirely. A falsy/missing payload preserves existing state.
        if (message.limits && typeof message.limits === 'object') {
          setWipLimits(message.limits as Record<string, number>);
        }
        break;
      case 'updateDependencyBadges': {
        // Replace the badge map with the latest snapshot from the extension.
        // An empty badges array means "no stories are currently blocked", so
        // we clear the map (rather than leave stale entries on cards that
        // were unblocked by a status change).
        const incoming: DependencyBadge[] = Array.isArray(message.badges) ? message.badges : [];
        setDepBadges(new Map(incoming.map(b => [b.id, b])));
        break;
      }
      case 'harnessResults': {
        // The extension sends the card's full, merged policy list each time;
        // keyed separately so results arriving before the card still apply.
        if (typeof message.artifactId === 'string' && Array.isArray(message.harnessResults)) {
          const results = message.harnessResults as NonNullable<KanbanItem['harnessResults']>;
          setHarnessById(prev => new Map(prev).set(message.artifactId, results));
        }
        break;
      }
      case 'terminal:capabilities': {
        setTerminalInteractive(!!message.supportsInput);
        break;
      }
      case 'kanban:progress': {
        if (typeof message.artifactId === 'string' && typeof message.line === 'string') {
          setProgressById(prev => new Map(prev).set(message.artifactId, message.line));
        }
        break;
      }
      case 'kanban:agentTeam': {
        const parsed = parseTeamMessage(message);
        if (parsed) setTeam(parsed);
        break;
      }
      case 'kanban:inbox': {
        if (Array.isArray(message.items)) setInboxItems(message.items);
        break;
      }
      case 'kanban:nextUp': {
        setNextUp(readNextUp(message));
        break;
      }
      case 'kanban:definitionOfDone': {
        setDodItems(readDod(message));
        break;
      }
      case 'kanban:focusCard': {
        // From the "needs you" status bar: open this card's detail panel.
        if (typeof message.artifactId === 'string') {
          setView('board');
          setSelectedIds(new Set([message.artifactId]));
          setAnchorId(message.artifactId);
        }
        break;
      }
      case 'agentStateUpdated': {
        const incomingStatus = message.agentState?.status;
        // P1 #5: detect approval checkpoint — agentState has role "approval-needed"
        if (message.agentState?.agentRole === 'approval-needed') {
          setApprovalRequest({
            artifactId: message.artifactId,
            workflowId: message.agentState?.approvalDetails?.workflowId,
            policyFailures: message.agentState?.approvalDetails?.policyFailures ?? [],
          });
          setToast({ message: `Approval needed for ${message.artifactId}`, type: 'info' });
          return;
        }
        if (incomingStatus === 'completed' || incomingStatus === 'failed' || incomingStatus === 'interrupted') {
          agentInfoCache.current.delete(message.artifactId);
          setProgressById(prev => {
            if (!prev.has(message.artifactId)) return prev;
            const next = new Map(prev);
            next.delete(message.artifactId);
            return next;
          });
        }
        knownAgentStates.current.set(message.artifactId, { agentState: message.agentState, lockInfo: message.lockInfo });
        setResumingArtifactId(prev => prev === message.artifactId ? null : prev);
        setPendingTransitions(prev => {
          if (!prev.has(message.artifactId)) return prev;
          const next = new Set(prev);
          next.delete(message.artifactId);
          return next;
        });
        setItems(prev => prev.map(item =>
          item.id === message.artifactId
            ? { ...item, agentState: message.agentState, lockInfo: message.lockInfo }
            : item
        ));
        break;
      }
      case 'transitionResult': {
        setPendingTransitions(prev => {
          const next = new Set(prev);
          next.delete(message.artifactId);
          return next;
        });
        // A multi-card move: one summary once every card answered, counting the refused ones
        // (a refusal's own error toast is not replaced by a "moved" one).
        const batch = pendingBatch.current;
        if (batch && batch.ids.has(message.artifactId)) {
          batch.ids.delete(message.artifactId);
          if (!message.ok) batch.failed = (batch.failed ?? 0) + 1;
          if (batch.ids.size === 0) {
            pendingBatch.current = null;
            const statusLabel = batch.targetStatus.replace(/-/g, ' ');
            const failed = batch.failed ?? 0;
            const moved = batch.count - failed;
            queueMicrotask(() => setToast(failed
              ? { message: `Moved ${moved} of ${batch.count} cards to ${statusLabel}; ${failed} could not move (see ${failed === 1 ? 'that card' : 'those cards'}).`, type: 'error' }
              : { message: `Moved ${batch.count} cards to ${statusLabel}`, type: 'success' }));
          }
        }
        if (!message.ok) {
          const original = preDropStatus.current.get(message.artifactId);
          const triedTarget = lastDroppedTarget.current.get(message.artifactId);
          // Refused by the Done gate: show its reasons and fixes on the card.
          const gate = message.failure as AgentFailureInfo | undefined;
          if (original !== undefined || gate) {
            setItems(prev => prev.map(i => {
              if (i.id !== message.artifactId) return i;
              const withGate = gate ? { ...i, agentState: { status: 'interrupted' as const, failure: gate } } : i;
              if (original === undefined || (triedTarget !== undefined && i.status !== triedTarget)) return withGate;
              return { ...withGate, status: original };
            }));
          }
          setToast({
            message: `Transition failed: ${(message.blockedBy as string[])?.join(', ') ?? 'unknown reason'}`,
            type: 'error',
          });
          preDropStatus.current.delete(message.artifactId);
          lastDroppedTarget.current.delete(message.artifactId);
          preDropType.current.delete(message.artifactId);
          break;
        }
        // The move went through: an earlier Done-gate refusal no longer applies.
        setItems(prev => prev.map(i => (
          i.id === message.artifactId && i.agentState?.failure?.kind === 'done-blocked' ? { ...i, agentState: undefined } : i
        )));
        if (typeof message.notice === 'string') {
          setToast({ message: message.notice, type: 'info' });
        } else if (message.status === 'moved_without_workflow') {
          setToast({ message: 'Card moved. No workflow run.', type: 'info' });
        } else {
          const from = preDropStatus.current.get(message.artifactId);
          const to = lastDroppedTarget.current.get(message.artifactId);
          const dropType = preDropType.current.get(message.artifactId);
          if (from && to) {
            setToast({
              message: `Moved to ${to.replace(/-/g, ' ')}`,
              type: 'success',
              undoTransition: {
                artifactId: message.artifactId,
                fromStatus: to,
                toStatus: from,
                artifactType: dropType ?? 'unknown',
              },
            });
          }
        }
        preDropStatus.current.delete(message.artifactId);
        lastDroppedTarget.current.delete(message.artifactId);
        preDropType.current.delete(message.artifactId);
        break;
      }
    }
  });

  // ── Listen for messages from extension ────────────────────────────────────
  useEffect(() => {
    const handler = (event: MessageEvent) => onMessage(event.data);
    window.addEventListener('message', handler);

    const timeout = setTimeout(() => setLoading(false), 5_000);

    if (!initialArtifacts) {
      vscode.postMessage({ type: 'agenticKanbanReady' });
    }
    // Card states (stopped runs, Done refusals) are replayed once the board is listening.
    vscode.postMessage({ type: 'kanban:boardMounted' });
    vscode.postMessage({ type: 'kanban:getAutoAdvance' });
    vscode.postMessage({ type: 'kanban:getInbox' });
    vscode.postMessage({ type: 'kanban:getAgentTeam' });
    // Issue #22: pull autonomy state on mount so the bar isn't empty
    vscode.postMessage({ type: 'getSchedulerState' });
    vscode.postMessage({ type: 'getBudgetStatus' });
    // Audit follow-up to gap #20/#42: pull the per-workflow trace breakdown
    // for the most recent Kanban run so the Trace panel isn't empty on load.
    vscode.postMessage({ type: 'getTraceBreakdown' });

    return () => {
      window.removeEventListener('message', handler);
      clearTimeout(timeout);
    };
  }, [initialArtifacts, onMessage]);

  // ── Auto-refresh Trace breakdown on scheduler state boundaries ───────────
  // When the scheduler transitions into 'running' or 'idle' (start-of-loop and
  // end-of-loop boundaries respectively), re-pull the trace breakdown so the
  // panel reflects the new run window without manual refresh.
  // Pause/resume don't trigger because the trace window is unchanged (the
  // loop keeps accumulating entries while paused). The very first state update
  // (null → first state) is skipped because the mount-pull already requested
  // `getTraceBreakdown` for the initial render — posting it again would be a
  // wasted round-trip to the extension.
  const prevSchedulerStateRef = useRef<'idle' | 'paused' | 'running' | null>(null);
  useEffect(() => {
    const currentState = schedulerState?.state ?? null;
    const prevState = prevSchedulerStateRef.current;
    prevSchedulerStateRef.current = currentState;
    if (prevState === null) return;            // skip initial-mount transition
    if (currentState === prevState) return;    // skip no-op re-renders
    if (currentState === 'running' || currentState === 'idle') {
      vscode.postMessage({ type: 'getTraceBreakdown' });
    }
  }, [schedulerState?.state]);

  // ── `/` focuses the search input (avoids VS Code's Ctrl+F conflict) ──────
  // Ctrl+F is owned by VS Code (Find in Files). Using `/` matches the
  // convention of GitHub, Jira, and most editors.
  const handleSearchShortcut = useEvent((e: KeyboardEvent) => {
    // Don't hijack / when the user is typing in an input/textarea, and
    // also skip during IME composition (CJK keyboards use / as a switch
    // key) — `keyCode === 229` is the legacy IME-input indicator.
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/' && searchInputRef.current) {
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', handleSearchShortcut);
    return () => window.removeEventListener('keydown', handleSearchShortcut);
  }, [handleSearchShortcut]);

  // ── Auto-dismiss toast ────────────────────────────────────────────────────
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_DISMISS_MS);
    return () => clearTimeout(t);
  }, [toast]);

  // ── Derived: enriched items + search dimming ──────────────────────────────
  const { displayItems, dimmedIds } = useMemo<{ displayItems: KanbanItem[]; dimmedIds: Set<string> }>(() => {
    const epicTitles = new Map(items.filter(i => i.isEpic).map(i => [i.id, i.title]));
    const enriched: KanbanItem[] = items.map(item => {
      const base = pendingTransitions.has(item.id)
        ? { ...item, agentState: { ...item.agentState, status: 'queued' as const, agentRole: item.agentState?.agentRole } }
        : item;
      const harnessResults = harnessById.get(item.id);
      const assignee = assigneeFor(team, item.id);
      const withHarness = harnessResults ? { ...base, harnessResults } : base;
      const withAssignee = assignee ? { ...withHarness, assignee: { id: assignee.id, name: assignee.name, ...(assignee.kind === 'person' ? { person: true } : {}), ...(assignee.avatar ? { avatar: assignee.avatar } : {}) } } : withHarness;
      const progressLine = withAssignee.agentState?.status === 'running' ? progressById.get(item.id) : undefined;
      const withProgress = progressLine ? { ...withAssignee, progressLine } : withAssignee;
      // Every epic shows how many of its stories are done; one the lead owns also names the lead.
      const children = item.isEpic ? items.filter(c => c.epicKey === item.id && !c.isEpic) : [];
      const progress = { done: children.filter(c => c.status === 'done').length, total: children.length };
      const withEpic = item.isEpic
        ? { ...withProgress, ...(progress.total > 0 ? { childProgress: progress } : {}) }
        : { ...withProgress, ...(item.epicKey && epicTitles.get(item.epicKey) ? { epicTitle: epicTitles.get(item.epicKey) } : {}) };
      const queued = assignee?.lead && item.isEpic
        ? { ...withEpic, leadProgress: { lead: assignee.name, ...progress } }
        : withEpic;
      // Merge dep badges from the extension's autonomy lifecycle into the
      // card so the KanbanCard "Blocked by N" badge stays in sync with the
      // live dependency graph. Cards without a badge entry show no badge.
      const badge = depBadges.get(item.id);
      if (!badge) return queued;
      return {
        ...queued,
        blockedBy: badge.blockedBy,
        hasCycle: badge.hasCycle,
        blockerTitles: badge.blockerTitles,
      };
    });
    const dimmed = new Set<string>();
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      for (const item of enriched) {
        const matches = item.title.toLowerCase().includes(q) ||
          (item.epicKey ?? '').toLowerCase().includes(q) ||
          item.status.toLowerCase().includes(q);
        if (!matches) dimmed.add(item.id);
      }
    }
    return { displayItems: enriched, dimmedIds: dimmed };
  }, [items, pendingTransitions, searchQuery, depBadges, harnessById, team, progressById]);

  // ── TerminalGrid sessions derived from agent state ───────────────────────
  const terminalSessions = useMemo<TerminalGridSession[]>(() =>
    displayItems
      .filter(item => item.agentState?.status === 'running')
      .map(item => ({
        sessionId: item.id,
        title: item.title,
        agentRole: item.agentState?.agentRole,
        statusKey: item.agentState?.status ?? 'running',
      })),
    [displayItems],
  );

  const epicIdsWithChildren = useMemo(() => {
    const ids = new Set<string>();
    for (const item of displayItems) {
      if (item.epicKey && item.type === 'story') ids.add(item.epicKey);
    }
    return ids;
  }, [displayItems]);

  // ── Grouped items by column (with epic grouping + sort) ───────────────────
  // The sidebar can narrow the board to one epic: the epic and its stories.
  const boardItems = useMemo(
    () => (epicFilter ? displayItems.filter(i => i.id === epicFilter || i.epicKey === epicFilter) : displayItems),
    [displayItems, epicFilter],
  );

  const groupedItems = useMemo(() => {
    const epicToChildren = new Map<string, KanbanItem[]>();
    for (const item of boardItems) {
      if (item.epicKey && item.type === 'story') {
        const children = epicToChildren.get(item.epicKey) || [];
        children.push(item);
        epicToChildren.set(item.epicKey, children);
      }
    }

    const sorted = [...boardItems].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      if (sortBy === 'type') return a.type.localeCompare(b.type);
      if (sortBy === 'priority') {
        const pa = PRIORITY_ORDER[a.priority ?? ''] ?? 99;
        const pb = PRIORITY_ORDER[b.priority ?? ''] ?? 99;
        if (pa !== pb) return pa - pb;
        // Same priority → fall back to title
        return a.title.localeCompare(b.title);
      }
      return 0;
    });

    const groups = new Map<KanbanColumnKey, KanbanItem[]>();
    KANBAN_COLUMNS.forEach(c => groups.set(c.key, []));
    const placedChildren = new Set<string>();

    for (const item of sorted) {
      const col = normalizeToKanbanColumn(item.status);
      const columnItems = groups.get(col)!;

      if (item.epicKey && item.type === 'story' && expandedEpics.has(item.epicKey)) {
        const parentEpic = sorted.find(e => e.id === item.epicKey && e.isEpic);
        if (parentEpic && normalizeToKanbanColumn(parentEpic.status) === col) {
          placedChildren.add(item.id);
          continue;
        }
      }
      columnItems.push(item);
    }

    for (const [colKey, columnItems] of groups) {
      const result: KanbanItem[] = [];
      for (const item of columnItems) {
        result.push(item);
        if (item.isEpic && expandedEpics.has(item.id)) {
          const children = epicToChildren.get(item.id) || [];
          const childrenInThisColumn = children
            .filter(c => placedChildren.has(c.id) && normalizeToKanbanColumn(c.status) === colKey)
            .sort((a, b) => a.title.localeCompare(b.title));
          for (const child of childrenInThisColumn) {
            result.push({ ...child, isChild: true });
          }
        }
      }
      groups.set(colKey, result);
    }

    return groups;
  }, [boardItems, sortBy, expandedEpics]);

  // ── DnD: Drop handler with WIP enforcement, batch move, rollback tracking ─
  // useEvent: stable identity, reads current `items`/`wipLimits`/`groupedItems`
  // at call time. Eliminates the previous itemsRef/wipLimitsRef/groupedItemsRef.
  const handleDrop = useEvent((itemId: string, targetColumn: KanbanColumnKey) => {
    const ids = itemId.includes(',') ? itemId.split(',') : [itemId];
    // For the default workflow, column keys and status strings are 1:1.
    const targetStatus = targetColumn;

    // WIP enforcement (reads live state — no ref needed with useEvent).
    const wipLimit = wipLimits[targetColumn];
    if (wipLimit !== undefined) {
      const currentCount = (groupedItems.get(targetColumn) ?? []).length;
      const newIds = ids.filter(id => {
        const it = items.find(i => i.id === id);
        return it && normalizeToKanbanColumn(it.status) !== targetColumn;
      });
      if (currentCount + newIds.length > wipLimit) {
        setToast({ message: `WIP limit: max ${wipLimit} cards in ${targetColumn.replace(/-/g, ' ')}`, type: 'error' });
        return;
      }
    }

    const targetIdx = KANBAN_ORDER.indexOf(targetColumn);
    const movedIds: string[] = [];

    for (const id of ids) {
      const item = items.find(i => i.id === id);
      if (!item) continue;
      if (item.status === targetStatus) continue;

      movedIds.push(id);
      preDropStatus.current.set(id, item.status);
      lastDroppedTarget.current.set(id, targetStatus);
      preDropType.current.set(id, item.type);

      vscode.postMessage({
        type: 'kanban:statusChanged',
        artifactId: id,
        fromStatus: item.status,
        toStatus: targetStatus,
        artifactType: item.type,
      });
    }

    setItems(prev => prev.map(i => ids.includes(i.id) ? { ...i, status: targetStatus } : i));
    setPendingTransitions(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });

    if (movedIds.length > 1) {
      const undoData = movedIds.map(id => {
        const item = items.find(i => i.id === id);
        const from = item ? item.status : (preDropStatus.current.get(id) ?? '');
        return {
          id,
          fromStatus: targetStatus,
          toStatus: from,
          artifactType: preDropType.current.get(id) ?? 'unknown',
        };
      });
      pendingBatch.current = { ids: new Set(movedIds), count: movedIds.length, targetColumn, targetStatus, undoData };
      setTimeout(() => {
        if (pendingBatch.current && pendingBatch.current.ids.size > 0) {
          pendingBatch.current = null;
        }
      }, BATCH_STUCK_TIMEOUT_MS);
    }

    setSelectedIds(new Set());
    setAnchorId(null);

    if (movedIds.length === 1) {
      const item = items.find(i => i.id === movedIds[0]);
      if (item) {
        const currentIdx = KANBAN_ORDER.indexOf(normalizeToKanbanColumn(item.status));
        if (currentIdx >= 0 && targetIdx >= 0 && targetIdx < currentIdx) {
          setToast({ message: `Moved backward to ${targetColumn.replace(/-/g, ' ')}`, type: 'info' });
        }
      }
    }
  });

  // ── Card click: shift range, ctrl toggle, plain select ──────────────────
  // Unified selection model: a single Set is the source of truth. The detail
  // panel follows automatically (derived from selectedIds.size === 1).
  const handleCardClick = useEvent((item: KanbanItem, e?: React.MouseEvent) => {
    const ctrlOrMeta = e?.ctrlKey || e?.metaKey;
    const shift = e?.shiftKey;

    if (shift && anchorId) {
      const allIds = displayItems.map(i => i.id);
      const lastIdx = allIds.indexOf(anchorId);
      const curIdx = allIds.indexOf(item.id);
      if (lastIdx >= 0 && curIdx >= 0) {
        const [from, to] = lastIdx < curIdx ? [lastIdx, curIdx] : [curIdx, lastIdx];
        const rangeIds = new Set(allIds.slice(from, to + 1));
        setSelectedIds(prev => {
          const next = new Set(prev);
          rangeIds.forEach(id => next.add(id));
          return next;
        });
        setAnchorId(item.id);
        return;
      }
    }

    if (ctrlOrMeta) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        if (prev.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      setAnchorId(item.id);
      return;
    }

    // Plain click: replace selection with this single id. Detail panel opens
    // automatically because selectedIds.size === 1.
    setSelectedIds(new Set([item.id]));
    setAnchorId(item.id);
  });

  // ── Keyboard nav: ←/→ moves selected (incl. multi-select) between columns ─
  const handleKeyDown = useEvent((e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    // A focused button, link or editable text keeps its keys: ← on a toolbar button must not move a card (and start a run).
    if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
    if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // On an open card page only Escape (back to the board) applies; arrows must not move the card.
    if (selectedItem && e.key !== 'Escape') return;
    // Skip during IME composition (CJK keyboards route many keys through
    // the IME — keyCode 229 is the legacy indicator; isComposing is modern).
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    // anchorId is set on every click (plain, ctrl, shift). It's the single
    // source of truth for the "active card" in keyboard nav. We don't fall
    // back to selectedIds because a user can only multi-select via shift-
    // range, and shift-range always updates the anchor.
    const activeId = anchorId;
    if (!activeId) return;
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    const currentIdx = KANBAN_ORDER.indexOf(normalizeToKanbanColumn(item.status));

    if (e.key === 'ArrowLeft' && currentIdx > 0) {
      e.preventDefault();
      const idsToMove = selectedIds.size > 1 ? Array.from(selectedIds).join(',') : activeId;
      handleDrop(idsToMove, KANBAN_ORDER[currentIdx - 1]);
    } else if (e.key === 'ArrowRight' && currentIdx < KANBAN_ORDER.length - 1) {
      e.preventDefault();
      const idsToMove = selectedIds.size > 1 ? Array.from(selectedIds).join(',') : activeId;
      handleDrop(idsToMove, KANBAN_ORDER[currentIdx + 1]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSelectedIds(new Set());
      setAnchorId(null);
    } else if (e.key === 'F2' && !editingId) {
      e.preventDefault();
      setEditingId(item.id);
    } else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && selectedIds.size >= 1) {
      // Keyboard-equivalent of right-click: open the context menu for the
      // active card. Position near the card if we can find it, else center.
      e.preventDefault();
      const cardEl = document.querySelector(`[data-kanban-card-id="${activeId}"]`) as HTMLElement | null;
      const rect = cardEl?.getBoundingClientRect();
      const x = rect ? rect.left + 16 : window.innerWidth / 2;
      const y = rect ? rect.bottom : window.innerHeight / 2;
      setContextMenu({ x, y, item, focusIndex: 0 });
    }
  });

  // ── Inline-edit handlers ──────────────────────────────────────────────────
  const handleStartEdit = useEvent((item: KanbanItem) => setEditingId(item.id));
  const handleCancelEdit = useEvent(() => setEditingId(null));
  const handleSubmitEdit = useEvent((artifactId: string, newTitle: string) => {
    setEditingId(null);
    setItems(prev => prev.map(i => i.id === artifactId ? { ...i, title: newTitle } : i));
    vscode.postMessage({ type: 'kanban:updateArtifactTitle', artifactId, title: newTitle });
  });

  // ── Toolbar / toast handlers (useEvent) ──────────────────────────────────
  // Trivial one-liners and the toast undo. Captured here for stable identity
  // and consistency with the rest of the file.

  const handleClearSearch = useEvent(() => setSearchQuery(''));
  const handleOpenTraceViewer = useEvent(() => vscode.postMessage({ type: 'openTraceViewer' }));
  const handleRefreshBoard = useEvent(() => vscode.postMessage({ type: 'agenticKanban:refresh' }));

  // Per-column right-click: open the context menu for the right-clicked card.
  // Hoisted out of the KanbanColumn JSX so the handler has stable identity
  // across re-renders (and so future changes have one place to edit).
  // A card's Start runs it the same way as dragging it to In Progress; Stop
  // ends the agent's run (the detail panel offers Undo for a few seconds).
  const handleStartCard = useEvent((item: KanbanItem) => moveKeepingPage(item.id, 'in-progress'));
  /** A move from an open card page (Start, Approve) keeps you on that page; a drop clears the selection. */
  const moveKeepingPage = useEvent((id: string, column: KanbanColumnKey) => {
    const onPage = selectedIds.size === 1 && selectedIds.has(id);
    handleDrop(id, column);
    if (onPage) { setSelectedIds(new Set([id])); setAnchorId(id); }
  });
  const handleStopCard = useEvent((item: KanbanItem) => {
    vscode.postMessage({ type: 'kanban:abandonExecution', artifactId: item.id, sessionId: item.agentState?.sessionId });
    setToast({ message: `Stopping the agent on ${item.key}`, type: 'info' });
  });

  const handleColumnContextMenu = useEvent((e: React.MouseEvent, item: KanbanItem) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, item, focusIndex: 0 });
  });

  // Toast undo: reverts the dropped card to its previous column and re-posts
  // the status change. Captures multiple refs and setters from the closure.
  const handleToastUndo = useEvent(() => {
    if (!toast?.undoTransition) return;
    const { artifactId, fromStatus, toStatus, artifactType } = toast.undoTransition;
    setItems(prev => prev.map(i =>
      i.id === artifactId ? { ...i, status: toStatus } : i
    ));
    setPendingTransitions(prev => new Set(prev).add(artifactId));
    preDropStatus.current.set(artifactId, fromStatus);
    lastDroppedTarget.current.set(artifactId, toStatus);
    preDropType.current.set(artifactId, artifactType);
    vscode.postMessage({ type: 'kanban:statusChanged', artifactId, fromStatus, toStatus, artifactType });
    setToast(null);
  });

  const selectedItem = useMemo(
    () => (detailOpenId ? displayItems.find(i => i.id === detailOpenId) : undefined),
    [detailOpenId, displayItems],
  );
  const inboxEntries = useMemo(() => buildInboxEntries(inboxItems, items), [inboxItems, items]);
  // Budget cap, circuit breaker, empty queue, systemic policy failures: shown in the same Inbox.
  const systemInboxItems = useMemo(
    () => buildSystemInboxItems({ schedulerState, budgetStatus, systemicIssue }),
    [schedulerState, budgetStatus, systemicIssue],
  );

  // Toolbar state: how many agents are running, and what autopilot is doing.
  const runningCount = useMemo(() => items.filter(i => i.agentState?.status === 'running').length, [items]);
  const autopilotOn = schedulerState?.continuousMode ?? false;
  const autopilotTone: 'ok' | 'warn' | 'off' = budgetStatus?.anyExceeded ? 'warn' : autopilotOn ? 'ok' : 'off';
  const autopilotLabel = budgetStatus?.anyExceeded ? 'Autopilot · cap hit' : autopilotOn ? 'Autopilot on' : 'Autopilot off';

  // ── Sidebar views ───────────────────────────────────────────────────────
  // An agent paused on an approval checkpoint opens the Inbox, where the prompt is.
  useEffect(() => {
    if (approvalRequest) setView('inbox');
  }, [approvalRequest?.artifactId]); // eslint-disable-line react-hooks/exhaustive-deps
  const workingItems = useMemo(() => displayItems.filter(i => i.agentState?.status === 'running' || i.agentState?.status === 'queued'), [displayItems]);
  const reviewItems = useMemo(() => displayItems.filter(i => i.status === 'review'), [displayItems]);
  const epicItems = useMemo(() => displayItems.filter(i => i.isEpic), [displayItems]);
  const inboxTotal = inboxCount(inboxEntries, systemInboxItems, approvalRequest);
  const filteredEpic = epicFilter ? epicItems.find(e => e.id === epicFilter) : undefined;
  const viewTitle = view === 'inbox' ? 'Inbox' : view === 'working' ? 'Working' : view === 'review' ? 'In review'
    : view === 'terminals' ? 'Terminals' : filteredEpic ? filteredEpic.title : 'Board';

  const closeCard = () => { setSelectedIds(new Set()); setAnchorId(null); };
  const openOnBoard = (artifactId: string) => {
    setView('board');
    setSelectedIds(new Set([artifactId]));
    setAnchorId(artifactId);
  };
  /** Questions a running agent asked (board_ask), shown on its page with an answer box. */
  const questionsFor = (cardId: string) => inboxEntries.find(e => e.kind === 'question' && (e.cardId ?? e.artifactId) === cardId)?.details;
  const renderCardPage = (card: KanbanItem, onClose: () => void, inInbox = false) => (
    <AgenticDetailPanel
      key={card.id}
      item={card}
      onClose={onClose}
      onOpenTerminal={(item) => {
        setView('terminals');
        vscode.postMessage({ type: 'kanban:jumpToTerminal', artifactId: item.id });
      }}
      onTakeOver={(item) => {
        // P1 #4: switch to terminals view and flash the agent's tile
        setView('terminals');
        setFocusedSessionId(item.id);
        vscode.postMessage({ type: 'kanban:takeOverAgent', artifactId: item.id });
      }}
      terminalInteractive={terminalInteractive}
      dodItems={dodItems}
      infoCache={agentInfoCache}
      resumingArtifactId={resumingArtifactId}
      onResumeStateChange={setResumingArtifactId}
      team={team}
      onEditTeam={() => setAgentEditorOpen(true)}
      onStart={handleStartCard}
      onStop={handleStopCard}
      onApprove={(item) => moveKeepingPage(item.id, 'done')}
      onOpenCard={openOnBoard}
      stories={card.isEpic ? displayItems.filter(i => i.epicKey === card.id && !i.isEpic) : undefined}
      pendingQuestions={questionsFor(card.id)}
      answerElsewhere={inInbox}
    />
  );

  // ── Loading state ─────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="agentic-kanban">
        <header className="agentic-kanban-header">
          <h2>Agentic Execution Board</h2>
        </header>
        <div className="kanban-skeleton-board" role="status" aria-busy="true" aria-label="Loading kanban board">
          {KANBAN_COLUMNS.map(col => (
            <div key={col.key} className="kanban-skeleton-column" style={{ borderTopColor: col.accent }}>
              <div className="kanban-skeleton-header">
                <div className="kanban-skeleton-label" />
                <div className="kanban-skeleton-count" />
              </div>
              {SKELETON_CARDS.map((card, i) => (
                <div key={i} className="kanban-skeleton-card">
                  {card.lines.map((w, j) => (
                    <div key={j} className={`kanban-skeleton-line kanban-skeleton-line--${w}`} />
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="agentic-kanban" onKeyDown={handleKeyDown}>
      {/* One bar: views and filter on the left; the agent, autopilot, goals,
          team, Inbox and the rest on the right. Anything that needs you
          surfaces in the Inbox or as a tone on its control, not as a row. */}
      <header className="agentic-kanban-header">
        <div className="board-bar-start">
          <h1 className="board-bar-title">{viewTitle}</h1>
          <input
            ref={searchInputRef}
            className="agentic-kanban-search"
            type="text"
            placeholder="Filter  /"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            aria-label="Filter cards by title, epic, or status"
            aria-keyshortcuts="/"
            style={{
              background: 'var(--vscode-input-background)',
              color: 'var(--vscode-input-foreground)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius)',
              padding: '0 8px', height: '28px', boxSizing: 'border-box',
              fontSize: '12px',
              width: '100%',
            }}
          />
          {searchQuery && (
            <button
              onClick={handleClearSearch}
              style={{ background: 'transparent', color: 'var(--vscode-descriptionForeground)', border: 'none', cursor: 'pointer', fontSize: '12px', padding: '4px 6px' }}
              aria-label="Clear filter"
              title="Clear filter"
            >
              ✕
            </button>
          )}
        </div>
        <div className="agentic-kanban-toolbar">
          <Popover
            label={<><Icon name={pendingGoal ? 'sparkle' : 'plus'} size={14} />{pendingGoal ? `Goal · review ${pendingGoal.proposedStories.length}` : 'New goal'}</>}
            ariaLabel={pendingGoal ? `Goal · review ${pendingGoal.proposedStories.length}` : 'New goal'}
            title="Describe a goal; it becomes stories (the lead plans it when you have one)"
            triggerClassName="board-btn board-btn--primary"
          >
            <div className="board-popover-goal">
              <p className="board-popover-hint">Describe what you want done. It is split into stories for you to approve.</p>
              <AutonomyBar
                schedulerState={schedulerState}
                budgetStatus={budgetStatus}
                pendingGoal={pendingGoal}
                onOpenGoalReview={() => setGoalReviewOpen(true)}
                systemicIssue={null}
                onDismissSystemicIssue={() => undefined}
                showInbox={false}
                part="goal"
              />
            </div>
          </Popover>
          <button
            className="agent-editor-trigger board-btn"
            onClick={() => setAgentEditorOpen(true)}
            title="Name agents and choose each one's CLI and model"
          >
            <Icon name="agent" size={14} />
            Agents
          </button>
          <Popover label={<Icon name="more-horizontal" size={16} />} ariaLabel="More board actions" title="More" triggerClassName="board-btn board-btn--icon">
            {(close) => (
              <div className="popover-menu" role="menu">
                <label className="popover-menu-item" title="Sort cards within each column">
                  Sort
                  <select
                    className="agentic-kanban-sort"
                    value={sortBy}
                    onChange={e => setSortBy(e.target.value as 'title' | 'status' | 'type' | 'priority')}
                    aria-label="Sort cards"
                  >
                    <option value="title">By title</option>
                    <option value="status">By status</option>
                    <option value="type">By type</option>
                    <option value="priority">By priority</option>
                  </select>
                </label>
                <label
                  className="popover-menu-item agentic-kanban-autoadvance"
                  title="ON: dropping into In-Progress runs the implement→review→done loop. With YOLO mode on, the per-drop confirm is also skipped."
                >
                  Auto-advance through review
                  <input
                    type="checkbox"
                    checked={autoAdvance}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoAdvance(next);
                      vscode.postMessage({ type: 'kanban:setAutoAdvance', enabled: next });
                    }}
                  />
                </label>
                <div className="popover-menu-sep" role="separator" />
                <button role="menuitem" className="popover-menu-item" onClick={() => { close(); handleOpenTraceViewer(); }}>View Traces</button>
                <button role="menuitem" className="popover-menu-item" title="Generate a Visual Plan for the current project" onClick={() => { close(); vscode.postMessage({ type: 'visualPlan:generate', goal: '' }); }}>Visual plan</button>
                <button role="menuitem" className="popover-menu-item" onClick={() => { close(); handleRefreshBoard(); }}>Refresh</button>
              </div>
            )}
          </Popover>
        </div>
      </header>

      <div className="board-options-row">
        <BoardOptions>
              <Popover
                label={<><span className={`board-dot board-dot--${autopilotTone}`} aria-hidden="true" />{autopilotLabel}</>}
                ariaLabel={`Autopilot: ${autopilotLabel}`}
                title="Continuous runs, the scheduler and the spending cap"
                triggerClassName="board-btn"
                align="left"
              >
                <div className="board-popover-autonomy">
                  <AutonomyBar
                    schedulerState={schedulerState}
                    budgetStatus={budgetStatus}
                    pendingGoal={pendingGoal}
                    onOpenGoalReview={() => setGoalReviewOpen(true)}
                    systemicIssue={systemicIssue}
                    onDismissSystemicIssue={() => setSystemicIssue(null)}
                    showInbox={false}
                    part="controls"
                  />
                </div>
              </Popover>
        </BoardOptions>
      </div>

      <div className="board-shell">
        <BoardNav
          view={view}
          onView={(v) => { setView(v); setSelectedIds(new Set()); setAnchorId(null); }}
          inboxCount={inboxTotal}
          workingCount={workingItems.length}
          reviewCount={reviewItems.length}
          runningCount={runningCount}
          epics={epicItems}
          epicFilter={epicFilter}
          onEpicFilter={setEpicFilter}
        />
        <div className="board-main">
      {traceBreakdown && traceBreakdown.totalEntries > 0 && <TracePanel breakdown={traceBreakdown} />}

      {commitDiff && <DiffPanel diff={commitDiff} onClose={() => setCommitDiff(null)} />}

      {pendingPlan && (
        <VisualPlanSections
          plan={pendingPlan}
          showApproveBar
          onApprove={(taskIds) => {
            vscode.postMessage({ type: 'visualPlan:approve', planId: pendingPlan.id, taskIds });
            setPendingPlan(null);
          }}
          onRequestChanges={(comments) => {
            vscode.postMessage({ type: 'visualPlan:requestChanges', planId: pendingPlan.id, comments });
            setPendingPlan(null);
          }}
          onComment={(comment) => {
            vscode.postMessage({ type: 'visualPlan:comment', planId: pendingPlan.id, comment });
          }}
          onRetry={() => {
            vscode.postMessage({ type: 'visualPlan:retry', planId: pendingPlan.id });
            setPendingPlan(null);
          }}
          onDelete={() => vscode.postMessage({ type: 'visualPlan:delete', planId: pendingPlan.id })}
          onClose={() => setPendingPlan(null)}
        />
      )}

      {view === 'terminals' ? (
        <TerminalGrid
          sessions={terminalSessions}
          interactive={terminalInteractive}
          focusedSessionId={focusedSessionId}
          onFocusComplete={() => setFocusedSessionId(null)}
        />
      ) : view === 'inbox' ? (
        <InboxView
          entries={inboxEntries}
          systemItems={systemInboxItems}
          approval={approvalRequest}
          onRespondApproval={(approved) => {
            if (approvalRequest) {
              vscode.postMessage({ type: 'kanban:approvalResponse', artifactId: approvalRequest.artifactId, approved });
            }
            setApprovalRequest(null);
          }}
          onOpenCard={openOnBoard}
          onApprove={(artifactId) => handleDrop(artifactId, 'done')}
          nextUp={nextUp}
          renderCard={(artifactId) => {
            const card = displayItems.find(i => i.id === artifactId);
            return card ? renderCardPage(card, () => openOnBoard(artifactId), true) : null;
          }}
        />
      ) : selectedItem ? (
        renderCardPage(selectedItem, closeCard)
      ) : view === 'working' ? (
        <CardList title="Working" items={workingItems} empty="No agent is working on a card right now." onOpen={(c) => handleCardClick(c)} />
      ) : view === 'review' ? (
        <CardList title="In review" items={reviewItems} empty="Nothing waits for review." onOpen={(c) => handleCardClick(c)} />
      ) : (
      <div className="agentic-kanban-board">
        {KANBAN_COLUMNS.map(col => (
          <KanbanColumn
            key={col.key}
            column={col}
            items={groupedItems.get(col.key) ?? []}
            draggable={true}
            onDrop={handleDrop}
            onCardClick={handleCardClick}
            resumingArtifactId={resumingArtifactId}
            dimmedIds={dimmedIds}
            emptyText={EMPTY_TEXT[col.key]}
            wipLimit={wipLimits[col.key]}
            expandedEpics={expandedEpics}
            onToggleEpic={(epicId) => setExpandedEpics(prev => {
              const next = new Set(prev);
              next.has(epicId) ? next.delete(epicId) : next.add(epicId);
              return next;
            })}
            epicIdsWithChildren={epicIdsWithChildren}
            onContextMenu={handleColumnContextMenu}
            selectedIds={selectedIds}
            editingId={editingId}
            onStartEdit={handleStartEdit}
            onSubmitEdit={handleSubmitEdit}
            onCancelEdit={handleCancelEdit}
            onStart={handleStartCard}
            onStop={handleStopCard}
          />
        ))}
      </div>
      )}
        </div>
      </div>

      {agentEditorOpen && <AgentEditor team={team} onClose={() => setAgentEditorOpen(false)} />}

      {/* Toast — role="status" implies aria-live="polite" + aria-atomic="true" for screen reader announcement. */}
      {toast && (
        <div className={`kanban-toast kanban-toast--${toast.type}`} role="status">
          <span>{toast.message}</span>
          {toast.undoTransition && (
            <button
              className="kanban-toast-undo-btn"
              onClick={handleToastUndo}
            >
              Undo
            </button>
          )}
        </div>
      )}


      {goalReviewOpen && pendingGoal && (
        <GoalDecomposerModal
          goal={pendingGoal}
          onClose={() => {
            setGoalReviewOpen(false);
            setPendingGoal(null);
          }}
        />
      )}

      {contextMenu && (
        <ContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          onOpenDetail={() => { handleCardClick(contextMenu.item); setContextMenu(null); }}
          onStart={cardAction(contextMenu.item) === 'start' ? () => { handleStartCard(contextMenu.item); setContextMenu(null); } : undefined}
          onStop={cardAction(contextMenu.item) === 'stop' ? () => { handleStopCard(contextMenu.item); setContextMenu(null); } : undefined}
          onMoveBacklog={() => { handleDrop(contextMenu.item.id, 'backlog'); setContextMenu(null); }}
          onMoveReady={contextMenu.item.status !== 'ready-for-dev' ? () => { handleDrop(contextMenu.item.id, 'ready-for-dev'); setContextMenu(null); } : undefined}
          onMoveDone={contextMenu.item.status === 'review' ? () => { handleDrop(contextMenu.item.id, 'done'); setContextMenu(null); } : undefined}
          onViewTrace={hasUsefulTrace(contextMenu.item.agentState?.sessionId)
            ? () => { vscode.postMessage({ type: 'kanban:viewTrace', sessionId: contextMenu.item.agentState!.sessionId }); setContextMenu(null); }
            : undefined}
          onJumpToTerminal={contextMenu.item.agentState?.terminalId
            ? () => { vscode.postMessage({ type: 'kanban:jumpToTerminal', artifactId: contextMenu.item.id }); setContextMenu(null); }
            : undefined}
        />
      )}

    </div>
  );
}

