/**
 * Thread view: one card's story in a single column — where it sits, why it
 * exists, proof that it works, checklists to tick, what it's tied to, what
 * needs attention, a live agent run and the next step. With nothing selected
 * it shows the project home. Every name re-centres the thread; Back returns
 * to the card you came from.
 *
 * It is its own tab (Plan · Thread · Agents). Keys (when focus is not in a
 * field): ↑/↓ move between links and controls, Backspace or Alt+← goes back,
 * S starts the next step, O opens the card, Esc returns to the project and
 * / searches for a card.
 */
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact } from '../../types';
import { buildFilteredHome, buildThread, type HomeFilter } from './thread-model';
import { ThreadCard } from './ThreadCard';
import { ThreadHome } from './ThreadHome';
import type { ThreadAttention } from './thread-attention';
import { editLabel, inverseOf, MAX_UNDO, stillAsEdited, type UndoEntry } from './thread-undo';
import { vscode } from '../../vscodeApi';
import './thread.css';

interface ThreadViewProps {
  artifacts: Artifact[];
  /** The project is still being read from disk, so a missing card may come back. */
  loading?: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  onUpdate?: (id: string, updates: Partial<Artifact>) => void;
  /** Live agent run status by card id. */
  agentStatuses?: ReadonlyMap<string, string>;
  /** What waits on you, by card (board inbox). */
  attention?: ReadonlyMap<string, ThreadAttention>;
  /** `/`: find a card to follow. */
  onOpenSearch?: () => void;
}

const MAX_HISTORY = 50;
const FOCUSABLE = 'button, select, input, [href]';

const HISTORY_KEY = 'threadHistory';

function savedHistory(): (string | null)[] {
  const saved = (vscode.getState() as Record<string, unknown> | undefined)?.[HISTORY_KEY];
  return Array.isArray(saved) ? saved.filter((x): x is string | null => x === null || typeof x === 'string').slice(-MAX_HISTORY) : [];
}

/** Cards visited before the current one (kept across reloads); going back doesn't add to it. */
function useHistory(selectedId: string | null, onSelect: (id: string | null) => void) {
  const [stack, setStack] = useState<(string | null)[]>(savedHistory);
  useEffect(() => {
    const current = (vscode.getState() as Record<string, unknown> | undefined) ?? {};
    vscode.setState({ ...current, [HISTORY_KEY]: stack });
  }, [stack]);
  const previous = useRef(selectedId);
  // Where Back is heading. The history is only popped once we get there: a
  // move can be refused (unsaved changes on the card page) and then the
  // history must stay as it was.
  const backTo = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const from = previous.current;
    previous.current = selectedId;
    if (from === selectedId) return;
    if (backTo.current !== undefined && backTo.current === selectedId) {
      backTo.current = undefined;
      setStack(s => s.slice(0, -1));
      return;
    }
    backTo.current = undefined;
    setStack(s => [...s, from].slice(-MAX_HISTORY));
  }, [selectedId]);
  const back = () => {
    if (stack.length === 0) return;
    const to = stack[stack.length - 1];
    backTo.current = to;
    // A move that is refused or deferred (unsaved card page) leaves backTo set: it pops
    // when the selection reaches `to` (now, or after Discard) and is cleared by any other move.
    onSelect(to);
  };
  // Any action inside the Thread after a Back that didn't happen ("Keep editing" on the
  // card page) forgets its target; the card page's dialog is outside the Thread, so
  // Discard still completes the Back.
  const forgetPendingBack = () => { if (backTo.current !== undefined && previous.current !== backTo.current) backTo.current = undefined; };
  return { canGoBack: stack.length > 0, back, forgetPendingBack };
}

function moveFocus(root: HTMLElement, step: 1 | -1) {
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => !el.hasAttribute('disabled'));
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (step === 1 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, at + step));
  items[next].focus();
}

