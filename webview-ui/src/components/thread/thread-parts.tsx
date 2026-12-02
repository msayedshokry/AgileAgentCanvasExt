/**
 * Small building blocks shared by the thread's card page and project home:
 * card links, lists that show a few and expand, progress bars, proof tiles
 * and checklists.
 */
import type React from 'react';
import { useState } from 'react';
import { Icon } from '../Icon';
import { vscode } from '../../vscodeApi';
import type { Progress, ThreadRef } from './thread-model';

export type Signal = 'tests' | 'code' | 'ux' | 'next-up' | 'source' | 'board' | 'sign-off' | 'suspect' | 'run';
export const act = (id: string, signal: Signal): void => vscode.postMessage({ type: 'cardSignal', id, signal });
/** Open Show Traceability (the requirements matrix), on the gaps or failing filter when given. */
export const showTraceability = (filter?: 'gaps' | 'failing'): void => vscode.postMessage({ type: 'showTraceability', ...(filter ? { filter } : {}) });

export const KIND_LABEL: Record<ThreadRef['kind'], string> = { done: 'Done', active: 'In progress', blocked: 'Blocked', open: 'Not started' };

export function RefButton({ r, onSelect }: { r: ThreadRef; onSelect: (id: string) => void }) {
  return (
    <button type="button" className="thread-ref" onClick={() => onSelect(r.id)} title={`${r.id} — ${KIND_LABEL[r.kind]}`}>
      <span className={`thread-dot is-${r.kind}`} aria-hidden="true" />
      <span className="thread-ref-id">{r.id}</span>
      <span className="thread-ref-title">{r.title}</span>
      <span className="sr-only">, {KIND_LABEL[r.kind]}</span>
    </button>
  );
}

/** A list that shows `limit` items and a "Show all N" toggle for the rest. */
export function Expandable<T>({ items, limit, render, what }: {
  items: T[]; limit: number; render: (item: T) => React.ReactNode; what: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      <ul>{shown.map(render)}</ul>
      {items.length > limit && (
        <button type="button" className="thread-more" aria-expanded={all} onClick={() => setAll(v => !v)}>
          {all ? 'Show fewer' : `Show all ${items.length} ${what}`}
        </button>
      )}
    </>
  );
}

const LIST_LIMIT = 8;

export function RefList({ title, refs, onSelect }: { title: string; refs: ThreadRef[]; onSelect: (id: string) => void }) {
  if (refs.length === 0) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">{title}</h3>
      <Expandable items={refs} limit={LIST_LIMIT} what="cards"
        render={r => <li key={r.id}><RefButton r={r} onSelect={onSelect} /></li>} />
    </section>
  );
}

export function Bar({ p }: { p: Progress }) {
  return (
    <span className="thread-bar" aria-label={`${p.done} of ${p.total} ${p.unit} done`} title={`${p.done} of ${p.total} ${p.unit} done`}>
      <span className="thread-bar-fill" style={{ transform: `scaleX(${p.total ? p.done / p.total : 0})` }} />
    </span>
  );
}

export function Tile({ icon, label, value, note, tone, onClick }: {
  icon: React.ComponentProps<typeof Icon>['name']; label: string; value: string; note?: string; tone?: 'danger' | 'warn' | 'ok'; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="thread-tile-label"><Icon name={icon} size={12} /> {label}</span>
      <span className="thread-tile-value">{value}</span>
      {note && <span className="thread-tile-note" title={note}>{note}</span>}
    </>
  );
  const className = `thread-tile${tone ? ` is-${tone}` : ''}`;
  return onClick
    ? <button type="button" className={className} onClick={onClick}>{body}</button>
    : <div className={className}>{body}</div>;
}

/** `label` is a short id (shown in the mono id style), `detail` the text. */
export interface CheckItem {
  key: string; label?: string; detail?: string; checked: boolean; badge?: string;
  /** A button after the item, e.g. "Draft test". */
  action?: { label: string; title: string; onClick: () => void };
}

/** A titled checklist; ticking calls `onToggle` (the caller saves it). */
export function Checklist({ title, items, onToggle, summary }: {
  title: string; items: CheckItem[]; onToggle: (key: string, checked: boolean) => void; summary?: string;
}) {
  if (items.length === 0) return null;
  return (
    <section className="thread-list thread-checks">
      <h3 className="thread-kicker">{title}{summary && <span className="thread-kicker-note">{summary}</span>}</h3>
      <Expandable items={items} limit={LIST_LIMIT} what="items" render={it => (
        <li key={it.key}>
          <label className={`thread-check${it.checked ? ' is-checked' : ''}`}>
            <input type="checkbox" checked={it.checked} onChange={e => onToggle(it.key, e.target.checked)} />
            <span className="thread-check-label">
              {it.label && <b>{it.label}</b>}{it.label && it.detail && ' '}{it.detail}
              {it.badge && <span className="thread-badge">{it.badge}</span>}
            </span>
          </label>
          {it.action && (
            <button type="button" className="thread-more is-inline" title={it.action.title} onClick={it.action.onClick}>{it.action.label}</button>
          )}
        </li>
      )} />
    </section>
  );
}
