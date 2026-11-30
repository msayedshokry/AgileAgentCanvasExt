/**
 * Mind-map interaction state: fold set, hover branch, and keyboard moves.
 *
 * Folds start from `defaultFolds` (epics folded on large projects) and only
 * become explicit state once the user toggles something, so the very first
 * layout — the one auto-fit measures — is already the folded one. Explicit
 * folds are saved in the webview state so they survive a reload.
 *
 * "Problems only" narrows the tree to blocked/failed cards and cards with
 * validation gaps, plus their ancestors, with every fold opened.
 */
import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import type { Artifact } from '../types';
import { useEvent } from '../agentic-kanban/useEvent';
import { computeMindmap, hierarchyLevel, type MindmapLayout } from './mindmap-layout';
import {
  allFoldable, branchOf, defaultFolds, foldedAncestors, foldsAtLevel, planMoves, problemBranches, treeMove, undoMoves,
  type CardMove, type TreeKey,
} from './mindmap-nav';
import { vscode } from '../vscodeApi';
import { startDocumentation } from './MindmapCard';

const TREE_KEYS = new Set<string>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const VISIBLE_MARGIN = 60; // keep a moved-to card at least this far inside the viewport
const FOLD_STATE_KEY = 'mindmapFolds';

function loadSavedFolds(): Set<string> | null {
  try {
    const saved = (vscode.getState() as Record<string, unknown> | undefined)?.[FOLD_STATE_KEY];
    return Array.isArray(saved) ? new Set(saved.filter((x): x is string => typeof x === 'string')) : null;
  } catch {
    return null;
  }
}

function saveFolds(folds: Set<string>): void {
  try {
    const current = (vscode.getState() as Record<string, unknown> | undefined) ?? {};
    vscode.setState({ ...current, [FOLD_STATE_KEY]: [...folds] });
  } catch { /* state persistence is best-effort */ }
}

interface Options {
  active: boolean;
  artifacts: Artifact[];
  selectedId: string | null;
  /** Card the app asked to centre on (search, deep link) — unfolded if hidden. */
  centerOnId?: string | null;
  onSelect: (id: string | null) => void;
  onOpenDetail: (id: string) => void;
  onRefineWithAI?: (a: Artifact) => void;
  onElicit?: (a: Artifact) => void;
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
  foldAll: () => void;
  unfoldAll: () => void;
  /** Show the tree down to a hierarchy level (e.g. 4 = epics); deeper is folded. */
  showToLevel: (level: number) => void;
  problemsOnly: boolean;
  setProblemsOnly: (on: boolean) => void;
  /** Cards that match "problems only" (0 when the filter finds nothing). */
  problemCount: number;
  setHovered: (id: string | null) => void;
  /** Handles tree keys; returns true when the event was consumed. */
  handleKey: (e: React.KeyboardEvent) => boolean;
  /** Ctrl/Cmd-click multi-selection. */
  picked: ReadonlySet<string>;
  togglePick: (id: string) => void;
  /** Move a dropped story (to an epic) or epic (to a requirement), with picked cards of its type. */
  dropCard: (targetId: string, draggedId: string) => void;
  /** The last drop, until undone or replaced. */
  lastMoves: readonly CardMove[];
  undoLastMove: () => void;
  /** Bulk actions on the picked cards. */
  setPickedStatus: (status: string) => void;
  deletePicked: () => void;
  foldPicked: () => void;
  clearPicks: () => void;
  /** Current folds (shared with the 3D graph). */
  folds: ReadonlySet<string>;
  /** Bumped by actions that reshape the whole tree; the canvas re-frames on change. */
  fitRequest: number;
}

const postMoves = (moves: readonly CardMove[]) => {
  for (const m of moves) {
    vscode.postMessage(m.kind === 'story'
      ? { type: 'moveStory', id: m.id, epicId: m.to }
      : { type: 'moveEpic', id: m.id, requirementId: m.to });
  }
};

