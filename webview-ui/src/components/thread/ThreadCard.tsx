/**
 * One card's thread: where it sits, why it exists, proof that it works,
 * checklists you can tick in place, what it's tied to, what needs attention,
 * a live agent run and the next step.
 */
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import type { Artifact, ArtifactStatus, StoryMetadata } from '../../types';
import { ARTIFACT_STATUS_OPTIONS } from '../../types';
import { Icon, ARTIFACT_TYPE_ICON } from '../Icon';
import { TYPE_LABELS } from '../ArtifactCard';
import { vscode } from '../../vscodeApi';
import type { CardThread } from './thread-model';
import { act, Checklist, KIND_LABEL, Tile } from './thread-parts';
import { Relations } from './thread-relations';
import { Evidence } from './thread-evidence';
import { threadMarkdown } from './thread-export';
import type { ThreadAttention } from './thread-attention';
import type { UndoEntry } from './thread-undo';
import html2canvas from 'html2canvas';
import { inlineCaptureStyles } from '../../utils/capture-styles';

export interface ThreadCardProps {
  t: CardThread;
  artifact: Artifact;
  /** Every card, for adding dependencies and trace links. */
  artifacts: Artifact[];
  agentStatus?: string;
  /** What waits on you for this card (board inbox). */
  attention?: ThreadAttention;
  canGoBack: boolean;
  onBack: () => void;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  onUpdate?: (id: string, updates: Partial<Artifact>) => void;
  /** Record an edit made without onUpdate (Definition of Done ticks), so it can be undone. */
  onRecordUndo?: (entry: UndoEntry) => void;
  /** The latest edit that can be undone. */
  lastUndo?: UndoEntry;
  onUndo?: () => void;
  /** Why the last undo was refused. */
  undoNotice?: string | null;
}

const RUN_LABEL: Record<string, string> = {
  queued: 'Agent queued', running: 'Agent running', completed: 'Last agent run finished',
  failed: 'Last agent run failed', interrupted: 'Agent run interrupted',
};

function testsTile(t: CardThread, id: string): React.ReactNode {
  if (!t.tests) return null;
  const { passed, failed, total, flaky = [], stale = [] } = t.tests;
  const quarantined = t.testCases.filter(tc => tc.quarantined).length;
  const flags = [flaky.length && `${flaky.length} flaky`, stale.length && `${stale.length} stale`, quarantined && `${quarantined} quarantined`].filter(Boolean).join(' · ');
  const base = failed > 0 ? t.tests.failing?.map(f => f.id).join(', ') : total > passed ? `${total - passed} not run` : 'all passing';
  return (
    <Tile key="ts" icon="test-case" label="Tests" onClick={() => act(id, 'tests')}
      value={failed > 0 ? `${failed} failing` : `${passed} of ${total} passing`}
      note={[base, flags].filter(Boolean).join(' · ')}
      tone={failed > 0 ? 'danger' : flags ? 'warn' : passed === total ? 'ok' : undefined} />
  );
}

function ProofTiles({ t }: { t: CardThread }) {
  const id = t.card.id;
  const tiles: React.ReactNode[] = [];
  if (t.acceptance) {
    tiles.push(<Tile key="ac" icon="test-case" label="Acceptance" value={`${t.acceptance.met} of ${t.acceptance.total}`} note="criteria verified"
      tone={t.acceptance.met === t.acceptance.total ? 'ok' : undefined} />);
  }
  if (t.progress) {
    tiles.push(<Tile key="pr" icon="story" label="Progress" value={`${t.progress.done} of ${t.progress.total}`} note={`${t.progress.unit} done`}
      tone={t.progress.done === t.progress.total ? 'ok' : undefined} />);
  } else if (t.tasks) {
    tiles.push(<Tile key="tk" icon="task" label="Tasks" value={`${t.tasks.done} of ${t.tasks.total}`} note="done" />);
  }
  tiles.push(testsTile(t, id));
  if (t.dod) {
    const required = t.dod.filter(d => d.required);
    const met = required.filter(d => d.confirmed).length;
    tiles.push(<Tile key="dod" icon="shield" label="Definition of Done" value={`${met} of ${required.length}`} note="required items confirmed"
      tone={met === required.length ? 'ok' : undefined} />);
  }
  if (t.code) {
    tiles.push(<Tile key="cd" icon="code" label="Code" onClick={() => act(id, 'code')}
      value={`${t.code.files} file${t.code.files === 1 ? '' : 's'}`}
      note={t.code.commits ? `${t.code.commits} commit${t.code.commits === 1 ? '' : 's'}` : 'from the dev record'} />);
  }
  if (t.ux.length > 0) {
    tiles.push(<Tile key="ux" icon={ARTIFACT_TYPE_ICON['ux-design'] ?? 'vision'} label="UX" onClick={() => act(id, 'ux')} value={t.ux.join(', ')} note="journeys and wireframes" />);
  }
  const shown = tiles.filter(Boolean);
  return shown.length ? <div className="thread-tiles">{shown}</div> : null;
}

