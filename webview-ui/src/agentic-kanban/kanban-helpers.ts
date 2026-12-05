/**
 * Shared types, constants, and helpers for the Agentic Kanban surface.
 * Extracted from AgenticKanbanApp.tsx to keep the orchestrator small and
 * let sub-components (TerminalModal, AgenticDetailPanel) consume these
 * types without circular imports.
 */
import type { AcceptanceCriterionView, KanbanItem } from "../components/kanban/KanbanTypes";

// ── Dependency badge IPC payload (Issue: wire dependency data flow) ─────────

/**
 * Per-story badge data pushed by the extension's autonomy lifecycle.
 * Maps to the same field names as the corresponding KanbanItem fields
 * (blockedBy / hasCycle / blockerTitles) so they can be merged in
 * directly without translation.
 */
export interface DependencyBadge {
  id: string;
  blockedBy: number;
  hasCycle: boolean;
  blockerTitles: string[];
}

// ── Artifact conversion ─────────────────────────────────────────────────────

/**
 * Subset of the artifact shape that AgenticKanbanApp consumes. The full
 * artifact type lives in src/types; we narrow to the fields we need to keep
 * this file independent of the extension-side type system.
 */
export interface ArtifactLike {
  id: string;
  type?: string;
  title?: string;
  name?: string;
  status?: string;
  priority?: string;
  parentId?: string;
  epicKey?: string;
  description?: string;
  metadata?: object;
}

/** Artifact types that have an agentic execution lifecycle. */
export const AGENTIC_TYPES: ReadonlySet<string> = new Set(['epic', 'story']);

export function isAgenticType(a: ArtifactLike): boolean {
  return AGENTIC_TYPES.has(a.type ?? '');
}

export function artifactToKanbanItem(a: ArtifactLike): KanbanItem {
  return {
    id: a.id,
    key: a.id,
    title: a.title || a.name || a.id,
    status: a.status || 'backlog',
    type: a.type || 'unknown',
    priority: a.priority,
    epicKey: a.parentId || a.epicKey,
    isEpic: a.type === 'epic',
    ...cardBrief(a),
    ...traceState(a),
  };
}

