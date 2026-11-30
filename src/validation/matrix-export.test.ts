import { describe, it, expect, vi } from 'vitest';
vi.mock('vscode', () => ({}));
import { needsDailySnapshot } from './matrix-export';
import { historyText } from './coverage';

describe('daily coverage snapshot', () => {
  it('is needed when nothing was recorded today', () => {
    const h = historyText([{ date: '2026-11-29', requirements: 1, implemented: 1, tested: 1, passing: 1 }]);
    expect(needsDailySnapshot(undefined, '2026-11-30')).toBe(true);
    expect(needsDailySnapshot(h, '2026-11-30')).toBe(true);
    expect(needsDailySnapshot(h, '2026-11-29')).toBe(false);
  });
});
