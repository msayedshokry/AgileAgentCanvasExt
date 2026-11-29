/**
 * Mind-map interaction state: fold set, hover branch, and keyboard moves.
 *
 * Folds start from `defaultFolds` (epics folded on large projects) and only
 * become explicit state once the user toggles something, so the very first
 * layout — the one auto-fit measures — is already the folded one.
 */
import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import type { Artifact } from '../types';
import { useEvent } from '../agentic-kanban/useEvent';
import { computeMindmap, type MindmapLayout } from './mindmap-layout';
import { branchOf, defaultFolds, foldedAncestors, treeMove, type TreeKey } from './mindmap-nav';

const TREE_KEYS = new Set<string>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const VISIBLE_MARGIN = 60; // keep a moved-to card at least this far inside the viewport

interface Options {
  active: boolean;
  artifacts: Artifact[];
  selectedId: string | null;
  /** Card the app asked to centre on (search, deep link) — unfolded if hidden. */
  centerOnId?: string | null;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  zoom: number;
  pan: { x: number; y: number };
  setPan: (pan: { x: number; y: number }) => void;
  viewport: { width: number; height: number };
}

export interface MindmapInteraction {
  layout: MindmapLayout | null;
  /** Ids in the hovered card's branch, or null when nothing is hovered. */
  branchIds: Set<string> | null;
  hiddenCount: number;
  toggleFold: (id: string) => void;
  setHovered: (id: string | null) => void;
  /** Handles tree keys; returns true when the event was consumed. */
  handleKey: (e: React.KeyboardEvent) => boolean;
}

export function useMindmapInteraction(o: Options): MindmapInteraction {
  // null = still on the defaults; a Set once the user has folded/unfolded.
  const [explicitFolds, setExplicitFolds] = useState<Set<string> | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const folds = useMemo(
    () => explicitFolds ?? defaultFolds(o.artifacts),
    [explicitFolds, o.artifacts],
  );
  const layout = useMemo(
    () => (o.active ? computeMindmap(o.artifacts, { collapsed: folds }) : null),
    [o.active, o.artifacts, folds],
  );

  const updateFolds = (change: (next: Set<string>) => void) => {
    setExplicitFolds(prev => {
      const next = new Set(prev ?? folds);
      change(next);
      return next;
    });
  };

  const toggleFold = useEvent((id: string) => {
    updateFolds(next => { if (next.has(id)) next.delete(id); else next.add(id); });
  });

  // Unfold whatever hides the selected / centred card (search, deep links).
  useEffect(() => {
    if (!layout) return;
    const hiders = [o.selectedId, o.centerOnId]
      .filter((id): id is string => !!id && layout.info.get(id)?.visible === false)
      .flatMap(id => foldedAncestors(id, layout.info));
    if (hiders.length > 0) updateFolds(next => hiders.forEach(h => next.delete(h)));
  }, [o.selectedId, o.centerOnId, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  const branchIds = useMemo(
    () => (layout && hoveredId && layout.info.has(hoveredId) ? branchOf(hoveredId, layout.info) : null),
    [layout, hoveredId],
  );

  const hiddenCount = useMemo(() => {
    if (!layout) return 0;
    let n = 0;
    for (const info of layout.info.values()) if (!info.visible) n++;
    return n;
  }, [layout]);

  const keepVisible = (id: string) => {
    const node = layout?.nodes.find(n => n.id === id);
    if (!node) return;
    const sx = o.pan.x + node.position.x * o.zoom;
    const sy = o.pan.y + node.position.y * o.zoom;
    const w = node.size.width * o.zoom;
    const h = node.size.height * o.zoom;
    const { width: vw, height: vh } = o.viewport;
    const inside = sx >= VISIBLE_MARGIN && sy >= VISIBLE_MARGIN
      && sx + w <= vw - VISIBLE_MARGIN && sy + h <= vh - VISIBLE_MARGIN;
    if (inside || vw === 0 || vh === 0) return;
    o.setPan({ x: vw / 2 - (sx - o.pan.x) - w / 2, y: vh / 2 - (sy - o.pan.y) - h / 2 });
  };

  const handleKey = useEvent((e: React.KeyboardEvent): boolean => {
    if (!layout || !o.selectedId || !layout.info.has(o.selectedId)) return false;
    const id = o.selectedId;
    if (TREE_KEYS.has(e.key)) {
      e.preventDefault();
      const move = treeMove(id, e.key as TreeKey, layout);
      if (move.toggle) toggleFold(move.toggle);
      if (move.select) {
        o.onSelect(move.select);
        keepVisible(move.select);
      }
      return true;
    }
    if (e.key === ' ' && (layout.info.get(id)?.childIds.length ?? 0) > 0) {
      e.preventDefault();
      toggleFold(id);
      return true;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      o.onOpenDetail(id);
      return true;
    }
    return false;
  });

  return { layout, branchIds, hiddenCount, toggleFold, setHovered: setHoveredId, handleKey };
}