/** Acceptance criteria, tasks and Definition of Done, ticked in place. */
function Checklists({ t, artifact, onUpdate, onRecordUndo }: Pick<ThreadCardProps, 't' | 'artifact' | 'onUpdate' | 'onRecordUndo'>) {
  const meta = (artifact.metadata ?? {}) as StoryMetadata;
  // Only the changed field: the card's metadata also carries computed fields (test cases, epic title) the story must not store.
  const saveMeta = (patch: Partial<StoryMetadata>) => onUpdate?.(artifact.id, { metadata: patch as Artifact['metadata'] });
  // Unticking puts back the status an item had before it was ticked here (e.g.
  // "implemented", "in-progress"), not a blanket draft / todo.
  const before = useRef(new Map<string, string | undefined>());
  const toggled = <T extends { status?: string; id?: string }>(list: T[], key: string, checked: boolean, done: string, undone: string, kind: string): T[] =>
    list.map((item, i) => {
      if (String(i) !== key) return item;
      // By the item's id when it has one: positions shift if the list changes underneath.
      const memo = `${kind}:${item.id ?? i}`;
      if (checked) before.current.set(memo, item.status);
      const status = checked ? done : (before.current.get(memo) ?? undone);
      return { ...item, status } as T;
    });
  const setCriterion = (key: string, checked: boolean) => saveMeta({
    acceptanceCriteria: toggled(meta.acceptanceCriteria ?? [], key, checked, 'verified', 'draft', 'ac'),
  } as Partial<StoryMetadata>);
  const setTask = (key: string, checked: boolean) => saveMeta({
    tasks: toggled(meta.tasks ?? [], key, checked, 'done', 'todo', 'task'),
  } as Partial<StoryMetadata>);
  // Shown ticked at once; the extension's copy replaces it when it arrives (or reverts it if the save failed).
  const [pendingDod, setPendingDod] = useState<ReadonlyMap<string, boolean>>(new Map());
  useEffect(() => setPendingDod(new Map()), [t.dod]);
  const setDod = (key: string, checked: boolean, record = true) => {
    setPendingDod(prev => new Map(prev).set(key, checked));
    vscode.postMessage({ type: 'kanban:setDodConfirmed', artifactId: artifact.id, id: key, checked });
    if (record) onRecordUndo?.({ cardId: artifact.id, label: `Definition of Done item of ${artifact.id}`, undo: () => setDod(key, !checked, false) });
  };
  const untested = t.criteria.filter(c => c.untested).length;
  return (
    <>
      <Checklist title="Acceptance criteria" onToggle={setCriterion}
        summary={untested ? `${untested} without a test` : undefined}
        items={t.criteria.map(c => {
          const draft = t.fixes.find(f => f.kind === 'draft-test' && f.ac === c.id);
          return {
            key: String(c.index), label: c.id, detail: c.text !== c.id ? c.text : undefined, checked: c.verified,
            badge: c.untested ? 'no test' : undefined,
            action: draft ? { label: 'Draft test', title: draft.title, onClick: () => applyFix(artifact.id, draft) } : undefined,
          };
        })} />
      <Checklist title="Tasks" onToggle={setTask}
        items={t.taskList.map(task => ({ key: String(task.index), label: task.id, detail: task.text, checked: task.done }))} />
      <Checklist title="Definition of Done" onToggle={setDod}
        items={(t.dod ?? []).map(d => ({ key: d.id, detail: d.item, checked: pendingDod.get(d.id) ?? d.confirmed, badge: d.required ? undefined : 'optional' }))} />
    </>
  );
}

