// ─── Agent failure classification ───────────────────────────────────────────
// Turns a CLI's last output / verdict summary into a plain-language reason and
// the actions that fix it. Patterns come from real failures observed on
// 2026-11-19 (expired OAuth, expired keys, unsupported model, retired client,
// missing OPENAI_API_KEY) plus the common quota/network/not-found cases.
// Pure: no vscode.

export type AgentFailureKind =
  | 'signed-out'
  | 'missing-key'
  | 'model-unavailable'
  | 'client-retired'
  | 'quota'
  | 'rate-limit'
  | 'context-overflow'
  | 'provider-error'
  | 'not-installed'
  | 'network'
  /** The agent's sandbox refused a command it needed (e.g. `node --test` spawning workers). */
  | 'sandbox-blocked'
  | 'stuck'
  | 'time-limit'
  | 'no-verdict'
  | 'aborted'
  /** The agent stopped to ask the user something (board.questions); answered from the Inbox. */
  | 'needs-answer'
  /** The review approved the card, but the board's Done gate wants something first (tests, validation). */
  | 'done-blocked'
  | 'unknown';

/** Fix actions the board offers; the extension knows how to perform each. */
export type AgentFixAction = 'sign-in' | 'set-api-key' | 'switch-agent' | 'retry' | 'install' | 'open-output' | 'move-back' | 'draft-tests' | 'open-tests' | 'show-problems';

export interface AgentFailure {
  readonly kind: AgentFailureKind;
  /** One short sentence for the card. */
  readonly title: string;
  /** The evidence: the line(s) that matched, or the summary. */
  readonly detail: string;
  readonly actions: readonly AgentFixAction[];
}

interface Rule {
  kind: AgentFailureKind;
  pattern: RegExp;
  title: string;
  actions: AgentFixAction[];
}