/** Sign-off and one-click fixes the extension attached to the artifact, tolerant of junk. */
export function traceState(a: ArtifactLike): Pick<KanbanItem, 'signOff' | 'fixes'> {
  const raw = a as { signOff?: unknown; fixes?: unknown };
  const out: Pick<KanbanItem, 'signOff' | 'fixes'> = {};
  const so = raw.signOff as { by?: unknown; at?: unknown; outdated?: unknown } | undefined;
  if (so && typeof so.by === 'string' && typeof so.at === 'string') out.signOff = { by: so.by, at: so.at, outdated: so.outdated === true };
  if (Array.isArray(raw.fixes)) {
    out.fixes = raw.fixes.filter((f): f is NonNullable<KanbanItem['fixes']>[number] => !!f && typeof f === 'object'
      && typeof (f as { message?: unknown }).message === 'string' && typeof (f as { title?: unknown }).title === 'string'
      && ((f as { kind?: unknown }).kind === 'fix' || (f as { kind?: unknown }).kind === 'draft-test'));
  }
  return out;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Description, user story and acceptance criteria, tolerant of partial or odd artifact data. */
export function cardBrief(a: ArtifactLike): Pick<KanbanItem, 'description' | 'userStory' | 'acceptanceCriteria' | 'dodConfirmed' | 'dodConfirmedBy'> {
  const out: Pick<KanbanItem, 'description' | 'userStory' | 'acceptanceCriteria' | 'dodConfirmed' | 'dodConfirmedBy'> = {};
  const description = text(a.description);
  if (description) out.description = description;
  const meta = (a.metadata ?? {}) as { userStory?: unknown; acceptanceCriteria?: unknown; dodConfirmed?: unknown; dodConfirmedBy?: unknown };
  if (Array.isArray(meta.dodConfirmed)) out.dodConfirmed = meta.dodConfirmed.filter((x): x is string => typeof x === 'string');
  if (meta.dodConfirmedBy && typeof meta.dodConfirmedBy === 'object' && !Array.isArray(meta.dodConfirmedBy)) {
    out.dodConfirmedBy = Object.fromEntries(Object.entries(meta.dodConfirmedBy as Record<string, unknown>)
      .filter((e): e is [string, string] => typeof e[1] === 'string'));
  }
  const us = meta.userStory as Record<string, unknown> | undefined;
  if (us && typeof us === 'object' && (text(us.asA) || text(us.iWant) || text(us.soThat))) {
    out.userStory = { asA: text(us.asA), iWant: text(us.iWant), soThat: text(us.soThat) };
  }
  const acs = meta.acceptanceCriteria;
  if (Array.isArray(acs)) {
    const list = acs.flatMap((raw): AcceptanceCriterionView[] => {
      if (typeof raw === 'string') return text(raw) ? [{ criterion: raw.trim() }] : [];
      if (!raw || typeof raw !== 'object') return [];
      const r = raw as Record<string, unknown>;
      const ac: AcceptanceCriterionView = {
        id: text(r.id), criterion: text(r.criterion), given: text(r.given), when: text(r.when), then: text(r.then), status: text(r.status),
        and: Array.isArray(r.and) ? r.and.filter((x): x is string => typeof x === 'string' && !!x.trim()) : undefined,
      };
      return ac.criterion || ac.given || ac.when || ac.then ? [ac] : [];
    });
    if (list.length) out.acceptanceCriteria = list;
  }
  return out;
}

// ── Agent info (fetched lazily on card click) ───────────────────────────────

export interface AgentInfo {
  persona?: {
    name: string;
    title: string;
    icon: string;
    role: string;
    communicationStyle: string;
  };
  terminalInfo?: {
    workflowId: string;
    agentRole: string;
    provider: string;
    startedAt: string;
  };
  traceSummary?: {
    decisions: number;
    toolCalls: number;
    errors: number;
  };
  /** Latest verdict read from `<outputFolder>/_terminal-output/<id>-<workflow>-result.json`. */
  latestVerdict?: {
    verdict: string;
    summary?: string;
    fixRequests?: Array<{ failing_criterion?: string }>;
    sourcePath: string;
    readAt: string;
  };
  /** Lock age + staleness flag (stale = held > 5min with no live terminal). */
  lockDetail?: {
    since: string;
    ageMs: number;
    holderAgent?: string;
    isStale: boolean;
    activeSession: boolean;
  };
  /** Last up to 8 trace entries inline (so the user sees context without opening the trace viewer). */
  recentTrace?: Array<{ ts: string; type: string; summary: string; isError?: boolean }>;
}

// ── Detail-panel helpers ────────────────────────────────────────────────────

export type TraceFilter = 'all' | 'decisions' | 'toolCalls' | 'errors';

export const INTERRUPTION_MESSAGES: Record<string, string> = {
  'timeout': 'This workflow timed out. Resume to continue or abandon to release the lock.',
  'error': 'This workflow encountered an error and was stopped. Resume to re-attempt or abandon to release the lock.',
  'user-abort': 'This workflow was manually stopped. Resume to continue or abandon to release the lock.',
  'no-session': 'No active AI session was found. Start a @agileagentcanvas chat session to resume, or abandon to release the lock.',
};

export function getInterruptionMessage(reason?: string): string {
  return (
    INTERRUPTION_MESSAGES[reason ?? ''] ??
    'This workflow was interrupted when VS Code was closed. Resume to continue or abandon to release the lock.'
  );
}

// ── Toast model ─────────────────────────────────────────────────────────────

export interface KanbanToast {
  message: string;
  type: 'error' | 'info' | 'success';
  undoTransition?: {
    artifactId: string;
    fromStatus: string;
    toStatus: string;
    artifactType: string;
  };
}

// ── Agent persona avatar (initials-based) ────────────────────────────────────

const AVATAR_COLORS = [
  '#6366f1', '#8b5cf6', '#a855f7', '#d946ef',
  '#ec4899', '#f43f5e', '#f97316', '#eab308',
  '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6',
];

export function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function getInitials(name: string): string {
  return name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map(w => w[0].toUpperCase())
    .slice(0, 2)
    .join('');
}

/**
 * Whether a run's trace is worth opening. A terminal run (`term-…`) records
 * only its launch in the trace; its steps are the card page's conversation,
 * so the board offers that instead. ACP sessions keep their trace.
 */
export function hasUsefulTrace(sessionId: string | undefined): sessionId is string {
  return !!sessionId && !sessionId.startsWith('term-');
}
