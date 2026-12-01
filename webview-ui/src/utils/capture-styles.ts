/**
 * html2canvas (v1.4.1) only parses rgb/rgba/hsl/hex colours, but Chromium in
 * VS Code reports computed colours from color-mix() and friends as
 * `color(srgb r g b / a)`, and the capture then fails with "Attempting to
 * parse an unsupported color function". These helpers convert those values
 * and copy them inline onto the clone html2canvas renders.
 */

/** `color(srgb r g b[ / a])` → `rgb()` / `rgba()`, also inside compound values (box-shadow). */
export function sanitizeColor(v: string): string {
  if (!v) return v;
  return v.replace(
    /color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.e+-]+))?\)/gi,
    (_match, r, g, b, a) => {
      const channel = (x: string) => Math.round(Math.min(1, Math.max(0, parseFloat(x))) * 255);
      return a !== undefined
        ? `rgba(${channel(r)}, ${channel(g)}, ${channel(b)}, ${parseFloat(a)})`
        : `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
    },
  );
}

/**
 * Copy every element's computed style from `src` onto the matching element
 * of `dst` (same structure: html2canvas's clone). The clone can't load the
 * webview's stylesheet (vscode-resource URL), so without this the capture is
 * unstyled; colours are converted on the way (Chromium reports color(srgb …)
 * for colours, borders, outlines, carets, text stroke and more).
 */
export function inlineCaptureStyles(src: Element, dst: Element): void {
  const from = [src, ...src.querySelectorAll('*')];
  const to = [dst, ...dst.querySelectorAll('*')];
  for (let i = 0; i < Math.min(from.length, to.length); i++) {
    const cs = getComputedStyle(from[i]);
    const style = (to[i] as HTMLElement).style;
    if (!style) continue;
    for (let j = 0; j < cs.length; j++) {
      const prop = cs[j];
      const value = cs.getPropertyValue(prop);
      if (value) style.setProperty(prop, value.includes('color(') ? sanitizeColor(value) : value);
    }
  }
}
