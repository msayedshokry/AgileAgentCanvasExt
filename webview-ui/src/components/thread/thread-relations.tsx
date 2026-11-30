/**
 * The thread's relation lists. A story's own "Depends on" (blockedBy) and
 * "Traces to" (requirementRefs) entries can be removed and added in place;
 * epics and stories can get a new child (story, test case).
 */
import type { Artifact, StoryMetadata } from '../../types';
import { Icon } from '../Icon';
import { vscode } from '../../vscodeApi';
import type { CardThread, ThreadRef } from './thread-model';
import { Expandable, RefButton } from './thread-parts';

const LIST_LIMIT = 8;

interface EditableListProps {
  title: string;
  refs: ThreadRef[];
  /** Ids this list may remove (the card's own field); others are shown read-only. */
  removable: readonly string[];
  /** Cards that can be added. */
  candidates: Artifact[];
  addLabel: string;
  onSelect: (id: string) => void;
  onChange?: (next: string[]) => void;
}

export function EditableRefList({ title, refs, removable, candidates, addLabel, onSelect, onChange }: EditableListProps) {
  const shown = new Set(refs.map(r => r.id));
  const options = candidates.filter(c => !shown.has(c.id));
  if (refs.length === 0 && (!onChange || options.length === 0)) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">{title}</h3>
      {refs.length > 0 && (
        <Expandable items={refs} limit={LIST_LIMIT} what="cards" render={r => (
          <li key={r.id} className="thread-editable">
            <RefButton r={r} onSelect={onSelect} />
            {onChange && removable.includes(r.id) && (
              <button type="button" className="thread-remove" aria-label={`Remove ${r.id} from ${title}`} title={`Remove ${r.id}`}
                onClick={() => onChange(removable.filter(id => id !== r.id))}>
                <Icon name="close" size={10} />
              </button>
            )}
          </li>
        )} />
      )}
      {onChange && options.length > 0 && (
        <label className="thread-add">
          <span className="sr-only">{addLabel}</span>
          <select value="" onChange={e => e.target.value && onChange([...removable, e.target.value])}>
            <option value="">+ {addLabel}…</option>
            {options.map(c => <option key={c.id} value={c.id}>{c.id} — {c.title}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}

/** What child card a card can get from the thread (stories add test cases under Test cases). */
const CHILD_OF: Partial<Record<Artifact['type'], { type: string; label: string }>> = {
  epic: { type: 'story', label: 'Add story' },
};

export const addChild = (artifactType: string, parentId: string): void =>
  vscode.postMessage({ type: 'addArtifact', artifactType, parentId });

export function Relations({ t, artifact, artifacts, onSelect, onUpdate }: {
  t: CardThread; artifact: Artifact; artifacts: Artifact[];
  onSelect: (id: string) => void; onUpdate?: (id: string, updates: Partial<Artifact>) => void;
}) {
  const meta = (artifact.metadata ?? {}) as StoryMetadata & { dependencies?: Record<string, unknown>; requirementRefs?: string[] };
  const edit = t.editable && onUpdate;
  // Only the changed field (the card's metadata also carries computed fields).
  const setBlockedBy = (next: string[]) => onUpdate?.(artifact.id, { metadata: { dependencies: { ...(meta.dependencies ?? {}), blockedBy: next } } as Artifact['metadata'] });
  const setRefs = (next: string[]) => onUpdate?.(artifact.id, { metadata: { requirementRefs: next } as Artifact['metadata'] });
  const child = CHILD_OF[artifact.type];
  return (
    <>
      {(t.children.length > 0 || child) && (
        <section className="thread-list">
          <h3 className="thread-kicker">Made of</h3>
          {t.children.length > 0
            ? <Expandable items={t.children} limit={LIST_LIMIT} what="cards" render={r => <li key={r.id}><RefButton r={r} onSelect={onSelect} /></li>} />
            : <p className="thread-muted">Nothing under this card yet.</p>}
          {child && (
            <button type="button" className="thread-more" onClick={() => addChild(child.type, artifact.id)}>+ {child.label}</button>
          )}
        </section>
      )}
      <EditableRefList title="Depends on" refs={t.dependsOn} removable={t.editable?.blockedBy ?? []}
        candidates={artifacts.filter(a => a.type === 'story' && a.id !== artifact.id)} addLabel="Add a story it depends on"
        onSelect={onSelect} onChange={edit ? setBlockedBy : undefined} />
      <EditableRefList title="Blocks" refs={t.blocks} removable={[]} candidates={[]} addLabel="" onSelect={onSelect} />
      <EditableRefList title="Traces to" refs={t.tracesTo} removable={t.editable?.requirementRefs ?? []}
        candidates={artifacts.filter(a => a.type === 'requirement')} addLabel="Add a requirement it implements"
        onSelect={onSelect} onChange={edit ? setRefs : undefined} />
      <EditableRefList title="Traced by" refs={t.tracedBy} removable={[]} candidates={[]} addLabel="" onSelect={onSelect} />
    </>
  );
}
