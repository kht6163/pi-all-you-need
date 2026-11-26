/**
 * A semaphore whose wait a signal can end (Stage 5.5e, review S6): the host git's steps (src/git-host.ts), gh's calls
 * (src/github.ts) and an MCP server's tool calls (src/mcp/manager.ts, one per instance) had copies of it. A leaf.
 *
 * take() waits while `limit` slots are taken, in the order the waits began; a signal that aborts during a wait ends it
 * (it leaves the queue and rejects with the signal's reason, or Error("aborted") when there is none). give() frees a
 * slot and wakes the first waiter, which looks again (a take that came meanwhile may have the slot: it waits again, last).
 */
export class Semaphore {
  #running = 0;
  readonly #waiting: (() => void)[] = [];
  constructor(readonly limit: number) {}
  /** The slots taken now. */
  get running(): number { return this.#running; }
  async take(signal?: AbortSignal): Promise<void> {
    while (this.#running >= this.limit) {
      await new Promise<void>((resolve, reject) => {
        const go = () => { signal?.removeEventListener("abort", stop); resolve(); };
        const stop = () => { const i = this.#waiting.indexOf(go); if (i >= 0) this.#waiting.splice(i, 1); reject(signal!.reason ?? new Error("aborted")); };
        this.#waiting.push(go);
        signal?.addEventListener("abort", stop, { once: true });
      });
    }
    this.#running++;
  }
  give(): void { this.#running--; this.#waiting.shift()?.(); }
}
