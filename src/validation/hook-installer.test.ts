// ─── Unit tests: pre-commit hook / launcher text generation ─────────────────

import { describe, it, expect } from 'vitest';
import { HOOK_BEGIN, HOOK_END, RULES_ENV, buildLauncher, ensureGitignoreEntry, mergePreCommitHook } from './hook-installer';

describe('mergePreCommitHook', () => {
  it('creates a new hook with a shebang and the validation block', () => {
    const hook = mergePreCommitHook(undefined);
    expect(hook.startsWith('#!/bin/sh\n')).toBe(true);
    expect(hook).toContain(HOOK_BEGIN);
    expect(hook).toContain('node ".agileagentcanvas/aac.cjs" validate --fail-on error');
    expect(hook).toContain(HOOK_END);
  });

  it('inserts the block right after the shebang of an existing hook, so an early exit cannot skip it', () => {
    const existing = '#!/usr/bin/env bash\nset -e\nnpm run lint\nexit 0\n';
    const hook = mergePreCommitHook(existing);
    const lines = hook.split('\n');
    expect(lines[0]).toBe('#!/usr/bin/env bash');
    expect(lines[1]).toBe(HOOK_BEGIN);
    expect(hook.endsWith('npm run lint\nexit 0\n')).toBe(true);
  });

  it('is idempotent: re-installing replaces the block instead of adding another', () => {
    const once = mergePreCommitHook('#!/bin/sh\necho hi\n');
    const twice = mergePreCommitHook(once);
    expect(twice).toBe(once);
    expect(twice.split(HOOK_BEGIN)).toHaveLength(2);
  });

  it('blocks only on exit code 1 and survives set -e', () => {
    const hook = mergePreCommitHook(undefined);
    expect(hook).toContain('aac_status=0');
    expect(hook).toContain('|| aac_status=$?');
    expect(hook).toContain('if [ "$aac_status" -eq 1 ]; then');
    expect(hook).toContain('commit not blocked');
  });

  it('refuses to edit a hook written in another language', () => {
    expect(() => mergePreCommitHook(['#!/usr/bin/env node', 'require("x")', ''].join('\n'))).toThrow(/not a shell script/);
    expect(() => mergePreCommitHook(['#!/usr/bin/env python3', 'print(1)', ''].join('\n'))).toThrow(/not a shell script/);
    expect(() => mergePreCommitHook(['#!/bin/bash -e', 'echo hi', ''].join('\n'))).not.toThrow();
  });

  it('keeps a hook without a shebang working by adding one', () => {
    expect(mergePreCommitHook('echo hi\n').split('\n')[0]).toBe('#!/bin/sh');
  });
});

describe('buildLauncher', () => {
  it('exits 3 with a warning (not 1, which would block) when the CLI is gone after an update', () => {
    const launcher = buildLauncher('/gone/dist/aac.js');
    expect(launcher).toContain('existsSync');
    expect(launcher).toContain('process.exit(3)');
  });

  it('requires the bundled CLI by absolute path, with forward slashes', () => {
    expect(buildLauncher('C:\\ext\\agileagentcanvas-0.5.7\\dist\\aac.js'))
      .toContain('require("C:/ext/agileagentcanvas-0.5.7/dist/aac.js");');
  });
});

describe('ensureGitignoreEntry', () => {
  it('appends the launcher folder when missing', () => {
    expect(ensureGitignoreEntry('node_modules/\n')).toBe('node_modules/\n.agileagentcanvas/\n');
    expect(ensureGitignoreEntry('node_modules/')).toBe('node_modules/\n.agileagentcanvas/\n');
    expect(ensureGitignoreEntry(undefined)).toBe('.agileagentcanvas/\n');
  });

  it('returns null when already ignored', () => {
    expect(ensureGitignoreEntry('dist\n.agileagentcanvas/\n')).toBeNull();
    expect(ensureGitignoreEntry('/.agileagentcanvas\n')).toBeNull();
  });
});

describe('buildLauncher with rule severities', () => {
  it('hands VS Code\'s severities to the CLI unless the caller set them already', () => {
    const launcher = buildLauncher('/x/dist/aac.js', { 'unverified-requirement': 'error' });
    const env: Record<string, string | undefined> = {};
    const setLine = launcher.split('\n').find(l => l.includes(RULES_ENV))!;
    new Function('process', setLine)({ env });
    expect(JSON.parse(env[RULES_ENV]!)).toEqual({ 'unverified-requirement': 'error' });
    const preset = { [RULES_ENV]: '{"orphan-test-case":"off"}' };
    new Function('process', setLine)({ env: preset });
    expect(preset[RULES_ENV]).toBe('{"orphan-test-case":"off"}');
  });

  it('adds nothing when there are no overrides', () => {
    expect(buildLauncher('/x/dist/aac.js')).not.toContain(RULES_ENV);
  });
});
