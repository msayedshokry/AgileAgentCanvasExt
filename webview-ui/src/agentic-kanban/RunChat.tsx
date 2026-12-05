// ─── A card's runs as a conversation ─────────────────────────────────────────
// Follow the agent on the card page instead of in a terminal: what it says,
// each step it takes, what it asks you, what you told it, and how each run
// ended. The thread comes from the extension (kanban:runThread*) and is read
// by run-transcript.ts. Agent text is shown as text, never as HTML.

import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { vscode } from '../vscodeApi';
import { isRunOpen, toTranscript, withRelativePaths, type TranscriptItem } from '@ext-src/workflow/harness/run-transcript';
import { terminalLines } from '@ext-src/workflow/harness/stream-view';
import { AnswerQuestions } from './RunInsights';
import './RunChat.css';

// The live terminal (xterm) loads only when it is shown.
const AgentTerminal = lazy(() => import('./AgentTerminal').then((m) => ({ default: m.AgentTerminal })));

/** More steps than this in a row fold into one summary line. */
const FOLD_STEPS = 4;
/** Within this many pixels of the end, new messages keep the thread scrolled to the end. */
const STICK_PX = 64;

/** The card's thread, live while the page is open. */
export function useRunThread(artifactId: string): readonly TranscriptItem[] {
  const [lines, setLines] = useState<readonly string[]>([]);
  // The project folder, so paths inside it read short ("src/order.js", not the full path).
  const [root, setRoot] = useState<string | undefined>(undefined);
  useEffect(() => {
    setLines([]);
    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (m?.artifactId !== artifactId || !Array.isArray(m.lines)) return;
      if (typeof m.root === 'string') setRoot(m.root);
      if (m.type === 'kanban:runThread') setLines(m.lines);
      else if (m.type === 'kanban:runThreadAppend') setLines((prev) => [...prev, ...m.lines]);
    };
    window.addEventListener('message', onMessage);
    vscode.postMessage({ type: 'kanban:runThreadOpen', artifactId });
    return () => {
      window.removeEventListener('message', onMessage);
      vscode.postMessage({ type: 'kanban:runThreadClose', artifactId });
    };
  }, [artifactId]);
  return useMemo(() => withRelativePaths(toTranscript(lines), root), [lines, root]);
}

type Tool = Extract<TranscriptItem, { kind: 'tool' }>;
type Block = { kind: 'steps'; steps: Tool[] } | Exclude<TranscriptItem, Tool>;

/** Consecutive tool steps grouped, so a long run reads as messages with steps between them. */
function group(items: readonly TranscriptItem[]): Block[] {
  const out: Block[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (item.kind === 'tool') {
      if (last?.kind === 'steps') last.steps.push(item);
      else out.push({ kind: 'steps', steps: [item] });
    } else {
      out.push(item);
    }
  }
  return out;
}

