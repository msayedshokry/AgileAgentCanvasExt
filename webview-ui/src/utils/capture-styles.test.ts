import { describe, it, expect } from 'vitest';
import { inlineCaptureStyles, sanitizeColor } from './capture-styles';

describe('sanitizeColor', () => {
  it('turns color(srgb …) into rgb()/rgba(), also inside a shadow', () => {
    expect(sanitizeColor('color(srgb 1 0 0)')).toBe('rgb(255, 0, 0)');
    expect(sanitizeColor('color(srgb 0 0.5 1 / 0.25)')).toBe('rgba(0, 128, 255, 0.25)');
    expect(sanitizeColor('color(srgb 0 0 0 / 0.5) 0px 2px 4px')).toBe('rgba(0, 0, 0, 0.5) 0px 2px 4px');
    expect(sanitizeColor('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)');
  });
});

describe('inlineCaptureStyles', () => {
  it('copies computed styles onto the matching clone elements, converting colours', () => {
    const src = document.createElement('div');
    src.innerHTML = '<p>a</p>';
    const dst = src.cloneNode(true) as HTMLElement;
    const real = window.getComputedStyle;
    // A computed style that lists one property: color, red as color(srgb …) on the <p>.
    window.getComputedStyle = ((el: Element) => Object.assign(['color'], {
      getPropertyValue: () => (el.tagName === 'P' ? 'color(srgb 1 0 0)' : 'rgb(0, 0, 0)'),
    })) as unknown as typeof window.getComputedStyle;
    try {
      inlineCaptureStyles(src, dst);
    } finally {
      window.getComputedStyle = real;
    }
    expect((dst.querySelector('p') as HTMLElement).style.color).toBe('rgb(255, 0, 0)');
    expect(dst.style.color).toBe('rgb(0, 0, 0)');
  });
});
