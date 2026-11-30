import { describe, it, expect } from 'vitest';
import { classifyAgentFailure, doneBlockedFailure, doneRefusedFailure, verdictFailure } from './agent-failure';

// Real outputs captured from the 2026-11-19 smoke run.
const REAL: Array<[string, string]> = [
  ['Failed to authenticate: OAuth session expired and could not be refreshed', 'signed-out'],
  ['ERROR: {"type":"error","status":400,"error":{"message":"The \'gpt-6.1-sol\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}', 'model-unavailable'],
  ['Error: This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite', 'client-retired'],
  ['Error: This API key has expired. Create a new API key in OpenCode Console', 'signed-out'],
  ['401 {"type":"error","error":{"type":"authentication_error","message":"Invalid credential"}}', 'signed-out'],
  ['litellm.AuthenticationError: The api_key client option must be set either by passing api_key to the client or by setting the OPENAI_API_KEY environment variable', 'missing-key'],
];

describe('classifyAgentFailure', () => {
  it.each(REAL)('classifies real CLI output: %s', (text, kind) => {
    expect(classifyAgentFailure(text)?.kind).toBe(kind);
  });

  it('finds the cause inside a "no verdict" summary with the last output appended', () => {
    const summary = 'Agent exited without writing a verdict file. Last output:\nnoise\nFailed to authenticate: OAuth session expired';
    const f = classifyAgentFailure(summary)!;
    expect(f.kind).toBe('signed-out');
    expect(f.detail).toBe('Failed to authenticate: OAuth session expired');
    expect(f.actions).toContain('sign-in');
  });

  it.each([
    ['429 Too Many Requests', 'rate-limit'],
    ['Token usage exceeds the current model TPM (tokens per minute) limit 1000000', 'rate-limit'],
    ['API Error: 403 {"error":"authentication failed: concurrent request limit reached"}', 'rate-limit'],
    ['You exceeded your current quota, please check your plan and billing details', 'quota'],
    ['Claude AI usage limit reached|1795600000', 'quota'],
    ['API Error: 400 prompt is too long: 215000 tokens > 200000 maximum', 'context-overflow'],
    ["This model's maximum context length is 128000 tokens", 'context-overflow'],
    ['API Error: 500 {"type":"api_error","message":"Internal server error"}', 'provider-error'],
    ['upstream 502 Bad Gateway', 'provider-error'],
    ['request id c429f4b5 failed after 1500ms', 'unknown'],
    ["'claude' is not recognized as an internal or external command", 'not-installed'],
    ['connect ECONNREFUSED 127.0.0.1:8080', 'network'],
    ['Run aborted', 'aborted'],
    ['Agent exited without writing a verdict file.', 'no-verdict'],
    ['npm test reaches node:test but fails before assertions with Error: spawn EPERM.', 'sandbox-blocked'],
    ['Error: spawn EACCES', 'sandbox-blocked'],
    ['Operation not permitted (os error 1)', 'sandbox-blocked'],
    ['Agent exited without writing a verdict file. Last output:\nError: spawn EPERM', 'sandbox-blocked'],
    ['No verdict and no agent output for 15m — agent stopped as stuck', 'stuck'],
    ['No verdict within 120m (run time limit) — agent stopped', 'time-limit'],
    ['something odd happened', 'unknown'],
  ])('%s → %s', (text, kind) => {
    expect(classifyAgentFailure(text)?.kind).toBe(kind);
  });

  it('returns undefined for empty input', () => {
    expect(classifyAgentFailure('  ')).toBeUndefined();
  });
});

describe('verdictFailure', () => {
  it('gives a run that finished no failure', () => {
    expect(verdictFailure('COMPLETED', 'whatever')).toBeUndefined();
    expect(verdictFailure('APPROVED', '401 unauthorized')).toBeUndefined();
  });

  it('never says a BLOCKED or NEEDS_FIXES run did not finish, but keeps a known cause', () => {
    expect(verdictFailure('BLOCKED', 'No code changed. The task API does not exist yet.')).toBeUndefined();
    expect(verdictFailure('NEEDS_FIXES', 'Two criteria fail.')).toBeUndefined();
    expect(verdictFailure('BLOCKED', 'Claude Code: authentication_error, please log in')?.kind).toBe('signed-out');
  });

  it('still explains runs that did not reach a verdict', () => {
    expect(verdictFailure('UNKNOWN', 'No verdict within 20m')?.kind).toBe('no-verdict');
    expect(verdictFailure('UNKNOWN', 'something odd')?.title).toBe('The agent run did not finish');
    expect(verdictFailure(undefined, 'something odd')?.kind).toBe('unknown');
  });
});

describe('doneRefusedFailure', () => {
  it('turns a refused move to Done into the same fixes on the card', () => {
    expect(doneRefusedFailure(['story-done-validation: Requirement FR-2 ("Refund") has no test case verifying it'])).toEqual({
      kind: 'done-blocked', title: 'Done is blocked',
      detail: 'story-done-validation: Requirement FR-2 ("Refund") has no test case verifying it', actions: ['draft-tests'],
    });
  });

  it("reads the store's refusal too, as the card page's Approve and mark done gets it", () => {
    expect(doneRefusedFailure(['Blocked by policies: story-done-validation — story-done-validation: Requirement NFR-2 ("Concurrent Users") has no test case verifying it'])).toEqual({
      kind: 'done-blocked', title: 'Done is blocked',
      detail: 'story-done-validation: Requirement NFR-2 ("Concurrent Users") has no test case verifying it', actions: ['draft-tests'],
    });
    expect(doneRefusedFailure(['Blocked by policies: relational-guards — story is blocked'])).toBeUndefined();
  });

  it('ignores refusals that are not the Done gate', () => {
    expect(doneRefusedFailure(['Concurrency lock held by Crafter'])).toBeUndefined();
    expect(doneRefusedFailure([])).toBeUndefined();
  });
});

describe('doneBlockedFailure', () => {
  it("reads the board's Done gate refusal, keeping its reasons", () => {
    expect(doneBlockedFailure('Blocked by policies: story-done-validation — story-done-validation: Requirement NFR-2 has no test case verifying it'))
      .toEqual({ kind: 'done-blocked', title: 'Approved, but Done is blocked', detail: 'story-done-validation: Requirement NFR-2 has no test case verifying it', actions: ['draft-tests', 'open-output'] });
    expect(doneBlockedFailure('Blocked by policies: relational-guards')).toMatchObject({ detail: 'relational-guards', actions: ['show-problems', 'open-output'] });
    expect(doneBlockedFailure('git add failed')).toBeUndefined();
  });

  it('offers to open the failing test cases and retry when the gate names failing tests', () => {
    expect(doneBlockedFailure('Blocked by policies: story-done-validation — Test case TC-3 ("Refund") is failing; Requirement FR-2 ("Refund") has no test case verifying it')?.actions)
      .toEqual(['draft-tests', 'open-tests', 'retry', 'open-output']);
    expect(doneBlockedFailure('Blocked by policies: story-done-validation — Requirement FR-1 ("Order") is covered only by empty draft test case TC-1: describe what it checks')?.actions)
      .toEqual(['open-tests', 'open-output']);
  });
});
