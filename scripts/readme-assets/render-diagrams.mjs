#!/usr/bin/env node
/**
 * Renders the README diagrams (images/*.svg) to PNG.
 *
 * The VS Code Marketplace rejects SVG images in README.md, so every diagram is
 * kept as SVG source and shipped as a PNG render next to it. The SVG's own
 * width/height set the viewport; output is 1.5x for sharp text.
 *
 * Usage (repo root):
 *   node scripts/readme-assets/render-diagrams.mjs            # every images/*.svg
 *   node scripts/readme-assets/render-diagrams.mjs workflow   # one diagram
 *
 * Needs Chrome or Edge. Set CHROME_PATH to override the browser path.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCALE = 1.5;
const IMAGES_DIR = resolve('images');

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/microsoft-edge',
].filter(Boolean);

function findBrowser() {
  const found = BROWSER_CANDIDATES.find((p) => existsSync(p));
  if (!found) {
    throw new Error('No Chrome or Edge found. Set CHROME_PATH to the browser executable.');
  }
  return found;
}

function svgSize(svgPath) {
  const head = readFileSync(svgPath, 'utf8').slice(0, 600);
  const width = Number(/\bwidth="(\d+)"/.exec(head)?.[1]);
  const height = Number(/\bheight="(\d+)"/.exec(head)?.[1]);
  if (!width || !height) {
    throw new Error(`${svgPath}: the <svg> element needs numeric width and height attributes`);
  }
  return { width, height };
}

function render(browser, name) {
  const svgPath = join(IMAGES_DIR, `${name}.svg`);
  const pngPath = join(IMAGES_DIR, `${name}.png`);
  const { width, height } = svgSize(svgPath);
  const profile = mkdtempSync(join(tmpdir(), 'aac-render-'));
  try {
    const result = spawnSync(browser, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--default-background-color=00000000',
      `--force-device-scale-factor=${SCALE}`,
      `--window-size=${width},${height}`,
      `--user-data-dir=${profile}`,
      `--screenshot=${pngPath}`,
      pathToFileURL(svgPath).href,
    ], { stdio: 'ignore', timeout: 60_000 });
    if (result.status !== 0 || !existsSync(pngPath)) {
      throw new Error(`${name}: browser exited with ${result.status ?? result.error?.message}`);
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
  console.log(`rendered images/${name}.png (${width * SCALE}x${height * SCALE})`);
}

const requested = process.argv.slice(2);
const names = requested.length > 0
  ? requested
  : readdirSync(IMAGES_DIR).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));

const browser = findBrowser();
for (const name of names) {
  render(browser, name);
}
