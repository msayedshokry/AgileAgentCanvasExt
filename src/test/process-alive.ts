// ─── Test helper: is a process still there? ─────────────────────────────────
// Signal 0 checks for existence without touching the process.
//
// A SIGKILLed process on Linux/macOS stays in the process table (a zombie)
// until its parent reaps it, which Node does a moment later on the event
// loop. So "the agent was stopped" must be checked by polling, e.g.
//   await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
// not by asserting the instant after the kill. (taskkill on Windows is
// synchronous, which is why the instant check only ever passed there.)

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
