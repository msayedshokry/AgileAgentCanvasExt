// Next up in the process: the first steps the project's validation says are
// waiting (the same queue as the sidebar's Next Up view), under the Inbox's
// "needs you" list. Start runs the step: a ready story on the board, anything
// else in chat with its skill. Only id + step go back to the extension.

import { vscode } from '../vscodeApi';

/** As sent by the extension in `kanban:nextUp`. */
export interface NextUpItem {
  rank: number;
  gap: string;
  role: string;
  id: string;
  title: string;
  startable: boolean;
  boardRun: boolean;
}

export interface NextUpData {
  items: readonly NextUpItem[];
  total: number;
}

/** Validate the extension's message: drop anything that is not a well-formed item. */
export function readNextUp(message: { items?: unknown; total?: unknown }): NextUpData {
  const items = Array.isArray(message.items)
    ? message.items.filter((i): i is NextUpItem => !!i && typeof i === 'object'
      && typeof (i as NextUpItem).id === 'string' && typeof (i as NextUpItem).gap === 'string'
      && typeof (i as NextUpItem).rank === 'number')
    : [];
  const total = typeof message.total === 'number' && message.total >= items.length ? message.total : items.length;
  return { items, total };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function NextUpList({ data, onOpenCard }: { data: NextUpData; onOpenCard: (id: string) => void }) {
  if (data.items.length === 0) return null;
  const more = data.total - data.items.length;
  return (
    <section className="nextup" aria-label="Next up in the process">
      <h3 className="nextup-title">
        Next up in the process <span className="nextup-count">{data.total}</span>
      </h3>
      <ol className="nextup-list">
        {data.items.map((item) => (
          <li key={`${item.rank}-${item.gap}-${item.id}`} className="nextup-row">
            <span className="nextup-rank" aria-hidden="true">{item.rank}</span>
            <div className="nextup-text">
              <span className="nextup-step">{capitalize(item.gap)} <span className="nextup-role">· {item.role}</span></span>
              <span className="nextup-subject">
                {item.boardRun
                  ? <button type="button" className="nextup-id nextup-id--link" onClick={() => onOpenCard(item.id)}>{item.id}</button>
                  : <span className="nextup-id">{item.id}</span>}
                {item.title && <span className="nextup-name">{item.title}</span>}
              </span>
            </div>
            {item.startable && (
              <button
                type="button"
                className="inbox-btn nextup-start"
                title={item.boardRun ? `Run ${item.id} on the board` : `Open chat to ${item.gap} for ${item.id}`}
                onClick={() => vscode.postMessage({ type: 'kanban:nextUpStart', id: item.id, gap: item.gap })}
              >
                {item.boardRun ? 'Run' : 'Start'}
              </button>
            )}
          </li>
        ))}
      </ol>
      {more > 0 && <p className="nextup-more">{more} more in the Next Up view in the sidebar.</p>}
    </section>
  );
}