const RULES: Rule[] = [
  { kind: 'aborted', pattern: /\bRun aborted\b|Aborted by user/i, title: 'Stopped by you', actions: ['retry'] },
  { kind: 'client-retired', pattern: /no longer supported|migrate to|deprecated client|upgrade (?:your )?(?:cli|client)/i, title: 'This agent version is no longer supported — update it or switch agent', actions: ['install', 'switch-agent'] },
  { kind: 'missing-key', pattern: /api[_ ]?key (?:client option )?must be set|missing api key|(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE)_API_KEY|no api key|api key (?:is )?(?:not set|required)/i, title: 'The agent has no API key configured', actions: ['set-api-key', 'switch-agent'] },
  // A 403 "concurrent request limit" is a temporary rejection, not bad credentials,
  // even when the CLI prefixes it with an authentication error.
  { kind: 'rate-limit', pattern: /concurrent request limit/i, title: 'Too many requests at once to the model service — it usually clears in a minute', actions: ['retry', 'switch-agent'] },
  { kind: 'context-overflow', pattern: /prompt is too long|context[_ ]length[_ ]exceeded|maximum context length|context window (?:is )?(?:full|exceeded)|exceeds? the (?:model'?s? )?context/i, title: 'The conversation outgrew the model\'s context window', actions: ['retry', 'open-output', 'move-back'] },
  { kind: 'signed-out', pattern: /oauth (?:session )?expired|failed to authenticate|not logged in|please (?:log|sign) ?in|login required|invalid credential|authentication_error|\b401\b|unauthori[sz]ed|(?:api )?key has expired|token (?:has )?expired|invalid api key/i, title: 'The agent is signed out or its credentials expired', actions: ['sign-in', 'switch-agent'] },
  { kind: 'model-unavailable', pattern: /model[^\n]{0,80}(?:not supported|not found|does not exist|not available|unavailable)|model_not_found|unknown model|no access to model/i, title: "The agent's configured model isn't available to this account", actions: ['switch-agent', 'open-output'] },
  { kind: 'quota', pattern: /insufficient_quota|quota (?:exceeded|exhausted|reached)|exceeded (?:your )?(?:current )?quota|usage limit|credit balance|billing|\b402\b/i, title: 'The agent used up its quota or credits', actions: ['switch-agent', 'open-output'] },
  { kind: 'rate-limit', pattern: /rate.?limit|\b429\b|\b529\b|too many requests|overloaded|per minute|\b[tr]pm\b/i, title: 'The model service is rate-limiting or overloaded — it usually clears in a minute', actions: ['retry', 'switch-agent'] },
  { kind: 'provider-error', pattern: /\b50[0234]\b|internal server error|bad gateway|service unavailable|gateway timeout|\bapi_error\b/i, title: 'The model service had a server error', actions: ['retry', 'switch-agent'] },
  { kind: 'not-installed', pattern: /is not recognized as an internal or external command|command not found|not on PATH|ENOENT/i, title: 'The agent CLI is not installed or not on PATH', actions: ['install', 'switch-agent'] },
  { kind: 'network', pattern: /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|getaddrinfo|network (?:error|is unreachable)|socket hang up|fetch failed/i, title: 'The agent could not reach its model service', actions: ['retry', 'open-output'] },
  // Codex's Windows sandbox (permission posture "sandboxed") refuses to start
  // child processes, so test runners like `node --test` die with spawn EPERM.
  { kind: 'sandbox-blocked', pattern: /\bspawn (?:EPERM|EACCES)\b|\bEPERM\b|operation not permitted/i, title: 'The agent\'s sandbox blocked a command it needed (often the test run) — set Agents: Permission Posture to "full", or make the command sandbox-friendly', actions: ['open-output', 'switch-agent', 'move-back'] },
  { kind: 'stuck', pattern: /no agent output for \d+m|stopped as stuck/i, title: 'The agent went silent and was stopped as stuck', actions: ['retry', 'open-output', 'switch-agent'] },
  { kind: 'time-limit', pattern: /\(run time limit\)/i, title: 'The agent hit the run time limit', actions: ['open-output', 'retry', 'move-back'] },
  { kind: 'no-verdict', pattern: /without (?:writing )?a verdict|No verdict within|no structured verdict/i, title: 'The agent finished without reporting a result', actions: ['open-output', 'retry', 'move-back'] },
];

/** The store's refusal of a save: "Blocked by policies: ids — reasons". */
const BLOCKED_BY_POLICIES = /^Blocked by policies: ([^—]*?)(?: — (.*))?$/s;

/**
 * The review approved the card, but moving it to Done was refused by the
 * board's gate ("Blocked by policies: ids — reasons"): what to show on the card.
 */
export function doneBlockedFailure(error: string): AgentFailure | undefined {
  const m = BLOCKED_BY_POLICIES.exec(error.trim());
  if (!m) return undefined;
  const detail = (m[2] ?? m[1]).trim().slice(0, 600);
  return { kind: 'done-blocked', title: 'Approved, but Done is blocked', detail, actions: doneGateActions(detail, true) };
}

/**
 * You moved a card to Done and the Done gate refused (the transition's
 * `blockedBy` reasons): the same fixes, on the card. Undefined when the gate
 * was not among the reasons.
 */
export function doneRefusedFailure(blockedBy: readonly string[]): AgentFailure | undefined {
  // Reasons come as "story-done-validation: …" (pre-flight) or as the store's
  // "Blocked by policies: ids — reasons" error when the save itself is refused.
  const reasons = blockedBy.flatMap(r => {
    const m = BLOCKED_BY_POLICIES.exec(r.trim());
    if (m) return m[1].includes('story-done-validation') ? [(m[2] ?? m[1]).trim()] : [];
    return r.startsWith('story-done-validation:') ? [r] : [];
  });
  if (!reasons.length) return undefined;
  const detail = reasons.join('\n').slice(0, 600);
  return { kind: 'done-blocked', title: 'Done is blocked', detail, actions: doneGateActions(detail, false) };
}

/** The same refusal with the gate's current reasons (after you drafted or fixed test cases). */
export function withDoneGateReasons(failure: AgentFailure, reasons: readonly string[]): AgentFailure {
  const detail = reasons.map(r => `story-done-validation: ${r}`).join('\n').slice(0, 600);
  return { ...failure, detail, actions: doneGateActions(detail, failure.actions.includes('open-output')) };
}

/** Gate reasons with a one-click fix: draft missing test cases; open failing or empty ones (and let the agent retry). */
function doneGateActions(detail: string, afterRun: boolean): AgentFixAction[] {
  const actions: AgentFixAction[] = [
    ...(/has no test case/.test(detail) ? ['draft-tests' as const] : []),
    ...(/empty draft test case|Test case \S+ .* is failing/.test(detail) ? ['open-tests' as const] : []),
    ...(/Test case \S+ .* is failing/.test(detail) ? ['retry' as const] : []),
    ...(afterRun ? ['open-output' as const] : []),
  ];
  // Validation errors only (no test to draft or open): the Problems panel lists them with their quick fixes.
  return actions.some(a => a !== 'open-output') ? actions : ['show-problems', ...actions];
}

/** First line (trimmed, bounded) of `text` that matches `pattern`. */
function matchingLine(text: string, pattern: RegExp): string {
  const line = text.split(/\r?\n/).find((l) => pattern.test(l)) ?? text;
  return line.trim().slice(0, 300);
}

/**
 * Classify a failure. Checks the most specific causes first, so a run that
 * "exited without a verdict" because the key expired is reported as signed-out.
 */
export function classifyAgentFailure(text: string | undefined): AgentFailure | undefined {
  if (!text || !text.trim()) return undefined;
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      return { kind: rule.kind, title: rule.title, detail: matchingLine(text, rule.pattern), actions: rule.actions };
    }
  }
  return { kind: 'unknown', title: 'The agent run did not finish', detail: text.trim().slice(0, 300), actions: ['open-output', 'retry', 'move-back'] };
}

/** Verdicts an agent reaches on purpose: the run finished and said why it stopped. */
const DELIBERATE_VERDICTS = new Set(['BLOCKED', 'NEEDS_FIXES']);

/**
 * What went wrong with a run, given its verdict. A finished run (COMPLETED,
 * APPROVED) has no failure. A run that reached a verdict on purpose (BLOCKED,
 * NEEDS_FIXES) did finish: it gets a failure only when the text names a known
 * cause (an expired sign-in, a rate limit, …), never "did not finish".
 */
export function verdictFailure(verdict: string | undefined, text: string | undefined): AgentFailure | undefined {
  if (verdict === 'COMPLETED' || verdict === 'APPROVED') return undefined;
  const failure = classifyAgentFailure(text);
  return verdict && DELIBERATE_VERDICTS.has(verdict) && failure?.kind === 'unknown' ? undefined : failure;
}

/** Human labels for fix actions (shared with the webview through messages). */
export const FIX_ACTION_LABELS: Readonly<Record<AgentFixAction, string>> = {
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
