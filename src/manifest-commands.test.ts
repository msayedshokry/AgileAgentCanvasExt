// ─── Every command in the Command Palette is registered ─────────────────────
// A command listed in package.json but never registered shows in the palette
// and fails with "command not found". This reads the sources and checks each
// contributed command has a registerCommand (by literal or by a constant).

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

function sources(dir: string): string {
  return fs.readdirSync(dir, { withFileTypes: true }).map(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return e.name.endsWith('.ts') && !e.name.includes('.test.') ? fs.readFileSync(p, 'utf8') : '';
  }).join('\n');
}

describe('package.json commands', () => {
  it('are all registered', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as {
      contributes: { commands: { command: string }[] };
    };
    const src = sources(__dirname);
    const registered = new Set([...src.matchAll(/registerCommand\(\s*['"`]([\w.]+)['"`]/g)].map(m => m[1]));
    const constants = new Map([...src.matchAll(/const\s+(\w+)\s*=\s*['"]([\w.]+)['"]/g)].map(m => [m[1], m[2]] as const));
    for (const m of src.matchAll(/registerCommand\(\s*([A-Z_][A-Z0-9_]*)/g)) {
      const id = constants.get(m[1]);
      if (id) registered.add(id);
    }
    expect(pkg.contributes.commands.map(c => c.command).filter(c => !registered.has(c))).toEqual([]);
  });
});