export function ThreadView({ artifacts, loading = false, selectedId, onSelect, onOpenDetail, onUpdate, agentStatuses, attention, onOpenSearch }: ThreadViewProps) {
  const thread = useMemo(() => (selectedId ? buildThread(artifacts, selectedId) : null), [artifacts, selectedId]);
  const [filter, setFilter] = useState<HomeFilter>({});
  const home = useMemo(() => (thread ? null : buildFilteredHome(artifacts, filter)), [thread, artifacts, filter]);
  const artifact = thread ? artifacts.find(a => a.id === thread.card.id) : undefined;
  const { canGoBack, back, forgetPendingBack } = useHistory(selectedId, onSelect);
  const root = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  // Undo for edits made here (newest last), per card: Ctrl+Z on one card never
  // reaches another. Undoing an edit is not itself recorded.
  const [undos, setUndos] = useState<UndoEntry[]>([]);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  useEffect(() => setUndoNotice(null), [selectedId]);
  const recordUndo = (entry: UndoEntry) => setUndos(u => [...u, entry].slice(-MAX_UNDO));
  const edit = onUpdate && ((id: string, updates: Partial<Artifact>) => {
    const card = artifacts.find(a => a.id === id);
    if (card) {
      const inverse = inverseOf(card, updates);
      recordUndo({ cardId: selectedId ?? id, targetId: id, label: editLabel(card, updates), after: { ...updates }, undo: () => onUpdate(id, inverse) });
    }
    setUndoNotice(null);
    onUpdate(id, updates);
  });
  const cardUndos = undos.filter(u => u.cardId === selectedId);
  const lastUndo = cardUndos[cardUndos.length - 1];
  const undo = () => {
    if (!lastUndo) return;
    // The edit's own card: the open card, or another one it changed (a requirement's links live on stories).
    const target = artifacts.find(a => a.id === (lastUndo.targetId ?? lastUndo.cardId));
    const targetId = lastUndo.targetId ?? lastUndo.cardId;
    if (lastUndo.after && !target && loading) {
      // A reload is in flight: the card may come back, so keep the entry for later.
      setUndoNotice(`Can't undo ${lastUndo.label} right now: the project is still loading.`);
      return;
    }
    setUndos(u => u.filter(x => x !== lastUndo));
    if (lastUndo.after && !target) {
      // The project is loaded and the card isn't in it (deleted or renamed): the edit can't be undone.
      setUndoNotice(`Can't undo ${lastUndo.label}: ${targetId} no longer exists, so it was removed from undo.`);
      return;
    }
    if (target && lastUndo.after && !stillAsEdited(target, lastUndo.after)) {
      // Changed by something else since: it can never succeed. Drop it (and say so), so the next undo reaches older edits.
      setUndoNotice(`Can't undo ${lastUndo.label}: it changed since, so it was removed from undo.`);
      return;
    }
    setUndoNotice(null);
    lastUndo.undo();
  };
  // Take keyboard focus when the view opens, so ↑/↓, S and O work at once.
  // Take focus on mount, and again after a move that left it nowhere (e.g. Discard in the
  // unsaved-changes prompt, or a clicked link that unmounted), so the keys keep working.
  useEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost || !mounted.current) root.current?.focus({ preventScroll: true });
    mounted.current = true;
  }, [selectedId]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // Text you type into (or a select's own arrow keys) keeps its keys; a checkbox doesn't.
    const field = target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
      || (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'checkbox');
    if (!field && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && lastUndo) {
      e.preventDefault();
      e.stopPropagation();
      undo();
      return;
    }
    if (field || e.ctrlKey || e.metaKey) return;
    const handled = (() => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { moveFocus(root.current!, e.key === 'ArrowDown' ? 1 : -1); return true; }
      if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) { back(); return canGoBack; }
      if (e.key === '/' && onOpenSearch) { onOpenSearch(); return true; }
      if (e.key === 'Escape' && selectedId) { onSelect(null); return true; }
      if (!thread || e.altKey) return false;
      if (e.key === 's' || e.key === 'S') {
        // Go to Start rather than run it: an implement step launches an agent, too much for a stray key.
        const start = root.current?.querySelector<HTMLButtonElement>('.thread-actions .thread-btn.is-primary');
        start?.focus();
        start?.scrollIntoView({ block: 'nearest' });
        return !!start;
      }
      if (e.key === 'o' || e.key === 'O') { onOpenDetail(thread.card.id); return true; }
      return false;
    })();
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };

  return (
    <div className="thread-view" ref={root} tabIndex={-1} onKeyDown={onKeyDown}
      onPointerDownCapture={forgetPendingBack} onKeyDownCapture={forgetPendingBack}>
      {artifacts.length === 0 ? (
        <article className="thread-page" aria-label="No project">
          <header className="thread-head"><div>
            <p className="thread-kicker">Thread</p>
            <h2 className="thread-title">No project loaded yet</h2>
            <p className="thread-why">Open a project folder or create one from the <b>Plan</b> tab. The Thread then shows any card's story: where it comes from, what proves it and what is next.</p>
          </div></header>
        </article>
      ) : thread && artifact
        ? <ThreadCard t={thread} artifact={artifact} artifacts={artifacts} agentStatus={agentStatuses?.get(thread.card.id)} attention={attention?.get(thread.card.id)}
            canGoBack={canGoBack} onBack={back} onSelect={onSelect} onOpenDetail={onOpenDetail} onUpdate={edit}
            onRecordUndo={recordUndo} lastUndo={lastUndo} onUndo={undo} undoNotice={undoNotice} />
        : home && <ThreadHome h={home} onSelect={id => onSelect(id)} artifacts={artifacts} agentStatuses={agentStatuses}
            filter={filter} onFilter={setFilter}
            missing={selectedId && artifacts.length > 0 ? selectedId : undefined} />}
      {/* The card page shows its own notice; without one (card missing), Ctrl+Z still answers here. */}
      {!(thread && artifact) && undoNotice && <p className="thread-undo-notice" role="status">{undoNotice}</p>}
      <p className="thread-keys" aria-hidden="true">
        <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>⌫</kbd> back · <kbd>S</kbd> go to Start · <kbd>O</kbd> open card · <kbd>Esc</kbd> project · <kbd>/</kbd> find a card · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo
      </p>
    </div>
  );
}
