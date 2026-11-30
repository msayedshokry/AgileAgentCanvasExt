/**
 * One node of the mind map: a compact card plus the fold toggle on its
 * right edge, a progress bar for parents with work items underneath, a
 * validation badge, a chip naming the other requirements an epic traces to,
 * and the same hover actions as lane cards (details, docs, refine, elicit).
 * The card is an ARIA treeitem; the canvas is the tree.
 */
import React, { useState } from 'react';
import type { Artifact } from '../types';
import type { MindmapNodeInfo } from './mindmap-layout';
import { Icon, ARTIFACT_TYPE_ICON } from './Icon';
import { STATUS_BADGES, TYPE_LABELS } from './ArtifactCard';
import { vscode } from '../vscodeApi';
import { MindmapCardFooter } from './MindmapCardFooter';

export interface MindmapCardProps {
  artifact: Artifact;
  info?: MindmapNodeInfo;
  isSelected: boolean;
  isDimmed: boolean;
  isSearchMatch: boolean;
  isFlashing: boolean;
  /** Part of the hovered card's branch (ancestors + descendants). */
  inBranch: boolean;
  childPlanId?: string;
  onSelect: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onUpdate: (id: string, updates: Partial<Artifact>) => void;
  onShowPlan?: (planId: string) => void;
  onRefineWithAI?: (artifact: Artifact) => void;
  onElicit?: (artifact: Artifact) => void;
  /** Show the card in the thread view. */
  onShowThread?: (id: string) => void;
  onToggleFold: (id: string) => void;
  onHover: (id: string | null) => void;
  /** Part of the Ctrl/Cmd-click multi-selection. */
  isPicked?: boolean;
  /** Ctrl/Cmd-click: add to or remove from the multi-selection. */
  onTogglePick?: (id: string) => void;
  /** A story dropped on an epic, or an epic on a requirement: move it (and any picked cards of its type). */
  onDropCard?: (targetId: string, draggedId: string) => void;
}

/** Drag payload types: which card types can be moved, and what each can be dropped on. */
const DRAG_TYPE: Partial<Record<Artifact['type'], string>> = {
  story: 'application/x-aac-story',
  epic: 'application/x-aac-epic',
};
const ACCEPTS: Partial<Record<Artifact['type'], string>> = {
  epic: DRAG_TYPE.story,
  requirement: DRAG_TYPE.epic,
};

/** Ask the extension to write documentation for a card (same payload as lane cards). */
export function startDocumentation(artifact: Artifact): void {
  vscode.postMessage({
    type: 'startDocumentation',
    artifact: {
      id: artifact.id, type: artifact.type, title: artifact.title,
      description: artifact.description, status: artifact.status, metadata: artifact.metadata,
    },
  });
}

