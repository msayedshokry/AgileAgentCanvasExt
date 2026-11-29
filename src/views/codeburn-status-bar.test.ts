// The Codeburn status bar: today's spend, and the last total with a warning when a refresh fails.
import { describe, it, expect } from 'vitest';
import { statusView } from './codeburn-status-bar';

describe('the Codeburn status bar', () => {
  it("shows today's spend, with calls and the month in the tooltip (codeburn 0.9 JSON)", () => {
    const view = statusView({ currency: 'USD', today: { cost: 286.82, calls: 2338 }, month: { cost: 5729.7, calls: 55780 } }, undefined, undefined);
    expect(view.text).toBe('$(flame) $286.82');
    expect(view.tooltip).toContain('Today: $286.82 (2,338 calls)');
    expect(view.tooltip).toContain('This month: $5,729.70');
    expect(view.last).toEqual({ today: 286.82, month: 5729.7, calls: 2338 });
  });

  it('reads the older shape too', () => {
    expect(statusView({ cost: { total: 3.5 } }, undefined, undefined).text).toBe('$(flame) $3.50');
  });

  it("keeps the last total with a warning when a refresh fails, and says why", () => {
    const view = statusView(undefined, 'codeburn: OpenCode database is missing expected tables (session). Run OpenCode once…', { today: 12 });
    expect(view.text).toBe('$(flame) $12.00 $(warning)');
    expect(view.tooltip).toContain('Codeburn could not refresh: OpenCode database is missing expected tables');
    expect(view.tooltip).toContain('Showing the last total ($12.00 today)');
    expect(view.last).toBeUndefined();
    expect(view.problem).toMatch(/^OpenCode database/);
  });

  it('shows a warning, not "error", when it has never refreshed', () => {
    const view = statusView(undefined, 'Timed out after 90000ms', undefined);
    expect(view.text).toBe('$(flame) Codeburn $(warning)');
    expect(view.text).not.toMatch(/error/i);
  });
});
