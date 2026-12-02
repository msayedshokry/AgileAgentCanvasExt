#!/usr/bin/env node
/**
 * Screenshots of the real extension in a real VS Code, driven over DevTools:
 * no keyboard or window focus needed, so it works while you use the machine.
 *
 * Starts the installed VS Code (Code.exe on Windows) with its own profile and
 * extensions folder (yours is untouched), on a fresh folder, runs palette
 * commands, and saves a PNG of the whole window (webviews included) per theme.
 *
 * Usage (repo root):
 *   node scripts/readme-assets/vscode-cdp-shot.mjs                       # empty code folder, canvas, light + dark
 *   node scripts/readme-assets/vscode-cdp-shot.mjs --folder sample       # the bundled sample project
 *   node scripts/readme-assets/vscode-cdp-shot.mjs --theme dark --command "Agile Agent Canvas: Show Thread"
 *   node scripts/readme-assets/vscode-cdp-shot.mjs --vsix out.vsix       # the packaged build (README shots)
 *
 * Options:
 *   --folder empty-code|empty|sample  what the window opens (default empty-code: a package.json, no board)
 *   --theme light|dark|both           default both
 *   --command "<palette command>"     run in order; repeatable (default: Agile Agent Canvas: Open Visual Canvas)
 *   --size 1600x1000                  window content size in CSS pixels
 *   --wait 9000                       ms to let the extension activate before the first command
 *   --settle 7000                     ms after the last command before the shot
 *   --vsix <file>                     install this VSIX in the test profile instead of running this checkout
 *   --clip x,y,width,height           save only this part of the window (CSS pixels)
 *   --name <base>                     file name without .png (default <folder>-<theme>)
 *   --out <dir>                       where PNGs go (default %TEMP%/aac-shots); paths are printed
 *
 * Without --vsix the window runs this checkout as the extension under
 * development (its title says [Extension Development Host]): fine for checking
 * a UI change, but README images come from a VSIX (docs/marketplace-page.md).
 * Codeburn is off in the test profile: its status item shows your real AI spend.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseArgs(argv) {
  const opts = { folder: 'empty-code', theme: 'both', commands: [], size: '1600x1000', wait: 9000, settle: 7000, vsix: undefined, clip: undefined, name: undefined, out: path.join(os.tmpdir(), 'aac-shots') };
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--command') { opts.commands.push(value); i++; }
    else if (['--folder', '--theme', '--size', '--vsix', '--out', '--clip', '--name'].includes(flag)) { opts[flag.slice(2)] = value; i++; }
    else if (flag === '--wait' || flag === '--settle') { opts[flag.slice(2)] = Number(value); i++; }
    else { console.error(`Unknown option ${flag}. See the header of this file.`); process.exit(2); }
  }
  if (!opts.commands.length) opts.commands.push('Agile Agent Canvas: Open Visual Canvas');
  if (!['empty-code', 'empty', 'sample'].includes(opts.folder)) { console.error('--folder is empty-code, empty or sample'); process.exit(2); }
  return opts;
}

function codeBinary() {
  if (process.env.VSCODE_PATH) return process.env.VSCODE_PATH;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  if (process.platform === 'darwin') return '/Applications/Visual Studio Code.app/Contents/MacOS/Electron';
  return 'code';
}

/** VS Code's command-line tool, for --install-extension (the app binary would open a window instead). */
function codeCli() {
  if (process.env.VSCODE_CLI) return process.env.VSCODE_CLI;
  if (process.platform === 'win32') return path.join(path.dirname(codeBinary()), 'bin', 'code.cmd');
  if (process.platform === 'darwin') return '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code';
  return 'code';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function prepareFolder(root, kind) {
  const ws = path.join(root, kind === 'sample' ? 'taskflow-pro' : 'my-app');
  fs.mkdirSync(ws, { recursive: true });
  if (kind === 'empty-code') fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'my-app' }, null, 2));
  if (kind === 'sample') fs.cpSync(path.join(repo, 'resources', 'sample-project'), path.join(ws, '.agileagentcanvas-context'), { recursive: true });
  return ws;
}

