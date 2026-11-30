// ─── Reload after artifact files change outside VS Code ─────────────────────
// An agent CLI, git pull or another editor can rewrite the artifact files.
// The canvas used to show a "reload" badge and keep the old data until the
// user clicked it, so the Problems panel and Next Up disagreed with the `aac`
// CLI and the git hook, which read the files. Now, when nothing in memory is
// unsaved, the store reloads by itself shortly after the last change.
//
// Changes are debounced (a checkout touches many files). Changes that arrive
// just after a reload are ignored: a reload can itself write (layout
// migrations), and those writes must not start another reload. When the
// reload cannot run after all (the user edited something in the meantime),
// `onSkipped` fires so the caller can show the reload badge instead — the
// change must never be dropped silently, or the next save would overwrite it.

export interface ExternalReloadOptions {
  /** Reload the store from disk. */
  reload: () => Promise<void>;
  /** May we reload right now (setting on, nothing unsaved, not mid-save)? */
  canReload: () => boolean;
  /** A scheduled reload could not run: tell the user files changed. */
  onSkipped: () => void;
  debounceMs?: number;
  /** Ignore change events this long after a reload finishes. */
  cooldownMs?: number;
  /** While canReload() says no: try again this often, this many times, before onSkipped. */
  retryMs?: number;
  maxRetries?: number;
  now?: () => number;
  onError?: (err: unknown) => void;
}

/** scheduled — a reload will run; ignored — it is the echo of a reload in progress. */
export type NotifyResult = 'scheduled' | 'ignored';

const DEFAULT_DEBOUNCE_MS = 1000;
const DEFAULT_COOLDOWN_MS = 3000;
/** Reloads in a row, each set off during the previous one's cooldown, before giving up to the badge. */
const MAX_CHAINED_RELOADS = 3;
const DEFAULT_RETRY_MS = 1000;
const DEFAULT_MAX_RETRIES = 5;

export class ExternalReloader {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reloading = false;
  private quietUntil = 0;
  private chained = 0;
  private retries = 0;

  constructor(private readonly opts: ExternalReloadOptions) {}

  private get now(): number {
    return (this.opts.now ?? Date.now)();
  }

  /**
   * A file changed on disk. A change during the cooldown after a reload may
   * be that reload's own writes or a real edit: it is reloaded once the
   * cooldown ends (reloading our own writes is harmless). If reloads keep
   * setting each other off, the badge takes over.
   */
  notify(): NotifyResult {
    if (this.reloading) return 'ignored';
    this.retries = 0;
    const inCooldown = this.now < this.quietUntil;
    this.chained = inCooldown ? this.chained : 0;
    const delay = (inCooldown ? this.quietUntil - this.now : 0) + (this.opts.debounceMs ?? DEFAULT_DEBOUNCE_MS);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.run(inCooldown); }, delay);
    return 'scheduled';
  }

  private async run(chainedReload: boolean): Promise<void> {
    this.timer = undefined;
    if (chainedReload && ++this.chained >= MAX_CHAINED_RELOADS) {
      this.chained = 0;
      this.opts.onSkipped();
      return;
    }
    if (!this.opts.canReload()) {
      // A save, a load or an edit is in progress: wait for it, then give up to the badge.
      if (this.retries < (this.opts.maxRetries ?? DEFAULT_MAX_RETRIES)) {
        this.retries++;
        this.timer = setTimeout(() => { void this.run(false); }, this.opts.retryMs ?? DEFAULT_RETRY_MS);
        return;
      }
      this.retries = 0;
      this.opts.onSkipped();
      return;
    }
    this.retries = 0;
    this.reloading = true;
    try {
      await this.opts.reload();
    } catch (err) {
      this.opts.onError?.(err);
      this.opts.onSkipped();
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
