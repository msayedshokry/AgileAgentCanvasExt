// ─── A card's runs as a conversation ─────────────────────────────────────────
// Follow the agent on the card page instead of in a terminal: what it says,
// each step it takes, what it asks you, what you told it, and how each run
// ended. The thread comes from the extension (kanban:runThread*) and is read
// by run-transcript.ts. Agent text is shown as text, never as HTML.

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { vscode } from '../vscodeApi';
import { isRunOpen, toTranscript, type TranscriptItem } from '@ext-src/workflow/harness/run-transcript';
import { AnswerQuestions } from './RunInsights';
import './RunChat.css';

/** More steps than this in a row fold into one summary line. */
const FOLD_STEPS = 4;
/** Within this many pixels of the end, new messages keep the thread scrolled to the end. */
const STICK_PX = 64;

/** The card's thread, live while the page is open. */
export function useRunThread(artifactId: string): readonly TranscriptItem[] {
  const [lines, setLines] = useState<readonly string[]>([]);
  useEffect(() => {
    setLines([]);
    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (m?.artifactId !== artifactId || !Array.isArray(m.lines)) return;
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
  return useMemo(() => toTranscript(lines), [lines]);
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

function StepRow({ step }: { step: Tool }) {
  return (
    <li className={`run-chat-step${step.failed ? ' run-chat-step--failed' : ''}`}>
      <span className="run-chat-step-icon" aria-hidden="true">{step.failed ? '✗' : '›'}</span>
      <span className="run-chat-step-name">{step.name}</span>
      {step.detail && <span className="run-chat-step-detail">{step.detail}</span>}
      {step.failed && <span className="run-chat-step-why">{step.failed}</span>}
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
}

export function RunChat({ artifactId, items, running, answerInThread }: RunChatProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const blocks = useMemo(() => group(items), [items]);
  const open = running && isRunOpen(items);
  const lastAsk = items.map((i) => i.kind).lastIndexOf('ask');
  const agentName = [...items].reverse().find((i): i is Extract<TranscriptItem, { kind: 'run' }> => i.kind === 'run')?.harness ?? 'The agent';

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, open]);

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
      <h3 className="card-page-section-title">Conversation</h3>
      <div
        className="run-chat-thread"
        ref={scroller}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX; }}
        aria-live="polite"
      >
        {rendered}
        {open && (
          <p className="run-chat-working" role="status">
            <span className="run-chat-working-dots" aria-hidden="true"><i /><i /><i /></span>
            {agentName} is working
          </p>
        )}
        {items.length === 0 && running && <p className="run-chat-empty">This run does not report its steps here. Its terminal shows its output.</p>}
      </div>
    </section>
  );
}
