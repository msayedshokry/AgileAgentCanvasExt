// ─── Shared Kanban Types ─────────────────────────────────────────────────────
// Used by both SprintPlanningView (read-only sprint status) and
// AgenticKanbanApp (execution orchestration with HTML5 DnD).

export type KanbanColumnKey = 'backlog' | 'ready-for-dev' | 'in-progress' | 'review' | 'done' | 'optional';

export interface KanbanItem {
  id: string;
  key: string;
  title: string;
  status: string;
  type: 'epic' | 'story' | 'task' | 'requirement' | string;
  epicKey?: string;
  isEpic: boolean;
  /** Agentic execution state (AgenticKanban only) */
  agentState?: {
    status: 'idle' | 'queued' | 'running' | 'completed' | 'failed' | 'interrupted';
    agentRole?: string;
    sessionId?: string;
    startedAt?: string;
    /** Workflow ID being executed (used for resume after restart) */
    workflowId?: string;
    /** Terminal identifier for jumping to the running CLI session */
    terminalId?: string;
    /** Why the workflow was interrupted (vs-code-closed, timeout, error, user-abort, no-session) */
    interruptionReason?: string;
    /** Plain-language cause of a stopped run and the actions that fix it. */
    failure?: AgentFailureInfo;
  };
  /** An epic the team's lead owns: who leads it and how many of its stories are done. */
  leadProgress?: { lead: string; done: number; total: number };
  /** An epic's stories: how many are done (AgenticKanban only). */
  childProgress?: { done: number; total: number };
  /** Title of the story's epic, shown instead of its id (AgenticKanban only). */
  epicTitle?: string;
  /** What the card asks for, as written in the artifact (AgenticKanban card page). */
  description?: string;
  userStory?: { asA?: string; iWant?: string; soThat?: string };
  acceptanceCriteria?: AcceptanceCriterionView[];
  /** Ids of the project's Definition of Done items confirmed for this story. */
  dodConfirmed?: string[];
  /** Who confirmed each item: "you" or "agent:<name>". */
  dodConfirmedBy?: Record<string, string>;
  /** Latest sign-off and whether the text changed since (set by the extension). */
  signOff?: { by: string; at: string; outdated: boolean };
  /** One-click fixes for the card's findings (set by the extension). */
  fixes?: { message: string; kind: 'fix' | 'draft-test'; title: string; ac?: string }[];
  /** What the running agent is doing now: its latest output line (AgenticKanban only). */
  progressLine?: string;
  /** Named agent this card is assigned to (AgenticKanban only; see agent-team-view.ts). */
  assignee?: { id: string; name: string; /** A person, not an agent: the card never starts a run. */ person?: boolean; /** The member's emoji avatar. */ avatar?: string };
  /** Concurrency lock state (AgenticKanban only) */
  lockInfo?: {
    locked: boolean;
    agentName?: string;
    since?: string;
  };
  /** Harness evaluation results (AgenticKanban only) */
  harnessResults?: Array<{ policyId: string; passed: boolean; severity: string }>;
  /** Story priority level (P0-P3, must-have, should-have, could-have, won't-have) */
  priority?: string;
  /** Feature 1: this is a child story shown indented under its parent epic */
  isChild?: boolean;
  /** Issue #22: number of stories blocking this one (open blockers only) */
  blockedBy?: number;
  /** Issue #22: whether this story is in a circular dependency */
  hasCycle?: boolean;
  /** Issue #22: titles of stories blocking this one (for badge tooltip) */
  blockerTitles?: string[];
}

/** An acceptance criterion as the card page shows it: prose, or given/when/then. */
export interface AcceptanceCriterionView {
  id?: string;
  criterion?: string;
  given?: string;
  when?: string;
  then?: string;
  and?: string[];
  status?: string;
}

export interface KanbanColumnDef {
  key: KanbanColumnKey;
  label: string;
  accent: string;
}

// Quick Win 7: theme-aware column accents using VS Code chart color variables
// with hardcoded fallbacks for custom themes that may not define chart vars.
export const KANBAN_COLUMNS: KanbanColumnDef[] = [
  { key: 'backlog',       label: 'Backlog',       accent: 'var(--vscode-descriptionForeground)' },
  { key: 'ready-for-dev', label: 'Ready for Dev', accent: 'var(--vscode-charts-blue, #6366f1)' },
  { key: 'in-progress',   label: 'In Progress',   accent: 'var(--vscode-charts-orange, #f59e0b)' },
  { key: 'review',        label: 'Review',        accent: 'var(--vscode-charts-purple, #8b5cf6)' },
  { key: 'done',          label: 'Done',          accent: 'var(--vscode-charts-green, #22c55e)' },
];

/**
 * Maps any artifact status to a Kanban column.
 * Reuses the logic from SprintPlanningView.normalizeStatus() but generalized
 * for all artifact types, not just sprint items.
 */
export function normalizeToKanbanColumn(status: string): KanbanColumnKey {
  switch (status) {
    case 'backlog':
    case 'draft':
    case 'not-started':
    case 'proposed':
      return 'backlog';
    case 'ready-for-dev':
    case 'ready':
    case 'accepted':
    case 'approved':
      return 'ready-for-dev';
    case 'in-progress':
    case 'implementing':
    case 'blocked':
      return 'in-progress';
    case 'review':
    case 'in-review':
    case 'ready-for-review':
      return 'review';
    case 'done':
    case 'complete':
    case 'completed':
    case 'archived':
      return 'done';
    default:
      return 'backlog';
  }
}

/** Fix actions the extension can perform for a stopped run (mirrors src/workflow/harness/agent-failure.ts). */
export type AgentFixAction = 'sign-in' | 'set-api-key' | 'switch-agent' | 'retry' | 'install' | 'open-output' | 'move-back' | 'draft-tests' | 'open-tests' | 'show-problems';

export interface AgentFailureInfo {
  kind: string;
  title: string;
  detail: string;
  actions: AgentFixAction[];
}

export const FIX_ACTION_LABELS: Record<AgentFixAction, string> = {
  'sign-in': 'Sign in',
  'set-api-key': 'Set API key',
  'switch-agent': 'Switch agent',
  'retry': 'Retry',
  'install': 'Install / update',
  'open-output': 'Show output',
  'move-back': 'Move back',
  'draft-tests': 'Draft missing test cases',
  'open-tests': 'Open test cases',
  'show-problems': 'Show problems',
};