function prepareProfile(root, theme) {
  const user = path.join(root, 'user');
  fs.mkdirSync(path.join(user, 'User'), { recursive: true });
  fs.writeFileSync(path.join(user, 'User', 'settings.json'), JSON.stringify({
    'workbench.colorTheme': theme === 'dark' ? 'Default Dark Modern' : 'Default Light Modern',
    'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'update.mode': 'none',
    'telemetry.telemetryLevel': 'off', 'chat.disableAIFeatures': true, 'extensions.ignoreRecommendations': true,
    'agileagentcanvas.codeburn.enabled': false,
  }, null, 2));
  return user;
}

/** A tiny DevTools client on one page target. */
async function connect(port) {
  let page;
  for (let i = 0; i < 90 && !page; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page' && /workbench/.test(t.url));
    } catch { /* VS Code is still starting */ }
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('VS Code did not open a window with DevTools (is another instance holding the profile?)');
  const sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { sock.addEventListener('open', resolve, { once: true }); sock.addEventListener('error', reject, { once: true }); });
  let next = 0;
  const pending = new Map();
  sock.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((resolve) => { const id = ++next; pending.set(id, resolve); sock.send(JSON.stringify({ id, method, params })); });
  return { send, close: () => sock.close() };
}

async function pressKey(send, key, code, vk) {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
}

function stop(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
}

async function shoot(opts, theme) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `aac-cdp-${theme}-`));
  const ws = prepareFolder(root, opts.folder);
  const user = prepareProfile(root, theme);
  const ext = path.join(root, 'ext');
  const code = codeBinary();
  if (opts.vsix) {
    // code.cmd needs a shell on Windows; quote everything, the install path has spaces.
    const cliArgs = [`--user-data-dir=${user}`, `--extensions-dir=${ext}`, '--install-extension', path.resolve(opts.vsix), '--force'];
    const r = process.platform === 'win32'
      ? spawnSync(`"${codeCli()}"`, cliArgs.map((a) => `"${a}"`), { stdio: 'inherit', shell: true, timeout: 120_000 })
      : spawnSync(codeCli(), cliArgs, { stdio: 'inherit', timeout: 120_000 });
    if (r.status !== 0) throw new Error(`could not install ${opts.vsix}`);
  }
  const port = await freePort();
  const child = spawn(code, [
    `--remote-debugging-port=${port}`, '--new-window', `--user-data-dir=${user}`, `--extensions-dir=${ext}`,
    ...(opts.vsix ? [] : [`--extensionDevelopmentPath=${repo}`]),
    '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', ws,
  ], { stdio: 'ignore', detached: process.platform !== 'win32' });
  try {
    const { send, close } = await connect(port);
    const [width, height] = opts.size.split('x').map(Number);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(opts.wait);
    for (const command of opts.commands) {
      await pressKey(send, 'F1', 'F1', 112);
      await sleep(800);
      await send('Input.insertText', { text: command });
      await sleep(1200);
      await pressKey(send, 'Enter', 'Enter', 13);
      await sleep(1500);
    }
    await sleep(opts.settle);
    const clip = opts.clip ? (([x, y, w, h]) => ({ x, y, width: w, height: h, scale: 1 }))(opts.clip.split(',').map(Number)) : undefined;
    const shot = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    if (!shot.result?.data) throw new Error(`no screenshot: ${JSON.stringify(shot.error ?? shot)}`);
    fs.mkdirSync(opts.out, { recursive: true });
    const base = opts.name ? (opts.theme === 'both' ? `${opts.name}-${theme}` : opts.name) : `${opts.folder}-${theme}`;
    const file = path.join(opts.out, `${base}.png`);
    fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    close();
    return file;
  } finally {
    stop(child);
    await sleep(1500);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

const opts = parseArgs(process.argv.slice(2));
const themes = opts.theme === 'both' ? ['light', 'dark'] : [opts.theme];
for (const theme of themes) {
  try {
    console.log(`saved ${await shoot(opts, theme)}`);
  } catch (err) {
    console.error(`${theme}: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
