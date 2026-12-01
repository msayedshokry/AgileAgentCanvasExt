import { describe, it, expect } from 'vitest';
import { hasBoardActions, LIMITS, NO_BOARD_ACTIONS, sanitizeBoardActions, sanitizeLeadPlan } from './board-actions';

describe('sanitizeBoardActions', () => {
  it('keeps test results with a valid id and status (last result per id wins) and valid DoD ids', () => {
    const { value, dropped } = sanitizeBoardActions({
      testResults: [
        { id: 'TC-1', status: 'PASS' }, { id: 'TC-2', status: 'failed' }, { id: 'TC-1', status: 'fail' },
        { id: 'TC-3', status: 'flaky' }, { id: '../x', status: 'passed' }, 'TC-4',
      ],
      dodConfirmed: ['DOD-1', ' DOD-1 ', 'bad id', 7],
    });
    expect(value.testResults).toEqual([{ id: 'TC-1', status: 'failed' }, { id: 'TC-2', status: 'failed' }]);
    expect(value.dodConfirmed).toEqual(['DOD-1']);
    expect(dropped).toHaveLength(5);
    expect(hasBoardActions({ questions: [], proposals: [], dodConfirmed: ['DOD-1'] })).toBe(true);
  });

  it('caps test results', () => {
    const many = Array.from({ length: LIMITS.testResults + 2 }, (_, i) => ({ id: `TC-${i}`, status: 'passed' }));
    const { value, dropped } = sanitizeBoardActions({ testResults: many });
    expect(value.testResults).toHaveLength(LIMITS.testResults);
    expect(dropped).toEqual([`2 test results over the limit of ${LIMITS.testResults}`]);
  });

  it('reads questions, proposals, handoff and notes', () => {
    const { value, dropped } = sanitizeBoardActions({
      questions: [{ text: ' Minimum password length: 8 or 12? ' }, 'Plain string question'],
      proposals: [{ title: 'Add rate limiting', description: 'On /login', why: 'Out of scope here' }],
      handoff: { to: 'reviewer', note: 'Check the error states' },
      notes: 'Used src/auth/rules.ts',
    });
    expect(value).toEqual({
      questions: ['Minimum password length: 8 or 12?', 'Plain string question'],
      proposals: [{ title: 'Add rate limiting', description: 'On /login', why: 'Out of scope here' }],
      handoff: { to: 'reviewer', note: 'Check the error states' },
      notes: 'Used src/auth/rules.ts',
    });
    expect(dropped).toEqual([]);
    expect(hasBoardActions(value)).toBe(true);
  });

  it('reads up to the limit of memory lessons, trimmed and capped', () => {
    const { value, dropped } = sanitizeBoardActions({ memory: [' Use pnpm. ', 7, '', 'y'.repeat(900), 'c', 'd'] });
    expect(value.memory).toHaveLength(LIMITS.memory);
    expect(value.memory?.[0]).toBe('Use pnpm.');
    expect(value.memory?.[1]).toHaveLength(LIMITS.memoryChars);
    expect(dropped).toEqual(['1 memory items over the limit of 3']);
    expect(hasBoardActions(value)).toBe(true);
  });

  it('treats a missing block as no actions', () => {
    expect(sanitizeBoardActions(undefined)).toEqual({ value: NO_BOARD_ACTIONS, dropped: [] });
    expect(hasBoardActions(NO_BOARD_ACTIONS)).toBe(false);
  });

  it('caps counts and lengths, and says what it dropped', () => {
    const { value, dropped } = sanitizeBoardActions({
      questions: ['a', 'b', 'c', 'd', 'e'],
      proposals: [{ title: 'One' }, { title: 'one' }, { description: 'no title' }],
      notes: 'x'.repeat(5000),
    });
    expect(value.questions).toHaveLength(LIMITS.questions);
    expect(value.proposals).toEqual([{ title: 'One' }]);
    expect(value.notes).toHaveLength(LIMITS.notesChars);
    expect([...dropped].sort()).toEqual(['2 questions over the limit of 3', 'a duplicate proposal "one"', 'a proposal without a title']);
  });

  it('rejects a handoff to something that is not an agent id, and junk blocks', () => {
    expect(sanitizeBoardActions({ handoff: { to: 'rm -rf /' } }).dropped).toEqual(['a handoff without a valid agent id']);
    expect(sanitizeBoardActions('nope').dropped).toEqual(['the "board" block was not an object']);
  });
});

describe('sanitizeLeadPlan', () => {
  it('reads stories, assignments and next', () => {
    const { value, dropped } = sanitizeLeadPlan({
      stories: [{ ref: 'a', title: 'Login form', acceptance: ['Shows errors', ''] }],
      assign: [{ card: 'a', to: 'dev', why: 'UI work' }, { card: 'S-12', to: 'reviewer' }],
      next: 'wait',
    });
    expect(value).toEqual({
      stories: [{ ref: 'a', title: 'Login form', acceptance: ['Shows errors'] }],
      assign: [{ card: 'a', to: 'dev', why: 'UI work' }, { card: 'S-12', to: 'reviewer' }],
      next: 'wait',
    });
    expect(dropped).toEqual([]);
  });

  it('drops stories without a unique ref, assignments without a target, and unknown next values', () => {
    const { value, dropped } = sanitizeLeadPlan({
      stories: [{ ref: 'a', title: 'One' }, { ref: 'a', title: 'Dup' }, { title: 'No ref' }],
      assign: [{ card: 'a' }],
      next: 'done',
    });
    expect(value?.stories.map((s) => s.ref)).toEqual(['a']);
    expect(value?.assign).toEqual([]);
    expect(value?.next).toBe('wait');
    expect(dropped).toHaveLength(4);
  });

  it('is absent when the agent wrote no lead block', () => {
    expect(sanitizeLeadPlan(undefined)).toEqual({ value: undefined, dropped: [] });
  });
});

describe('sanitizeBoardActions: questions for teammates', () => {
  it('turns a question with "to" into a consult, and keeps the rest for the user', () => {
    const { value } = sanitizeBoardActions({ questions: [
      { text: 'Which table holds sessions?', to: 'architect', context: 'Searched src/db' },
      { text: 'Minimum password length?' },
      { text: 'Ship it?', to: 'user' },
      'Plain question',
    ] });
    expect(value.consults).toEqual([{ to: 'architect', question: 'Which table holds sessions?', context: 'Searched src/db' }]);
    expect(value.questions).toEqual(['Minimum password length?', 'Ship it?', 'Plain question']);
    expect(hasBoardActions({ ...NO_BOARD_ACTIONS, consults: value.consults })).toBe(true);
  });

  it('caps the questions for teammates and says so', () => {
    const { value, dropped } = sanitizeBoardActions({ questions: Array.from({ length: LIMITS.consults + 1 }, (_, i) => ({ text: `Q${i}`, to: 'architect' })) });
    expect(value.consults).toHaveLength(LIMITS.consults);
    expect(dropped).toEqual([`1 questions for teammates over the limit of ${LIMITS.consults}`]);
  });
});
