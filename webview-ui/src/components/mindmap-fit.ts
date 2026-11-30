/**
 * Zoom and pan that frame the mind map in the viewport. Centred when it fits;
 * when even the minimum zoom can't fit it, the top-left (roots and column
 * headers) stays in view instead of being cut off by centring.
 */
import type { Artifact } from '../types';
import type { MindmapColumn } from './mindmap-layout';

export const FIT_PADDING = 80;
export const MIN_FIT_ZOOM = 0.25;
const MAX_FIT_ZOOM = 1;

export interface View { zoom: number; pan: { x: number; y: number } }

export function fitMindmapView(
  nodes: readonly Pick<Artifact, 'position' | 'size'>[],
  columns: readonly Pick<MindmapColumn, 'y'>[],
  viewport: { width: number; height: number },
): View | null {
  if (nodes.length === 0 || viewport.width === 0 || viewport.height === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const a of nodes) {
    minX = Math.min(minX, a.position.x);
    minY = Math.min(minY, a.position.y);
    maxX = Math.max(maxX, a.position.x + a.size.width);
    maxY = Math.max(maxY, a.position.y + a.size.height);
  }
  for (const col of columns) minY = Math.min(minY, col.y); // keep headers in frame
  const w = maxX - minX;
  const h = maxY - minY;
  if (w <= 0 || h <= 0) return null;

  const zoom = Math.max(MIN_FIT_ZOOM, Math.min(MAX_FIT_ZOOM,
    (viewport.width - FIT_PADDING * 2) / w,
    (viewport.height - FIT_PADDING * 2) / h));
  const axis = (min: number, size: number, span: number) =>
    size * zoom <= span - FIT_PADDING * 2
      ? span / 2 - (min + size / 2) * zoom   // fits: centre it
      : FIT_PADDING - min * zoom;            // too big: start at the top / left
  return {
    zoom,
    pan: { x: axis(minX, w, viewport.width), y: axis(minY, h, viewport.height) },
  };
}
