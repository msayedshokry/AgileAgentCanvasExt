/**
 * Thread view: one card's story in a single column — where it sits, why it
 * exists, what it's made of, what it depends on, proof that it works, what
 * needs attention and what to do next. With nothing selected it shows the
 * project home: the vision, epics with progress, top gaps and next steps.
 * Every name re-centres the thread on that card; chips act (pick lists,
 * open files, start the step) through the extension.
 */
import type React from 'react';
import { useMemo } from 'react';
import type { Artifact } from '../../types';
import { Icon, ARTIFACT_TYPE_ICON } from '../Icon';
import { TYPE_LABELS } from '../ArtifactCard';
import { vscode } from '../../vscodeApi';
import { buildHome, buildThread, type CardThread, type ProjectHome, type Progress, type ThreadRef } from './thread-model';
import './thread.css';

interface ThreadViewProps {
  artifacts: Artifact[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
}

type Signal = 'tests' | 'code' | 'ux' | 'next-up' | 'source';
const act = (id: string, signal: Signal) => vscode.postMessage({ type: 'cardSignal', id, signal });

const KIND_LABEL: Record<ThreadRef['kind'], string> = { done: 'Done', active: 'In progress', blocked: 'Blocked', open: 'Not started' };

function RefButton({ r, onSelect }: { r: ThreadRef; onSelect: (id: string) => void }) {
  return (
    <button type="button" className="thread-ref" onClick={() => onSelect(r.id)} title={`${r.id} — ${KIND_LABEL[r.kind]}`}>
      <span className={`thread-dot is-${r.kind}`} aria-hidden="true" />
      <span className="thread-ref-id">{r.id}</span>
      <span className="thread-ref-title">{r.title}</span>
      <span className="sr-only">, {KIND_LABEL[r.kind]}</span>
    </button>
  );
}

function RefList({ title, refs, onSelect, empty }: { title: string; refs: ThreadRef[]; onSelect: (id: string) => void; empty?: string }) {
  if (refs.length === 0 && !empty) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">{title}</h3>
      {refs.length === 0 ? <p className="thread-muted">{empty}</p> : (
        <ul>{refs.map(r => <li key={r.id}><RefButton r={r} onSelect={onSelect} /></li>)}</ul>
      )}
    </section>
  );
}

function Bar({ p }: { p: Progress }) {
  return (
    <span className="thread-bar" aria-label={`${p.done} of ${p.total} ${p.unit} done`} title={`${p.done} of ${p.total} ${p.unit} done`}>
      <span className="thread-bar-fill" style={{ transform: `scaleX(${p.total ? p.done / p.total : 0})` }} />
    </span>
  );
}

function Tile({ icon, label, value, note, tone, onClick }: {
  icon: React.ComponentProps<typeof Icon>['name']; label: string; value: string; note?: string; tone?: 'danger' | 'ok'; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="thread-tile-label"><Icon name={icon} size={12} /> {label}</span>
      <span className="thread-tile-value">{value}</span>
      {note && <span className="thread-tile-note">{note}</span>}
    </>
  );
  const className = `thread-tile${tone ? ` is-${tone}` : ''}`;
  return onClick
    ? <button type="button" className={className} onClick={onClick}>{body}</button>
    : <div className={className}>{body}</div>;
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
  if (t.tests) {
    const { passed, failed, total } = t.tests;
    tiles.push(<Tile key="ts" icon="test-case" label="Tests" onClick={() => act(id, 'tests')}
      value={failed > 0 ? `${failed} failing` : `${passed} of ${total} passing`}
      note={failed > 0 ? t.tests.failing?.map(f => f.id).join(', ') : total > passed ? `${total - passed} not run` : 'all passing'}
      tone={failed > 0 ? 'danger' : passed === total ? 'ok' : undefined} />);
  }
  if (t.code) {
    tiles.push(<Tile key="cd" icon="code" label="Code" onClick={() => act(id, 'code')}
      value={`${t.code.files} file${t.code.files === 1 ? '' : 's'}`}
      note={t.code.commits ? `${t.code.commits} commit${t.code.commits === 1 ? '' : 's'}` : 'from the dev record'} />);
  }
  if (t.ux.length > 0) {
    tiles.push(<Tile key="ux" icon={ARTIFACT_TYPE_ICON["ux-design"] ?? "vision"} label="UX" onClick={() => act(id, 'ux')} value={t.ux.join(', ')} note="journeys and wireframes" />);
  }
  return tiles.length ? <div className="thread-tiles">{tiles}</div> : null;
}

