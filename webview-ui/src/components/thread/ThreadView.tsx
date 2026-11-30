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
import { act } from './thread-parts';
import { editLabel, inverseOf, MAX_UNDO, type UndoEntry } from './thread-undo';
import { vscode } from '../../vscodeApi';
import './thread.css';

interface ThreadViewProps {
  artifacts: Artifact[];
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
  const goingBack = useRef(false);
  useEffect(() => {
    const from = previous.current;
    previous.current = selectedId;
    if (from === selectedId) return;
    if (goingBack.current) {
      goingBack.current = false;
      return;
    }
    setStack(s => [...s, from].slice(-MAX_HISTORY));
  }, [selectedId]);
  const back = () => {
    if (stack.length === 0) return;
    goingBack.current = true;
    const to = stack[stack.length - 1];
    setStack(s => s.slice(0, -1));
    onSelect(to);
  };
  return { canGoBack: stack.length > 0, back };
}

function moveFocus(root: HTMLElement, step: 1 | -1) {
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => !el.hasAttribute('disabled'));
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (step === 1 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, at + step));
  items[next].focus();
}

export function ThreadView({ artifacts, selectedId, onSelect, onOpenDetail, onUpdate, agentStatuses, attention, onOpenSearch }: ThreadViewProps) {
  const thread = useMemo(() => (selectedId ? buildThread(artifacts, selectedId) : null), [artifacts, selectedId]);
  const [filter, setFilter] = useState<HomeFilter>({});
  const home = useMemo(() => (thread ? null : buildFilteredHome(artifacts, filter)), [thread, artifacts, filter]);
  const artifact = thread ? artifacts.find(a => a.id === thread.card.id) : undefined;
  const { canGoBack, back } = useHistory(selectedId, onSelect);
  const root = useRef<HTMLDivElement>(null);
  // Undo for edits made here (newest last). Undoing an edit is not itself recorded.
  const [undos, setUndos] = useState<UndoEntry[]>([]);
  const recordUndo = (entry: UndoEntry) => setUndos(u => [...u, entry].slice(-MAX_UNDO));
  const edit = onUpdate && ((id: string, updates: Partial<Artifact>) => {
    const card = artifacts.find(a => a.id === id);
    if (card) {
      const inverse = inverseOf(card, updates);
      recordUndo({ label: editLabel(card, updates), undo: () => onUpdate(id, inverse) });
    }
    onUpdate(id, updates);
  });
  const undo = () => {
    const last = undos[undos.length - 1];
    if (!last) return;
    setUndos(u => u.slice(0, -1));
    last.undo();
  };
  // Take keyboard focus when the view opens, so ↑/↓, S and O work at once.
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    const field = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (!field && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && undos.length) {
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
      if (e.key === 's' || e.key === 'S') { if (thread.nextUp) act(thread.card.id, 'next-up'); return !!thread.nextUp; }
      if (e.key === 'o' || e.key === 'O') { onOpenDetail(thread.card.id); return true; }
      return false;
    })();
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  };

  return (
    <div className="thread-view" ref={root} tabIndex={-1} onKeyDown={onKeyDown}>
      {thread && artifact
        ? <ThreadCard t={thread} artifact={artifact} artifacts={artifacts} agentStatus={agentStatuses?.get(thread.card.id)} attention={attention?.get(thread.card.id)}
            canGoBack={canGoBack} onBack={back} onSelect={onSelect} onOpenDetail={onOpenDetail} onUpdate={edit}
            onRecordUndo={recordUndo} lastUndo={undos[undos.length - 1]} onUndo={undo} />
        : home && <ThreadHome h={home} onSelect={id => onSelect(id)} artifacts={artifacts} agentStatuses={agentStatuses}
            filter={filter} onFilter={setFilter} />}
      <p className="thread-keys" aria-hidden="true">
        <kbd>↑</kbd><kbd>↓</kbd> move · <kbd>⌫</kbd> back · <kbd>S</kbd> start · <kbd>O</kbd> open card · <kbd>Esc</kbd> project · <kbd>/</kbd> find a card · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo
      </p>
    </div>
  );
}
