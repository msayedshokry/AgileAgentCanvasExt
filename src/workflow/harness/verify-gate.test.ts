import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runVerifyCommand, verifyCommandProblem, verifyFixRequest } from './verify-gate';

const node = JSON.stringify(process.execPath);

describe('runVerifyCommand', () => {
  it('passes on exit 0 and keeps the output tail', async () => {
    const r = await runVerifyCommand(`${node} -e "console.log('all good')"`, os.tmpdir());
    expect(r).toMatchObject({ passed: true, exitCode: 0, timedOut: false });
    expect(r.tail).toContain('all good');
  });

  it('fails on a non-zero exit and turns it into a fix request', async () => {
    const r = await runVerifyCommand(`${node} -e "console.error('2 tests failed'); process.exit(3)"`, os.tmpdir());
    expect(r).toMatchObject({ passed: false, exitCode: 3 });
    const fix = verifyFixRequest(r);
    expect(fix.failing_criterion).toMatch(/exit 3/);
    expect(fix.reproduction).toContain('2 tests failed');
  });

  it('kills a command that runs past the timeout', async () => {
    const r = await runVerifyCommand(`${node} -e "setTimeout(() => {}, 60000)"`, os.tmpdir(), 800);
    expect(r.timedOut).toBe(true);
    expect(r.passed).toBe(false);
    expect(verifyFixRequest(r).failing_criterion).toMatch(/timed out/);
  }, 20_000);

  it('stops when aborted', async () => {
    const ac = new AbortController();
    const p = runVerifyCommand(`${node} -e "setTimeout(() => {}, 60000)"`, os.tmpdir(), 60_000, ac.signal);
    setTimeout(() => ac.abort(), 300);
    expect((await p).passed).toBe(false);
  }, 20_000);
});

describe('verifyCommandProblem', () => {
  const folder = (pkg?: unknown): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-verify-'));
    if (pkg !== undefined) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
    return dir;
  };

  it('npm test needs a package.json with a test script', () => {
    expect(verifyCommandProblem('npm test', folder())).toBe('there is no package.json');
    expect(verifyCommandProblem('npm test', folder({ name: 'x' }))).toBe('package.json has no "test" script');
    expect(verifyCommandProblem('npm run test -- --ci', folder({ scripts: {} }))).toBe('package.json has no "test" script');
    expect(verifyCommandProblem('yarn test', folder({ scripts: { test: 'vitest' } }))).toBeNull();
    expect(verifyCommandProblem('pnpm test', folder({ scripts: { test: 'vitest' } }))).toBeNull();
  });

  it('a named script must exist too', () => {
    expect(verifyCommandProblem('npm run test:unit', folder({ scripts: { test: 'x' } }))).toBe('package.json has no "test:unit" script');
    expect(verifyCommandProblem('npm run test:unit', folder({ scripts: { 'test:unit': 'x' } }))).toBeNull();
  });

  it('leaves other commands to run (their own errors are real failures)', () => {
    expect(verifyCommandProblem('pytest -q', folder())).toBeNull();
    expect(verifyCommandProblem('cargo test', folder())).toBeNull();
    expect(verifyCommandProblem('npm ci && npm test', folder({ scripts: { test: 'x' } }))).toBeNull();
  });

  it('an unreadable package.json is a problem, not a crash', () => {
    const dir = folder();
    fs.writeFileSync(path.join(dir, 'package.json'), '{ not json');
    expect(verifyCommandProblem('npm test', dir)).toBe('package.json could not be read');
  });
});