/** `code` in agent text as code; everything else as plain text. */
function Text({ text }: { text: string }) {
  // `code` and **bold**, the two marks agents use most; everything else stays text.
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return <>{parts.map((p, i) => {
    if (p.length > 2 && p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    if (p.length > 4 && p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    return <Fragment key={i}>{p}</Fragment>;
  })}</>;
}

/** Colour of a verdict's dot: done, needs you, or went wrong. */
function verdictTone(verdict: string): 'ok' | 'waiting' | 'stopped' {
  if (verdict === 'COMPLETED' || verdict === 'APPROVED') return 'ok';
  if (verdict === 'BLOCKED' || verdict === 'NEEDS_FIXES') return 'waiting';
  return 'stopped';
}

function time(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** How many lines a step returned, counting the ones the transcript left out ("… 25 more lines"). */
function outputLines(output: string): number {
  const lines = output.split('\n');
  const more = /^… (\d+) more lines?$/.exec(lines[lines.length - 1] ?? '');
  return more ? lines.length - 1 + Number(more[1]) : lines.length;
}

type StepKind = 'read' | 'edit' | 'search' | 'run' | 'web' | 'tool';

/** What kind of step a tool name is, across the CLIs' names for the same thing. */
export function stepKind(name: string): StepKind {
  const n = name.toLowerCase().replace(/[^a-z]/g, '');
  if (/^(read|view|cat|ls|list|readfile|readmanyfiles|listdirectory|notebookread)$/.test(n)) return 'read';
  if (/(edit|write|patch|create|replace|notebook)/.test(n)) return 'edit';
  if (/web|fetch|url|http/.test(n)) return 'web';
  if (/grep|glob|search|find|rg/.test(n)) return 'search';
  if (/bash|shell|command|exec|run|terminal|powershell/.test(n)) return 'run';
  return 'tool';
}

/** Small line icons, one per kind of step: drawn, so they match at any size. */
const STEP_ICONS: Record<StepKind, ReactNode> = {
  read: <><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3" /></>,
  edit: <><path d="M3 13l1-3 7-7 2 2-7 7z" /><path d="M10 4l2 2" /></>,
  search: <><circle cx="7" cy="7" r="4" /><path d="M10 10l3.5 3.5" /></>,
  run: <><path d="M3 5l3 3-3 3" /><path d="M8 12h5" /></>,
  web: <><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11" /></>,
  tool: <><circle cx="8" cy="8" r="2" /><path d="M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2" /></>,
};

function StepIcon({ kind }: { kind: StepKind }) {
  return (
    <svg
      className="run-chat-step-icon"
      data-kind={kind}
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {STEP_ICONS[kind]}
    </svg>
  );
}

/**
 * One step on one line: icon, tool, what it worked on, why it failed (cut to
 * the line, whole on hover) and how much it returned. A step with output
 * opens in place to show it.
 */
function StepRow({ step }: { step: Tool }) {
  const className = `run-chat-step${step.failed ? ' run-chat-step--failed' : ''}`;
  const lines = step.output ? outputLines(step.output) : 0;
  const why = step.failed?.split('\n')[0];
  const head = (
    <>
      <StepIcon kind={stepKind(step.name)} />
      <span className="run-chat-step-name">{step.name}</span>
      {step.detail && <span className="run-chat-step-detail" title={step.detail}>{step.detail}</span>}
      {why && <span className="run-chat-step-why" title={step.failed}>{why}</span>}
      {lines > 0 && <span className="run-chat-step-lines">{lines} line{lines === 1 ? '' : 's'}</span>}
    </>
  );
  if (!step.output) return <li className={className}>{head}</li>;
  return (
    <li className={`${className} run-chat-step--more`}>
      <details className="run-chat-step-more">
        <summary>{head}<span className="run-chat-step-chevron" aria-hidden="true">›</span></summary>
        <pre className="run-chat-step-output">{step.output}</pre>
      </details>
    </li>
  );
}

function Steps({ steps }: { steps: Tool[] }) {
  const failedSteps = steps.filter((s) => s.failed);
  // Which tools failed, so "Grep" at the end of the summary isn't read as the one that failed.
  const failedNames = [...new Set(failedSteps.map((s) => s.name))].join(', ');
  if (steps.length <= FOLD_STEPS) return <ul className="run-chat-steps">{steps.map((s, i) => <StepRow key={i} step={s} />)}</ul>;
  const counts = new Map<string, number>();
  for (const s of steps) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
  const summary = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
  return (
    <details className="run-chat-steps-fold">
      <summary>
        <span className="run-chat-steps-count">{steps.length} steps</span>
        <span className="run-chat-steps-summary">{summary}</span>
        {failedSteps.length > 0 && <span className="run-chat-steps-failed">· {failedSteps.length} failed: {failedNames}</span>}
      </summary>
      <ul className="run-chat-steps">{steps.map((s, i) => <StepRow key={i} step={s} />)}</ul>
    </details>
  );
}

interface RunChatProps {
  readonly artifactId: string;
  readonly items: readonly TranscriptItem[];
  /** The agent is working on the card now. */
  readonly running: boolean;
  /** The agent waits for an answer: the box goes under its question in the thread. */
  readonly answerInThread: boolean;
  /** The run's own terminal can be shown live here (the embedded terminal is on). */
  readonly liveTerminal?: boolean;
}

type ThreadView = 'chat' | 'terminal';

/** How a terminal line reads: the run header, a step, a failure, the end. */
function terminalTone(line: string): string {
  if (line.startsWith('▶')) return 'head';
  if (line.startsWith('→')) return 'step';
  if (/^\s*✗/.test(line)) return 'bad';
  if (line.startsWith('✓') || line.startsWith('■')) return 'end';
  if (line.startsWith('·') || line.startsWith('●')) return 'dim';
  if (line.startsWith('> ')) return 'you';
  return 'text';
}

/** The run as its terminal reads, from the saved thread: kept after the terminal closes. */
function TerminalText({ items }: { items: readonly TranscriptItem[] }) {
  const lines = useMemo(() => terminalLines(items), [items]);
  return (
    <pre className="run-chat-terminal" aria-label="The run's terminal">
      {lines.map((line, i) => <span key={i} className={`run-chat-term-line run-chat-term-line--${terminalTone(line)}`}>{line || ' '}{'\n'}</span>)}
    </pre>
  );
}

export function RunChat({ artifactId, items, running, answerInThread, liveTerminal = false }: RunChatProps) {
  const [view, setView] = useState<ThreadView>('chat');
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const blocks = useMemo(() => group(items), [items]);
  const open = running && isRunOpen(items);
  const lastAsk = items.map((i) => i.kind).lastIndexOf('ask');
  const agentName = [...items].reverse().find((i): i is Extract<TranscriptItem, { kind: 'run' }> => i.kind === 'run')?.harness ?? 'The agent';

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, open, view]);

  if (items.length === 0 && !running) return null;

  let itemIndex = -1;
  const rendered: ReactNode[] = blocks.map((b, i) => {
    if (b.kind === 'steps') { itemIndex += b.steps.length; return <Steps key={i} steps={b.steps} />; }
    itemIndex += 1;
    switch (b.kind) {
      case 'run':
        return (
          <div key={i} className="run-chat-run" role="separator">
            <span>{b.harness}{b.workflowId ? ` · ${b.workflowId.replace(/^aac-kanban-/, '')}` : ''}{b.at ? ` · ${time(b.at)}` : ''}</span>
          </div>
        );
      case 'agent':
        return <p key={i} className="run-chat-msg run-chat-msg--agent"><Text text={b.text} /></p>;
      case 'you':
        return <p key={i} className="run-chat-msg run-chat-msg--you" aria-label="You"><Text text={b.text} /></p>;
      case 'ask':
        return (
          <div key={i} className="run-chat-ask">
            <span className="run-chat-ask-label">{agentName} asks</span>
            <ul>{b.questions.map((q, k) => <li key={k}><Text text={q} /></li>)}</ul>
            {answerInThread && itemIndex === lastAsk && <AnswerQuestions artifactId={artifactId} />}
          </div>
        );
      case 'output':
        return <pre key={i} className="run-chat-output">{b.text}</pre>;
      case 'notice':
        return (
          <p key={i} className={`run-chat-notice${b.severe ? ' run-chat-notice--severe' : ''}`}>
            <span className="run-chat-step-icon" aria-hidden="true">{b.severe ? '✗' : '!'}</span>{b.text}
          </p>
        );
      case 'result':
        // The CLI's own end; the card's verdict (below) is what the run concluded.
        return b.ok ? (
          <p key={i} className="run-chat-exit">{agentName} exited{b.seconds !== undefined ? ` after ${b.seconds}s` : ''}{b.turns !== undefined ? ` · ${b.turns} turns` : ''}</p>
        ) : (
          <p key={i} className="run-chat-result run-chat-result--stopped">
            <span className="run-chat-result-dot" aria-hidden="true" />
            {agentName} stopped{b.seconds !== undefined ? ` after ${b.seconds}s` : ''}
            {b.reason && <span className="run-chat-result-reason">{b.reason}</span>}
          </p>
        );
      case 'verdict':
        return (
          <p key={i} className={`run-chat-result run-chat-result--${verdictTone(b.verdict)}`}>
            <span className="run-chat-result-dot" aria-hidden="true" />
            <span className="run-chat-verdict">{b.verdict.replace(/_/g, ' ')}</span>
            {b.summary && <span className="run-chat-result-reason"><Text text={b.summary} /></span>}
          </p>
        );
      default:
        return null;
    }
  });

  return (
    <section className="run-chat" aria-label="Conversation with the agent">
      <div className="run-chat-head">
        <h3 className="card-page-section-title">Conversation</h3>
        <div className="run-chat-views" role="tablist" aria-label="Show the run as">
          {(['chat', 'terminal'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={`run-chat-view${view === v ? ' run-chat-view--on' : ''}`}
              onClick={() => { stick.current = true; setView(v); }}
            >
              {v === 'chat' ? 'Chat' : 'Terminal'}
            </button>
          ))}
        </div>
      </div>
      {view === 'terminal' && liveTerminal && running ? (
        // The live terminal: what the agent prints now, and where you can type to it.
        <div className="run-chat-live">
          <Suspense fallback={<p className="run-chat-empty">Opening the terminal…</p>}>
            <AgentTerminal sessionId={artifactId} interactive />
          </Suspense>
        </div>
      ) : (
      <div
        className={`run-chat-thread${view === 'terminal' ? ' run-chat-thread--terminal' : ''}`}
        ref={scroller}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX; }}
        aria-live="polite"
      >
        {view === 'terminal' ? <TerminalText items={items} /> : rendered}
        {open && (
          <p className="run-chat-working" role="status">
            <span className="run-chat-working-dots" aria-hidden="true"><i /><i /><i /></span>
            {agentName} is working
          </p>
        )}
        {items.length === 0 && running && <p className="run-chat-empty">This run does not report its steps here. Its terminal shows its output.</p>}
      </div>
      )}
    </section>
  );
}