function Attention({ t }: { t: CardThread }) {
  const id = t.card.id;
  const failing = t.tests?.failing ?? [];
  if (t.gaps.messages.length === 0 && failing.length === 0) return null;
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
        {t.gaps.messages.map((m, i) => (
          <li key={i}>
            <button type="button" className="thread-issue" onClick={() => act(id, 'source')} title="Open in the project file">
              <Icon name="risk" size={12} /> {m}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CardThreadView({ t, onSelect, onOpenDetail }: { t: CardThread; onSelect: (id: string | null) => void; onOpenDetail: (id: string) => void }) {
  const select = (id: string) => onSelect(id);
  return (
    <article className="thread-page" aria-label={`Thread for ${t.card.id}`}>
      <nav className="thread-path" aria-label="Where this card sits">
        <button type="button" className="thread-crumb" onClick={() => onSelect(null)}>Project</button>
        {t.path.map(r => (
          <span key={r.id} className="thread-crumb-wrap">
            <Icon name="chevron-right" size={10} />
            <button type="button" className="thread-crumb" onClick={() => select(r.id)} title={r.title}>{r.id}</button>
          </span>
        ))}
      </nav>

      <header className="thread-head">
        <div>
          <p className="thread-kicker"><Icon name={ARTIFACT_TYPE_ICON[t.card.type] || 'story'} size={12} /> {TYPE_LABELS[t.card.type] ?? t.card.type} · {t.card.id}</p>
          <h2 className="thread-title">{t.card.title}</h2>
          {t.why && <p className="thread-why">{t.why}</p>}
        </div>
        <span className={`thread-status is-${t.card.kind}`}>{KIND_LABEL[t.card.kind]}</span>
      </header>

      <ProofTiles t={t} />

      <div className="thread-columns">
        <RefList title="Made of" refs={t.children} onSelect={select} />
        <RefList title="Depends on" refs={t.dependsOn} onSelect={select} />
        <RefList title="Blocks" refs={t.blocks} onSelect={select} />
        <RefList title="Traces to" refs={t.tracesTo} onSelect={select} />
        <RefList title="Traced by" refs={t.tracedBy} onSelect={select} />
        <Attention t={t} />
      </div>

      <footer className="thread-foot">
        <p>
          {t.nextUp
            ? <><span className="thread-muted">Next up:</span> {t.nextUp.step} <span className="thread-muted">({t.nextUp.role})</span></>
            : <span className="thread-muted">Nothing waiting on this card in Next Up.</span>}
        </p>
        <div className="thread-actions">
          <button type="button" className="thread-btn" onClick={() => onOpenDetail(t.card.id)}>Open card</button>
          {t.nextUp && (
            <button type="button" className="thread-btn is-primary" onClick={() => act(t.card.id, 'next-up')}
              title={`Start "${t.nextUp.step}" for ${t.card.id}, as Next Up does (implement steps start a board run)`}>
              Start {t.nextUp.step}
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}

function HomeView({ h, onSelect }: { h: ProjectHome; onSelect: (id: string) => void }) {
  return (
    <article className="thread-page" aria-label="Project overview">
      <header className="thread-head">
        <div>
          <p className="thread-kicker">Project</p>
          <h2 className="thread-title">{h.title}</h2>
          {h.why && <p className="thread-why">{h.why}</p>}
        </div>
        <p className="thread-counts">
          <span><b>{h.counts.cards}</b> cards</span>
          <span><b>{h.counts.done}</b> done</span>
          <span className={h.counts.blocked ? 'is-blocked' : undefined}><b>{h.counts.blocked}</b> blocked</span>
        </p>
      </header>

      <div className="thread-columns">
        <section className="thread-list">
          <h3 className="thread-kicker">Next steps</h3>
          {h.nextUp.length === 0 ? <p className="thread-muted">Nothing waiting: every step of the process is clear.</p> : (
            <ul>{h.nextUp.map(n => (
              <li key={n.ref.id} className="thread-next">
                <RefButton r={n.ref} onSelect={onSelect} />
                <span className="thread-muted">{n.nextUp.step} · {n.nextUp.role}</span>
                <button type="button" className="thread-btn is-small" onClick={() => act(n.ref.id, 'next-up')}>Start</button>
              </li>
            ))}</ul>
          )}
        </section>

        <section className="thread-list">
          <h3 className="thread-kicker">Needs attention</h3>
          {h.gaps.length === 0 ? <p className="thread-muted">No validation gaps or failing tests.</p> : (
            <ul>{h.gaps.map(g => (
              <li key={g.ref.id}>
                <RefButton r={g.ref} onSelect={onSelect} />
                <p className={`thread-gap-note${g.errors || g.failingTests ? ' is-error' : ''}`}>{g.first}</p>
              </li>
            ))}</ul>
          )}
        </section>

        <section className="thread-list thread-epics">
          <h3 className="thread-kicker">Epics</h3>
          {h.epics.length === 0 ? <p className="thread-muted">No epics yet.</p> : (
            <ul>{h.epics.map(e => (
              <li key={e.ref.id} className="thread-epic">
                <RefButton r={e.ref} onSelect={onSelect} />
                {e.progress && <><Bar p={e.progress} /><span className="thread-muted">{e.progress.done}/{e.progress.total}</span></>}
              </li>
            ))}</ul>
          )}
        </section>
      </div>
    </article>
  );
}

export function ThreadView({ artifacts, selectedId, onSelect, onOpenDetail }: ThreadViewProps) {
  const thread = useMemo(() => (selectedId ? buildThread(artifacts, selectedId) : null), [artifacts, selectedId]);
  const home = useMemo(() => (thread ? null : buildHome(artifacts)), [thread, artifacts]);
  return (
    <div className="thread-view">
      {thread
        ? <CardThreadView t={thread} onSelect={onSelect} onOpenDetail={onOpenDetail} />
        : home && <HomeView h={home} onSelect={id => onSelect(id)} />}
    </div>
  );
}
