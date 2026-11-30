// ─── Unit tests: telling the store's own saves from outside changes ─────────

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { markOwnWrite } from './own-writes';
import { changeOrigin } from './own-write-check';

describe('changeOrigin', () => {
  it('is own right after the store wrote the file, external once someone else rewrites it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-origin-'));
    try {
      const file = path.join(dir, 'story.json');
      fs.writeFileSync(file, '{"title":"a"}');
      markOwnWrite(file);
      expect(changeOrigin(file)).toBe('own');
      await new Promise(r => setTimeout(r, 20));
      fs.writeFileSync(file, '{"title":"changed by an agent"}');
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // make sure the mtime moves on coarse clocks
      expect(changeOrigin(file)).toBe('external');
      expect(changeOrigin(path.join(dir, 'gone.json'))).toBe('unknown');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
