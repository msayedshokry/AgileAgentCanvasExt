// The project's Definition of Done on a story's card page: one checkbox per
// item, required items marked. Ticking saves the story's confirmed ids
// (`dodConfirmed`); validation warns while required items are unconfirmed.
// Each item shows who confirmed it; items only a person may confirm say so.

import { useEffect, useState } from 'react';
import { vscode } from '../vscodeApi';

/** As sent by the extension in `kanban:definitionOfDone`. */
export interface DodItem {
  id: string;
  item: string;
  required: boolean;
  personOnly?: boolean;
}

/** "agent:Dev" → "Dev"; "you" → "you". */
export function confirmerLabel(by: string | undefined): string | undefined {
  if (!by) return undefined;
  return by.startsWith('agent:') ? by.slice('agent:'.length) || 'an agent' : by;
}

/** Validate the extension's message: keep well-formed items only. */
export function readDod(message: { items?: unknown }): DodItem[] {
  if (!Array.isArray(message.items)) return [];
  return message.items.filter((i): i is DodItem => !!i && typeof i === 'object'
    && typeof (i as DodItem).id === 'string' && typeof (i as DodItem).item === 'string')
    .map(i => ({ id: i.id, item: i.item, required: i.required === true, personOnly: (i as DodItem).personOnly === true }));
}

export function DodChecklist({ artifactId, items, confirmed, confirmedBy }: {
  artifactId: string; items: readonly DodItem[]; confirmed: readonly string[]; confirmedBy?: Readonly<Record<string, string>>;
}) {
  // Shown at once; the saved list comes back with the next update.
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(confirmed));
  useEffect(() => { setChecked(new Set(confirmed)); }, [confirmed]);
  if (items.length === 0) return null;

  const required = items.filter(i => i.required);
  const missing = required.filter(i => !checked.has(i.id)).length;
  const toggle = (id: string) => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id); else next.add(id);
    setChecked(next);
    // One change at a time: the extension merges it, so other confirmations are never overwritten.
    vscode.postMessage({ type: 'kanban:setDodConfirmed', artifactId, id, checked: next.has(id) });
  };

  return (
    <details className="card-side-checks card-side-dod" open={missing > 0}>
      <summary>
        <span className={`card-side-dot card-side-dot--${missing ? 'waiting' : 'done'}`} aria-hidden="true" />
        {missing
          ? `Definition of Done: ${missing} of ${required.length} required to confirm`
          : `Definition of Done: all ${required.length} required confirmed`}
      </summary>
      <ul>
        {items.map(i => (
          <li key={i.id}>
            <label className="card-side-dod-item">
              <input type="checkbox" checked={checked.has(i.id)} onChange={() => toggle(i.id)} />
              <span>{i.item}</span>
              {i.required && <span className="card-side-tag">required</span>}
              {i.personOnly && <span className="card-side-tag" title="Only a person may confirm this; agents' ticks are ignored">person</span>}
              {checked.has(i.id) && confirmerLabel(confirmedBy?.[i.id]) && (
                <span className="card-side-dod-by">by {confirmerLabel(confirmedBy?.[i.id])}</span>
              )}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}
