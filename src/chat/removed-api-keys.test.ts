// The extension keeps no API keys: what older versions stored is removed once.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as vscode from 'vscode';
import { OLD_SECRET_KEY, removeOldApiKeys, retireApiKeys, REMOVED_NOTICE } from './removed-api-keys';

const G = vscode.ConfigurationTarget?.Global ?? 1;
const W = vscode.ConfigurationTarget?.Workspace ?? 2;

/** Settings with global and workspace values, recording what was cleared. */
function fakeSettings(values: Record<string, { globalValue?: unknown; workspaceValue?: unknown }>) {
  const cleared: Array<[string, unknown]> = [];
  const cfg = {
    get: (_k: string, d: unknown) => d,
    inspect: (key: string) => values[key] ?? {},
    update: vi.fn(async (key: string, value: unknown, target: unknown) => {
      if (value === undefined) cleared.push([key, target]);
    }),
  };
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue(cfg as never);
  return cleared;
}

function fakeSecrets(stored?: string) {
  let value = stored;
  return {
    get: vi.fn(async () => value),
    delete: vi.fn(async () => { value = undefined; }),
  } as unknown as vscode.SecretStorage & { delete: ReturnType<typeof vi.fn> };
}

beforeEach(() => vi.clearAllMocks());

describe('retiring API keys', () => {
  it('removes the stored key, key settings and a provider that needed one', async () => {
    const cleared = fakeSettings({
      apiKey: { globalValue: 'sk-old' },
      modelId: { workspaceValue: 'gpt-4o' },
      aiProvider: { globalValue: 'anthropic' },
    });
    const secrets = fakeSecrets('sk-ant-123');
    const removed = await removeOldApiKeys(secrets);
    expect(secrets.delete).toHaveBeenCalledWith(OLD_SECRET_KEY);
    expect(removed).toEqual({ secret: true, settings: ['apiKey', 'modelId'], provider: 'anthropic' });
    expect(cleared).toEqual([['apiKey', G], ['modelId', W], ['aiProvider', G]]);
  });

  it('keeps a provider that needs no key (Copilot, Antigravity, OMP)', async () => {
    const cleared = fakeSettings({ aiProvider: { globalValue: 'copilot', workspaceValue: 'omp' } });
    expect(await removeOldApiKeys(fakeSecrets())).toEqual({ secret: false, settings: [], provider: undefined });
    expect(cleared).toEqual([]);
  });

  it('says so once when something was removed, and stays quiet otherwise', async () => {
    fakeSettings({});
    await retireApiKeys({ secrets: fakeSecrets() } as never);
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    fakeSettings({ baseUrl: { globalValue: 'http://localhost:11434' } });
    await retireApiKeys({ secrets: fakeSecrets() } as never);
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(REMOVED_NOTICE);
  });
});
