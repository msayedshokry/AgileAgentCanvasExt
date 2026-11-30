/**
 * Tests for mindmap-fit.ts and the far-zoom column labels.
 */
import { describe, it, expect } from 'vitest';
import { FIT_PADDING, MIN_FIT_ZOOM, fitMindmapView } from './mindmap-fit';
import { shortColumnLabel } from './MindmapHeaders';

const node = (x: number, y: number, w = 100, h = 50) => ({ position: { x, y }, size: { width: w, height: h } });
const vp = { width: 1000, height: 800 };

describe('fitMindmapView', () => {
  it('centres content that fits, at most at 100 %', () => {
    const view = fitMindmapView([node(0, 0), node(200, 100)], [], vp)!;
    expect(view.zoom).toBe(1);
    // content 300 x 150 centred in 1000 x 800
    expect(view.pan).toEqual({ x: 350, y: 325 });
  });

  it('zooms out to fit, keeping the column headers in frame', () => {
    const view = fitMindmapView([node(0, 100, 1640, 50)], [{ y: 0 }], vp)!;
    expect(view.zoom).toBeCloseTo((1000 - 2 * FIT_PADDING) / 1640);
    expect(view.pan.y + 0 * view.zoom).toBeGreaterThanOrEqual(0); // headers visible
  });

  it('keeps the top-left in view when even the minimum zoom is too big', () => {
    const tall = [node(40, 80, 184, 72), node(40, 10_000, 184, 72)];
    const view = fitMindmapView(tall, [{ y: 30 }], vp)!;
    expect(view.zoom).toBe(MIN_FIT_ZOOM);
    expect(view.pan.y + 30 * view.zoom).toBe(FIT_PADDING); // headers at the top, not cut off
    expect(view.pan.x).toBe(vp.width / 2 - (40 + 92) * MIN_FIT_ZOOM); // width still fits: centred
  });

  it('has no view for empty content or an unmeasured viewport', () => {
    expect(fitMindmapView([], [], vp)).toBeNull();
    expect(fitMindmapView([node(0, 0)], [], { width: 0, height: 0 })).toBeNull();
  });
});

describe('shortColumnLabel', () => {
  it('keeps the main type and shortens long names', () => {
    expect(shortColumnLabel('Requirements · NFRs · Risks +1')).toBe('Reqs');
    expect(shortColumnLabel('Epics · Decisions')).toBe('Epics');
    expect(shortColumnLabel('Test cases')).toBe('Tests');
    expect(shortColumnLabel('Ux design')).toBe('Ux design');
  });
});
