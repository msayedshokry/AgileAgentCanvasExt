import { afterEach, describe, expect, it } from 'vitest';
import { resolveTool } from './git-cli';
import { allowSmokeHooks, smokeHooksOn } from '../../utils/smoke-hooks';

const smokeEnv = { AAC_SMOKE_OUT: '/tmp/out.json', AAC_SMOKE_GH: '/tmp/fake-gh.js' };

afterEach(() => allowSmokeHooks(false));

describe('resolveTool', () => {
  it('runs tools as named by default', () => {
    expect(resolveTool('gh', ['issue', 'list'], {})).toEqual(['gh', ['issue', 'list']]);
    expect(resolveTool('git', ['status'], smokeEnv)).toEqual(['git', ['status']]);
  });

  it('ignores the smoke variables in a production-mode extension', () => {
    allowSmokeHooks(false);
    expect(smokeHooksOn(smokeEnv)).toBe(false);
    expect(resolveTool('gh', ['--version'], smokeEnv)).toEqual(['gh', ['--version']]);
  });

  it('runs gh through the stand-in in a development/test host that a smoke run started', () => {
    allowSmokeHooks(true);
    expect(resolveTool('gh', ['--version'], smokeEnv)).toEqual(['node', ['/tmp/fake-gh.js', '--version']]);
    // Without the smoke run's output variable, even a development host uses the real gh.
    expect(resolveTool('gh', ['--version'], { AAC_SMOKE_GH: '/tmp/fake-gh.js' })).toEqual(['gh', ['--version']]);
  });
});