export function useMindmapInteraction(o: Options): MindmapInteraction {
  // null = still on the defaults; a Set once the user has folded/unfolded.
  const [explicitFolds, setExplicitFolds] = useState<Set<string> | null>(loadSavedFolds);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const togglePick = useEvent((id: string) => {
    setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  });
  const [lastMoves, setLastMoves] = useState<CardMove[]>([]);
  const dropCard = useEvent((targetId: string, draggedId: string) => {
    const moves = planMoves(o.artifacts, picked, targetId, draggedId);
    if (moves.length === 0) return;
    postMoves(moves);
    setLastMoves(moves);
    setPicked(new Set());
  });
  const undoLastMove = useEvent(() => {
    postMoves(undoMoves(lastMoves));
    setLastMoves([]);
  });
  const pickedItems = () => o.artifacts.filter(a => picked.has(a.id)).map(a => ({ id: a.id, type: a.type }));
  const setPickedStatus = useEvent((status: string) => {
    if (picked.size) vscode.postMessage({ type: 'setStatus', status, items: pickedItems() });
  });
  // The extension asks for confirmation; picks stay until the cards are gone.
  const deletePicked = useEvent(() => {
    if (picked.size) vscode.postMessage({ type: 'deleteArtifacts', items: pickedItems() });
  });
  const clearPicks = useEvent(() => setPicked(new Set()));
  const [problemsOnly, setProblemsOnlyState] = useState(false);
  const [fitRequest, setFitRequest] = useState(0);
  const requestFit = () => setFitRequest(n => n + 1);
  // Problem view starts fully open and keeps its own folds (not persisted).
  const [problemFolds, setProblemFolds] = useState<Set<string>>(() => new Set());
  const setProblemsOnly = useEvent((on: boolean) => {
    setProblemFolds(new Set());
    setProblemsOnlyState(on);
    requestFit();
  });

  const folds = useMemo(
    () => explicitFolds ?? defaultFolds(o.artifacts),
    [explicitFolds, o.artifacts],
  );
  const problemSource = useMemo(
    () => (o.active && problemsOnly ? problemBranches(o.artifacts) : null),
    [o.active, problemsOnly, o.artifacts],
  );
  const layout = useMemo(() => {
    if (!o.active) return null;
    return problemSource
      ? computeMindmap(problemSource, { collapsed: problemFolds })
      : computeMindmap(o.artifacts, { collapsed: folds });
  }, [o.active, o.artifacts, folds, problemSource, problemFolds]);

  useEffect(() => { if (explicitFolds) saveFolds(explicitFolds); }, [explicitFolds]);

  const updateFolds = (change: (next: Set<string>) => void) => {
    setExplicitFolds(prev => {
      const next = new Set(prev ?? folds);
      change(next);
      return next;
    });
  };

  const foldPicked = useEvent(() => {
    updateFolds(next => picked.forEach(id => next.add(id)));
    setPicked(new Set());
  });

  const toggleFold = useEvent((id: string) => {
    const flip = (next: Set<string>) => { if (next.has(id)) next.delete(id); else next.add(id); };
    if (problemsOnly) {
      setProblemFolds(prev => { const next = new Set(prev); flip(next); return next; });
      return;
    }
    updateFolds(flip);
  });
  // Bulk folds are computed from the full (unfiltered) tree.
  const fullInfo = () => computeMindmap(o.artifacts).info;
  const foldAll = useEvent(() => { setExplicitFolds(allFoldable(fullInfo())); requestFit(); });
  const unfoldAll = useEvent(() => { setExplicitFolds(new Set()); requestFit(); });
  const showToLevel = useEvent((level: number) => {
    setExplicitFolds(foldsAtLevel(o.artifacts, fullInfo(), level, hierarchyLevel));
    requestFit();
  });

  // Unfold whatever hides the selected / centred card (search, deep links).
  useEffect(() => {
    if (!layout) return;
    const hiders = [o.selectedId, o.centerOnId]
      .filter((id): id is string => !!id && layout.info.get(id)?.visible === false)
      .flatMap(id => foldedAncestors(id, layout.info));
    if (hiders.length === 0) return;
    if (problemsOnly) setProblemFolds(prev => new Set([...prev].filter(id => !hiders.includes(id))));
    else updateFolds(next => hiders.forEach(h => next.delete(h)));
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && lastMoves.length > 0) {
      e.preventDefault();
      undoLastMove();
      return true;
    }
    if (e.key === 'Escape' && picked.size > 0) {
      e.preventDefault();
      setPicked(new Set());
      return true;
    }
    if (!layout || !o.selectedId || !layout.info.has(o.selectedId)) return false;
    const id = o.selectedId;
    const card = o.artifacts.find(a => a.id === id);
    const action = card && card.type !== 'visual-plan' && !e.ctrlKey && !e.metaKey && !e.altKey
      ? { r: o.onRefineWithAI, e: o.onElicit, d: startDocumentation }[e.key.toLowerCase()]
      : undefined;
    if (action && card) {
      e.preventDefault();
      action(card);
      return true;
    }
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

  return {
    layout, branchIds, hiddenCount, toggleFold, foldAll, unfoldAll, showToLevel,
    problemsOnly, setProblemsOnly, problemCount: problemSource?.length ?? 0,
    setHovered: setHoveredId, handleKey, picked, togglePick, dropCard,
    lastMoves, undoLastMove, setPickedStatus, deletePicked, foldPicked, clearPicks, folds, fitRequest,
  };
}
