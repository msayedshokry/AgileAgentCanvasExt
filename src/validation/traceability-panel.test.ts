// ─── Unit tests: how Show Traceability is reached, and on which filter ──────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SHOW_TRACEABILITY_COMMAND, traceabilityFilterOf } from './traceability-panel';

describe('traceabilityFilterOf', () => {
  it('takes the filter a link asks for, as a word or { filter }, and nothing else', () => {
    expect(traceabilityFilterOf('gaps')).toBe('gaps');
    expect(traceabilityFilterOf({ filter: 'failing' })).toBe('failing');
    expect(traceabilityFilterOf({ filter: 'everything' })).toBeUndefined();
    expect(traceabilityFilterOf(undefined)).toBeUndefined();
    expect(traceabilityFilterOf({ id: 'tree-item' })).toBeUndefined();
  });
});

describe('Show Traceability in the sidebar', () => {
  it('is a button on the Next Up view, with an icon', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
    const button = pkg.contributes.menus['view/title'].find((m: { command: string; when: string }) => m.command === SHOW_TRACEABILITY_COMMAND);
    expect(button).toMatchObject({ when: 'view == agileagentcanvas.nextUp', group: 'navigation' });
    expect(pkg.contributes.commands.find((c: { command: string }) => c.command === SHOW_TRACEABILITY_COMMAND).icon).toBeTruthy();
  });
});