/** DOM id of a node, referenced by the tree's aria-activedescendant. */
export const mindmapNodeDomId = (id: string) => `mm-node-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;

export { otherTracedRequirements } from './MindmapCardFooter';

function FoldToggle({ id, info, onToggleFold }: { id: string; info: MindmapNodeInfo; onToggleFold: (id: string) => void }) {
  const hidden = info.descendantCount;
  const label = info.collapsed ? `Show ${hidden} hidden card${hidden === 1 ? '' : 's'}` : 'Fold children';
  return (
    <button
      type="button"
      className={`mindmap-fold-toggle${info.collapsed ? ' is-folded' : ''}`}
      aria-label={label}
      aria-expanded={!info.collapsed}
      title={label}
      tabIndex={-1}
      onClick={e => { e.stopPropagation(); onToggleFold(id); }}
      onDoubleClick={e => e.stopPropagation()}
    >
      {info.collapsed ? `+${hidden}` : '−'}
    </button>
  );
}

function CardActions({ artifact, onOpenDetail, onRefineWithAI, onElicit, onShowThread }: Pick<MindmapCardProps, 'artifact' | 'onOpenDetail' | 'onRefineWithAI' | 'onElicit' | 'onShowThread'>) {
  const act = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); e.preventDefault(); fn(); };
  const startDocs = () => startDocumentation(artifact);
  return (
    <span className="artifact-header-actions">
      <button type="button" className="card-info-btn" tabIndex={-1} title="View details" aria-label="View details" onClick={act(() => onOpenDetail(artifact.id))}>
        <Icon name="info" size={12} />
      </button>
      {onShowThread && (
        <button type="button" className="card-thread-btn" tabIndex={-1} title="Show thread" aria-label="Show thread" onClick={act(() => onShowThread(artifact.id))}>
          <Icon name="workflow" size={12} />
        </button>
      )}
      <button type="button" className="card-docs-btn" tabIndex={-1} title="Write documentation" aria-label="Write documentation" onClick={act(startDocs)}>
        <Icon name="docs" size={12} />
      </button>
      {artifact.type !== 'visual-plan' && onRefineWithAI && (
        <button type="button" className="card-ai-btn" tabIndex={-1} title="Refine with AI" aria-label="Refine with AI" onClick={act(() => onRefineWithAI(artifact))}>
          <Icon name="sparkle" size={12} />
        </button>
      )}
      {artifact.type !== 'visual-plan' && onElicit && (
        <button type="button" className="card-elicit-btn" tabIndex={-1} title="Elicit with method" aria-label="Elicit with method" onClick={act(() => onElicit(artifact))}>
          <Icon name="crystal-ball" size={12} />
        </button>
      )}
    </span>
  );
}

function CardTitle({ artifact, isSelected, onUpdate }: Pick<MindmapCardProps, 'artifact' | 'isSelected' | 'onUpdate'>) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(artifact.title);
  const save = () => {
    const next = draft.trim();
    if (next && next !== artifact.title) onUpdate(artifact.id, { title: next });
    setEditing(false);
  };
  if (editing) {
    return (
      <div className="artifact-title">
        <input
          type="text"
          aria-label="Card title"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={save}
          onClick={e => e.stopPropagation()}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') { setDraft(artifact.title); setEditing(false); }
          }}
          autoFocus
        />
      </div>
    );
  }
  return (
    <div
      className="artifact-title"
      onClick={e => {
        if (!isSelected) return; // first click selects; a click on the selected card's title edits
        e.stopPropagation();
        setDraft(artifact.title);
        setEditing(true);
      }}
    >
      <h3 title={isSelected ? 'Click to edit title' : artifact.title}>{artifact.title}</h3>
    </div>
  );
}

export const MindmapCard = React.memo(function MindmapCard(props: MindmapCardProps) {
  const {
    artifact, info, isSelected, isDimmed, isSearchMatch, isFlashing, inBranch, childPlanId,
    onSelect, onOpenDetail, onUpdate, onShowPlan, onRefineWithAI, onElicit, onShowThread, onToggleFold, onHover,
    isPicked, onTogglePick, onDropCard,
  } = props;
  const [dropReady, setDropReady] = useState(false);
  const dragType = onDropCard ? DRAG_TYPE[artifact.type] : undefined;
  const acceptType = onDropCard ? ACCEPTS[artifact.type] : undefined;
  const status = STATUS_BADGES[artifact.status] ?? { label: artifact.status || 'Unknown', className: 'status-draft' };
  const hasChildren = !!info && info.childIds.length > 0;

  const handleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && onTogglePick) {
      onTogglePick(artifact.id);
      return;
    }
    if (artifact.type === 'visual-plan' && onShowPlan) onShowPlan(artifact.id);
    else onSelect(artifact.id);
  };

  const classes = [
    'artifact-card', 'compact', 'mindmap-card', artifact.type, `status-tint-${artifact.status}`,
    isSelected && 'selected', isFlashing && 'flashing', isDimmed && 'dimmed',
    isSearchMatch && 'search-match', inBranch && 'in-branch', isPicked && 'picked', dropReady && 'drop-ready',
  ].filter(Boolean).join(' ');

  const dragProps = dragType ? {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(dragType, artifact.id);
      e.dataTransfer.effectAllowed = 'move';
    },
  } : {};
  const dropProps = acceptType ? {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(acceptType)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropReady(true);
    },
    onDragLeave: () => setDropReady(false),
    onDrop: (e: React.DragEvent) => {
      setDropReady(false);
      const draggedId = e.dataTransfer.getData(acceptType);
      if (!draggedId) return;
      e.preventDefault();
      onDropCard!(artifact.id, draggedId);
    },
  } : {};

  return (
    <div
      id={mindmapNodeDomId(artifact.id)}
      role="treeitem"
      aria-level={info?.depth}
      aria-posinset={info?.posInSet}
      aria-setsize={info?.setSize}
      aria-selected={isSelected}
      aria-expanded={hasChildren ? !info!.collapsed : undefined}
      className={classes}
      data-id={artifact.id}
      style={{
        left: artifact.position.x,
        top: artifact.position.y,
        width: artifact.size.width,
        height: artifact.size.height,
      }}
      onClick={handleClick}
      onDoubleClick={e => { e.stopPropagation(); onOpenDetail(artifact.id); }}
      onMouseEnter={() => onHover(artifact.id)}
      onMouseLeave={() => onHover(null)}
      {...dragProps}
      {...dropProps}
    >
      <div className="artifact-header">
        <span className="artifact-icon"><Icon name={ARTIFACT_TYPE_ICON[artifact.type] || 'story'} size={12} /></span>
        <span className="artifact-id" title={artifact.id}>{artifact.id}</span>
        <span className="artifact-type">{TYPE_LABELS[artifact.type] ?? artifact.type}</span>
        <span className={`artifact-status ${status.className}`} title={status.label}>{status.label}</span>
        {childPlanId && <span className="has-plan-chip" title="This card has an attached visual plan">Plan</span>}
        <CardActions artifact={artifact} onOpenDetail={onOpenDetail} onRefineWithAI={onRefineWithAI} onElicit={onElicit} onShowThread={onShowThread} />
      </div>
      <CardTitle artifact={artifact} isSelected={isSelected} onUpdate={onUpdate} />
      <MindmapCardFooter artifact={artifact} info={info} />
      {hasChildren && <FoldToggle id={artifact.id} info={info!} onToggleFold={onToggleFold} />}
    </div>
  );
});