function copyThread(t: CardThread) {
  vscode.postMessage({ type: 'copyText', text: threadMarkdown(t), label: `Copied the thread of ${t.card.id} as Markdown.` });
}

/** The page as a PNG, saved by the extension like a canvas screenshot. */
async function exportImage(from: HTMLElement) {
  const page = from.closest('.thread-page') as HTMLElement | null;
  if (!page) return;
  const bg = getComputedStyle(document.body).getPropertyValue('--vscode-editor-background').trim() || '#1e1e1e';
  try {
    const canvas = await html2canvas(page, {
      backgroundColor: bg, scale: 2, logging: false,
      // The clone can't load the stylesheet, and color-mix() computes to color(srgb …): inline both.
      onclone: (_doc, clone) => {
        inlineCaptureStyles(page, clone);
        // An image to share: no pickers, buttons or undo; the status as text.
        clone.querySelectorAll('.thread-add, .thread-actions, .thread-undo, .thread-remove, .thread-back, .thread-more').forEach(e => e.remove());
        clone.querySelectorAll('select').forEach(sel => {
          const text = clone.ownerDocument.createElement('span');
          text.textContent = sel.value;
          sel.replaceWith(text);
        });
      },
    });
    vscode.postMessage({ type: 'canvasScreenshot', dataUrl: canvas.toDataURL('image/png', 1.0), format: 'png' });
  } catch (err) {
    vscode.postMessage({ type: 'canvasScreenshotError', message: `Could not capture the thread: ${err instanceof Error ? err.message : String(err)}` });
  }
}

function applyFix(id: string, fix: CardThread['fixes'][number]) {
  vscode.postMessage({ type: 'applyCardFix', id, message: fix.message, kind: fix.kind });
}

