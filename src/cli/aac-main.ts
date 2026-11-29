// ─── aac CLI entry point (bundled to dist/aac.js) ───────────────────────────
// `vscode` is aliased to ./vscode-shim at bundle time, so the extension's own
// ArtifactStore loads the project. Stray console output from loading goes to
// stderr (or nowhere) so stdout stays clean for --json and for agents.

import { runCli } from './aac-cli';
import { loadProjectFromFolder } from '../validation/load-project';

async function loadQuietly(folder: string) {
  const original = { log: console.log, info: console.info, warn: console.warn, debug: console.debug };
  const verbose = process.env.AAC_VERBOSE === '1';
  const toStderr = (...args: unknown[]) => { if (verbose) process.stderr.write(args.map(String).join(' ') + '\n'); };
  Object.assign(console, { log: toStderr, info: toStderr, warn: toStderr, debug: toStderr });
  try {
    return await loadProjectFromFolder(folder);
  } finally {
    Object.assign(console, original);
  }
}

runCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
}, loadQuietly)
  .then((code) => { process.exitCode = code; })
  .catch((err: unknown) => {
    process.stderr.write(`aac: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    process.exitCode = 2;
  });
