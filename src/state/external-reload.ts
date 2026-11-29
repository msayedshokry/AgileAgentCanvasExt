// ─── Reload after artifact files change outside VS Code ─────────────────────
// An agent CLI, git pull or another editor can rewrite the artifact files.
// The canvas used to show a "reload" badge and keep the old data until the
// user clicked it, so the Problems panel and Next Up disagreed with the `aac`
// CLI and the git hook, which read the files. Now, when nothing in memory is
// unsaved, the store reloads by itself shortly after the last change.
//
// Changes are debounced (a checkout touches many files), and changes that
// arrive just after a reload are ignored: a reload can itself write (layout
// migrations), and those writes must not start another reload.

export interface ExternalReloadOptions {
  /** Reload the store from disk. */
  reload: () => Promise<void>;
  /** May we reload right now (setting on, nothing unsaved, not mid-save)? */
  canReload: () => boolean;
  debounceMs?: number;
  /** Ignore change events this long after a reload finishes. */
  cooldownMs?: number;
  now?: () => number;
  onError?: (err: unknown) => void;
}

const DEFAULT_DEBOUNCE_MS = 1000;
const DEFAULT_COOLDOWN_MS = 3000;

export class ExternalReloader {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reloading = false;
  private quietUntil = 0;

  constructor(private readonly opts: ExternalReloadOptions) {}

  private get now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /** A file changed on disk. Returns true when a reload was scheduled. */
  notify(): boolean {
    if (this.reloading || this.now < this.quietUntil) return false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.run(); }, this.opts.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    return true;
  }

  private async run(): Promise<void> {
    this.timer = undefined;
    if (!this.opts.canReload()) return;
    this.reloading = true;
    try {
      await this.opts.reload();
    } catch (err) {
      this.opts.onError?.(err);
    } finally {
      this.reloading = false;
      this.quietUntil = this.now + (this.opts.cooldownMs ?? DEFAULT_COOLDOWN_MS);
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
