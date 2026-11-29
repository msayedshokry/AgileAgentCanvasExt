/**
 * One node of the mind map: a compact card plus the fold toggle on its
 * right edge, a progress bar for parents with work items underneath, and a
 * chip naming the other requirements an epic traces to.
 */
import React from 'react';
import type { Artifact, EpicMetadata } from '../types';
import type { MindmapNodeInfo } from './mindmap-layout';
import { Icon, ARTIFACT_TYPE_ICON } from './Icon';
import { STATUS_BADGES, TYPE_LABELS } from './ArtifactCard';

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
  onShowPlan?: (planId: string) => void;
  onToggleFold: (id: string) => void;
  onHover: (id: string | null) => void;
}

/** Requirements an epic traces to besides the one it sits under. */
export function otherTracedRequirements(artifact: Artifact): string[] {
  if (artifact.type !== 'epic') return [];
  const reqs = (artifact.metadata as EpicMetadata | undefined)?.functionalRequirements ?? [];
  return reqs.filter(r => r && r !== artifact.parentId);
}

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
      onClick={e => { e.stopPropagation(); onToggleFold(id); }}
      onDoubleClick={e => e.stopPropagation()}
    >
      {info.collapsed ? `+${hidden}` : '−'}
    </button>
  );
}

export const MindmapCard = React.memo(function MindmapCard({
  artifact, info, isSelected, isDimmed, isSearchMatch, isFlashing, inBranch, childPlanId,
  onSelect, onOpenDetail, onShowPlan, onToggleFold, onHover,
}: MindmapCardProps) {
  const status = STATUS_BADGES[artifact.status] ?? { label: artifact.status || 'Unknown', className: 'status-draft' };
  const traced = otherTracedRequirements(artifact);
  const progress = info?.progress;
  const progressText = progress ? `${progress.done} of ${progress.total} ${progress.unit} done` : '';

  const handleClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    if (artifact.type === 'visual-plan' && onShowPlan) onShowPlan(artifact.id);
    else onSelect(artifact.id);
  };

  const classes = [
    'artifact-card', 'compact', 'mindmap-card', artifact.type, `status-tint-${artifact.status}`,
    isSelected && 'selected', isFlashing && 'flashing', isDimmed && 'dimmed',
    isSearchMatch && 'search-match', inBranch && 'in-branch',
  ].filter(Boolean).join(' ');

  return (
    <div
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
    >
      <div className="artifact-header">
        <span className="artifact-icon"><Icon name={ARTIFACT_TYPE_ICON[artifact.type] || 'story'} size={12} /></span>
        <span className="artifact-id" title={artifact.id}>{artifact.id}</span>
        <span className="artifact-type">{TYPE_LABELS[artifact.type] ?? artifact.type}</span>
        <span className={`artifact-status ${status.className}`} title={status.label}>{status.label}</span>
        {childPlanId && <span className="has-plan-chip" title="This card has an attached visual plan">Plan</span>}
      </div>
      <div className="artifact-title">
        <h3 title={artifact.title}>{artifact.title}</h3>
      </div>
      {(progress || traced.length > 0) && (
        <div className="mindmap-card-footer">
          {progress && (
            <span className="mindmap-progress" title={progressText} aria-label={progressText}>
              <span className="mindmap-progress-track">
                <span
                  className="mindmap-progress-fill"
                  style={{ transform: `scaleX(${progress.total ? progress.done / progress.total : 0})` }}
                />
              </span>
              <span className="mindmap-progress-label">{progress.done}/{progress.total}</span>
            </span>
          )}
          {traced.length > 0 && (
            <span className="mindmap-trace-chip" title={`Also traces to ${traced.join(', ')}`}>
              +{traced.length} FR
            </span>
          )}
        </div>
      )}
      {info && info.childIds.length > 0 && (
        <FoldToggle id={artifact.id} info={info} onToggleFold={onToggleFold} />
      )}
    </div>
  );
});
