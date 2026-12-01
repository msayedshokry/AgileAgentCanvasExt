// ─── What a card's run changed in your checkout ─────────────────────────────
// A run in your checkout (not its own worktree, whose branch you review)
// edits your files directly. The extension snapshots the project before the
// run; this lists what the run changed, with Show (a diff against how the
// file was) and Undo all. The list comes from kanban:cardChanges.

import { useEffect, useState } from 'react';
import { vscode } from '../vscodeApi';
import './CardChanges.css';

interface Change {
  readonly file: string;
  readonly kind: 'added' | 'modified' | 'deleted';
}

/** The card's changes, asked for again whenever a run ends. */
function useCardChanges(artifactId: string, running: boolean): { changes: readonly Change[]; undoable: boolean; overlapped: boolean } {
  const [state, setState] = useState<{ changes: readonly Change[]; undoable: boolean; overlapped: boolean }>({ changes: [], undoable: false, overlapped: false });
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (m?.type === 'kanban:cardChanges' && m.artifactId === artifactId && Array.isArray(m.changes)) {
        setState({ changes: m.changes, undoable: m.undoable === true, overlapped: m.overlapped === true });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artifactId]);
  useEffect(() => {
    if (!running) vscode.postMessage({ type: 'kanban:getCardChanges', artifactId });
  }, [artifactId, running]);
  return state;
}

export function CardChanges({ artifactId, running }: { artifactId: string; running: boolean }) {
  const { changes, undoable, overlapped } = useCardChanges(artifactId, running);
  if (running || changes.length === 0) return null;
  return (
    <section className="card-changes" aria-label="Files the last run changed">
      <h3 className="card-page-section-title">Changed by the last run</h3>
      <ul className="card-changes-list">
        {changes.map((c) => (
          <li key={c.file} className="card-changes-row">
            <span className={`card-changes-kind card-changes-kind--${c.kind}`} aria-hidden="true">{c.kind === 'added' ? '+' : c.kind === 'deleted' ? '−' : '~'}</span>
            <span className="card-changes-file" title={c.file}>{c.file}</span>
            <span className="card-changes-what">{c.kind}</span>
            <button
              type="button"
              className="card-changes-show"
              onClick={() => vscode.postMessage({ type: 'kanban:showCardChange', artifactId, file: c.file })}
              aria-label={`Show the change to ${c.file}`}
            >
              Show
            </button>
          </li>
        ))}
      </ul>
      {overlapped && (
        <p className="card-changes-note">Another card's agent worked in your checkout at the same time, so this list may include its changes.</p>
      )}
      {undoable ? (
        <button type="button" className="agentic-btn agentic-btn--ghost card-changes-undo" onClick={() => vscode.postMessage({ type: 'kanban:undoCardChanges', artifactId })}>
          Undo all
        </button>
      ) : (
        <p className="card-changes-note">This project is too large to keep copies outside git, so these changes cannot be undone here.</p>
      )}
    </section>
  );
}
