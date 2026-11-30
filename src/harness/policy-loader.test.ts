// ─── Unit tests: which user policies can never run ──────────────────────────

import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { unrunnableReason } from './policy-loader';

describe('unrunnableReason', () => {
  it('accepts a policy whose regex (or each of its regexes) compiles', () => {
    expect(unrunnableReason({ id: 'secrets', regex: 'sk-[a-z]+' })).toBeUndefined();
    expect(unrunnableReason({ id: 'secrets', regex: ['sk-[a-z]+', 'AKIA[0-9A-Z]{16}'] })).toBeUndefined();
  });

  it('reports a policy with no regex: model-judged policies are not supported', () => {
    expect(unrunnableReason({ id: 'llm-check', name: 'LLM Check' })).toMatch(/no "regex"/);
    expect(unrunnableReason({ id: 'empty', regex: '' })).toMatch(/no "regex"/);
  });

  it('reports a regex that does not compile, or is not a string', () => {
    expect(unrunnableReason({ id: 'bad', regex: '([a-z' })).toMatch(/"\(\[a-z" does not compile/);
    expect(unrunnableReason({ id: 'num', regex: [42] })).toMatch(/42 is not a string/);
  });
});