function Attention({ t }: { t: CardThread }) {
  const id = t.card.id;
  const failing = t.tests?.failing ?? [];
  if (t.gaps.messages.length === 0 && failing.length === 0 && t.suspect.length === 0) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">Needs attention</h3>
      <ul>
        {failing.map(f => (
          <li key={f.id}>
            <button type="button" className="thread-issue is-error" onClick={() => act(id, 'tests')}>
              <Icon name="test-case" size={12} /> {f.id} fails{f.title ? `: ${f.title}` : ''}
            </button>
          </li>
        ))}
        {t.suspect.length > 0 && (
          <li className="thread-gap">
            <button type="button" className="thread-issue" onClick={() => act(id, 'suspect')} title="Confirm the links that still fit the new text">
              <Icon name="risk" size={12} /> Changed since this card was checked: {t.suspect.join(', ')}
            </button>
            <button type="button" className="thread-btn is-small" onClick={() => act(id, 'suspect')}>Confirm</button>
          </li>
        )}
        {t.gaps.messages.map((m, i) => {
          const fix = t.fixes.find(f => f.message === m);
          return (
            <li key={i} className="thread-gap">
              <button type="button" className="thread-issue" onClick={() => act(id, 'source')} title="Open in the project file">
                <Icon name="risk" size={12} /> {m}
              </button>
              {fix && (
                <button type="button" className="thread-btn is-small" onClick={() => applyFix(id, fix)} title={fix.title}>
                  {fix.kind === 'draft-test' ? 'Draft test' : 'Fix'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StatusControl({ artifact, onUpdate }: Pick<ThreadCardProps, 'artifact' | 'onUpdate'>) {
  if (!onUpdate) return null;
  const options = ARTIFACT_STATUS_OPTIONS.includes(artifact.status) ? ARTIFACT_STATUS_OPTIONS : [artifact.status, ...ARTIFACT_STATUS_OPTIONS];
  return (
    <label className="thread-status-select" title="Change the status">
      <span className="sr-only">Status</span>
      <select value={artifact.status} onChange={e => onUpdate(artifact.id, { status: e.target.value as ArtifactStatus })}>
        {options.map(s => <option key={s} value={s}>{s}</option>)}
      </select>
    </label>
  );
}

/** The card's title; click to rename it (Enter saves, Esc cancels). */
function Title({ t, artifact, onUpdate }: Pick<ThreadCardProps, 't' | 'artifact' | 'onUpdate'>) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(t.card.title);
  useEffect(() => setValue(t.card.title), [t.card.title]);
  if (!onUpdate) return <h2 className="thread-title">{t.card.title}</h2>;
  if (!editing) {
    return (
      <h2 className="thread-title">
        <button type="button" className="thread-title-btn" title="Rename" onClick={() => setEditing(true)}>{t.card.title}</button>
      </h2>
    );
  }
  const save = () => {
    const next = value.trim();
    setEditing(false);
    if (next && next !== t.card.title) onUpdate(artifact.id, { title: next });
    else setValue(t.card.title);
  };
  return (
    <input
      className="thread-title thread-title-input" aria-label="Title" value={value} autoFocus
      onChange={e => setValue(e.target.value)} onBlur={save}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); save(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setValue(t.card.title); setEditing(false); }
      }}
    />
  );
}

const SIGN_OFF_TYPES: ReadonlySet<string> = new Set(['story', 'requirement', 'nfr', 'additional-req']);

/** Who approved the card and when; outdated when its text changed since. Sign off (again) from here. */
function SignOff({ t }: { t: CardThread }) {
  if (!SIGN_OFF_TYPES.has(t.card.type)) return null;
  const s = t.signOff;
  const label = !s ? 'Not signed off' : s.outdated ? `Sign-off by ${s.by} is outdated: the text changed since` : `Signed off by ${s.by} · ${s.at.slice(0, 10)}`;
  return (
    <p className={`thread-signoff${s?.outdated ? ' is-outdated' : s ? ' is-signed' : ''}`}>
      <span>{label}</span>
      <button type="button" className="thread-more is-inline" onClick={() => act(t.card.id, 'sign-off')}>{s ? 'Sign off again' : 'Sign off'}</button>
    </p>
  );
}

function Header({ t, artifact, onUpdate }: Pick<ThreadCardProps, 't' | 'artifact' | 'onUpdate'>) {
  const [full, setFull] = useState(false);
  return (
    <header className="thread-head">
      <div>
        <p className="thread-kicker"><Icon name={ARTIFACT_TYPE_ICON[t.card.type] || 'story'} size={12} /> {TYPE_LABELS[t.card.type] ?? t.card.type} · {t.card.id}</p>
        <Title t={t} artifact={artifact} onUpdate={onUpdate} />
        {t.why && (
          <p className="thread-why">
            {full && t.whyFull ? t.whyFull : t.why}
            {t.whyFull && (
              <button type="button" className="thread-more is-inline" aria-expanded={full} onClick={() => setFull(v => !v)}>
                {full ? 'Less' : 'More'}
              </button>
            )}
          </p>
        )}
        <SignOff t={t} />
      </div>
      <div className={`thread-status is-${t.card.kind}`}>
        {onUpdate ? <StatusControl artifact={artifact} onUpdate={onUpdate} /> : KIND_LABEL[t.card.kind]}
      </div>
    </header>
  );
}

/**
 * The card's agent run: live state, what waits on you (questions, approval,
 * a stopped run) and, once it ended, the latest note it left.
 */
function RunBanner({ id, status, attention, lastNote }: { id: string; status?: string; attention?: ThreadAttention; lastNote?: CardThread['notes'][number] }) {
  const known = !!status && status !== 'idle' && !!RUN_LABEL[status];
  if (!known && !attention) return null;
  const live = status === 'running' || status === 'queued';
  const ended = status === 'completed' || status === 'failed' || status === 'interrupted';
  return (
    <div className={`thread-run is-${attention ? 'needs-you' : status}`} role="status">
      <div className="thread-run-row">
        <span className={`thread-run-dot${live ? ' is-live' : ''}`} aria-hidden="true" />
        <span className="thread-run-label">{attention ? attention.reason : RUN_LABEL[status!]}</span>
        {status === 'running' && (
          <button type="button" className="thread-btn is-small" onClick={() => vscode.postMessage({ type: 'kanban:jumpToTerminal', artifactId: id })}>Terminal</button>
        )}
        <button type="button" className="thread-btn is-small" onClick={() => act(id, 'board')}>{attention ? 'Answer on board' : 'See on board'}</button>
      </div>
      {attention && attention.details.length > 0 && (
        <ul className="thread-run-details">{attention.details.map((d, i) => <li key={i}>{d}</li>)}</ul>
      )}
      {!attention && ended && lastNote && (
        <p className="thread-run-note"><span className="thread-log-who">{lastNote.author}{lastNote.at && <> · {lastNote.at}</>}</span>{lastNote.text}</p>
      )}
    </div>
  );
}

function Path({ t, canGoBack, onBack, onSelect, lastUndo, onUndo, undoNotice }: Pick<ThreadCardProps, 't' | 'canGoBack' | 'onBack' | 'onSelect' | 'lastUndo' | 'onUndo' | 'undoNotice'>) {
  return (
    <nav className="thread-path" aria-label="Where this card sits">
      {canGoBack && (
        <button type="button" className="thread-crumb thread-back" onClick={onBack} title="Back (Backspace)">
          <Icon name="chevron-left" size={10} /> Back
        </button>
      )}
      <button type="button" className="thread-crumb" onClick={() => onSelect(null)}>Project</button>
      {t.path.map(r => (
        <span key={r.id} className="thread-crumb-wrap">
          <Icon name="chevron-right" size={10} />
          <button type="button" className="thread-crumb" onClick={() => onSelect(r.id)} title={r.title}>{r.id}</button>
        </span>
      ))}
      {lastUndo && onUndo && (
        <button type="button" className="thread-crumb thread-undo" onClick={onUndo} title={`Undo ${lastUndo.label} (Ctrl+Z)`}>
          Undo {lastUndo.label}
        </button>
      )}
      {undoNotice && <span className="thread-undo-notice" role="status">{undoNotice}</span>}
    </nav>
  );
}

export function ThreadCard({ t, artifact, artifacts, agentStatus, attention, canGoBack, onBack, onSelect, onOpenDetail, onUpdate, onRecordUndo, lastUndo, onUndo, undoNotice }: ThreadCardProps) {
  const select = (id: string) => onSelect(id);
  return (
    <article className="thread-page" aria-label={`Thread for ${t.card.id}`}>
      <Path t={t} canGoBack={canGoBack} onBack={onBack} onSelect={onSelect} lastUndo={lastUndo} onUndo={onUndo} undoNotice={undoNotice} />
      <Header t={t} artifact={artifact} onUpdate={onUpdate} />
      <RunBanner id={t.card.id} status={agentStatus} attention={attention} lastNote={t.notes[0]} />
      <ProofTiles t={t} />
      <div className="thread-columns">
        <Checklists key={artifact.id} t={t} artifact={artifact} onUpdate={onUpdate} onRecordUndo={onRecordUndo} />
      </div>
      <div className="thread-columns">
        <Relations t={t} artifact={artifact} artifacts={artifacts} onSelect={select} onUpdate={onUpdate} />
        <Evidence t={t} />
        <Attention t={t} />
      </div>
      <footer className="thread-foot">
        <p>
          {t.nextUp
            ? <><span className="thread-muted">Next up:</span> {t.nextUp.step} <span className="thread-muted">({t.nextUp.role})</span></>
            : <span className="thread-muted">Nothing waiting on this card in Next Up.</span>}
        </p>
        <div className="thread-actions">
          <button type="button" className="thread-btn" onClick={() => copyThread(t)} title="Copy this thread as Markdown, for a pull request or a ticket">Copy as Markdown</button>
          <button type="button" className="thread-btn" onClick={e => void exportImage(e.currentTarget)} title="Save this thread as an image">Export image</button>
          <button type="button" className="thread-btn" onClick={() => onOpenDetail(t.card.id)} title="Open card (O)">Open card</button>
          {t.nextUp && (
            <button type="button" className="thread-btn is-primary" onClick={() => act(t.card.id, 'next-up')}
              title={`Start "${t.nextUp.step}" for ${t.card.id} (S), as Next Up does (implement steps start a board run)`}>
              Start {t.nextUp.step}
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}
