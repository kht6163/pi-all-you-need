/**
 * Reading a body with a byte cap (Stage 5.5k, review S6): the copies that read a whole body and refuse it once it is
 * over the cap — a request's body (src/server.ts readBody, src/webhooks.ts readBytes with its deadline), a response's
 * (src/provider.ts and src/endpoints.ts readCapped, with the declared Content-Length first; the MCP registry's answer in
 * src/mcp/install.ts) — are readAllCapped / readResponseCapped. The readers with other meanings stay where they are:
 * the tail-keeping pipe read (src/github.ts drain), the per-chunk consumer
 * (src/git-host.ts consumeAll), the head an error answer shows (src/mcp/fetch.ts readCapped), a project run's output
 * (src/project-runner.ts collect). readCapped: a process's pipe, its head kept and cut short (ssh, the host's own
 * programs: src/ssh/run.ts, src/host-launch.ts). PIPE_GRACE_MS: how long a process's pipes may stay open after it
 * exited (gh, ssh). No imports.
 */

/** How long the pipes may stay open after a host process (gh, ssh, git) exited or was killed. */
export const PIPE_GRACE_MS = 1000;

/**
 * Reads a stream to its end, keeping at most `max` bytes (the rest is drained, `more` set). `cut` settles: the reading
 * stops there (a child left outside the group holding the pipe does not keep the caller waiting).
 */
export async function readCapped(s: ReadableStream<Uint8Array> | null | undefined, max: number, cut?: Promise<unknown>): Promise<{ bytes: Uint8Array; more: boolean }> {
  if (!s) return { bytes: new Uint8Array(), more: false };
  const parts: Uint8Array[] = [];
  let n = 0, more = false;
  const reader = s.getReader();
  const stop = cut?.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await (stop ? Promise.race([reader.read(), stop]) : reader.read());
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      const c = got.value;
      if (n >= max) { more = true; continue; }
      const take = c.subarray(0, max - n);
      parts.push(take);
      n += take.byteLength;
      if (take.byteLength < c.byteLength) more = true;
    }
  } catch {} finally { try { reader.releaseLock(); } catch {} }
  return { bytes: Buffer.concat(parts), more };
}

/**
 * Every byte of `stream` (none: an empty buffer), or "over" once more than `max` came (a body that declares no length
 * is counted while it is read, never kept past the cap), or with `timeoutMs` "timeout" when it takes longer; the read
 * is cancelled either way. A read error is thrown as it is.
 */
export async function readAllCapped(stream: ReadableStream<Uint8Array> | null | undefined, max: number, timeoutMs?: number): Promise<Buffer | "over" | "timeout"> {
  if (!stream) return Buffer.alloc(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const late = timeoutMs === undefined ? undefined : new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
  try {
    for (;;) {
      const got = late ? await Promise.race([reader.read(), late]) : await reader.read();
      if (got === "timeout") { await reader.cancel().catch(() => {}); return "timeout"; }
      if (got.done) break;
      n += got.value.byteLength;
      if (n > max) { await reader.cancel().catch(() => {}); return "over"; }
      chunks.push(got.value);
    }
  } finally { clearTimeout(timer); }
  return Buffer.concat(chunks, n);
}

/**
 * A response's body as text within `cap` bytes: a declared Content-Length over it is refused before reading (the body
 * cancelled), and so is a body that turns out longer; `tooLarge` makes the error thrown.
 */
export async function readResponseCapped(res: Response, cap: number, tooLarge: () => Error): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > cap) { await res.body?.cancel().catch(() => {}); throw tooLarge(); }
  if (!res.body) return "";
  const got = await readAllCapped(res.body, cap);
  if (got === "over") throw tooLarge();
  return new TextDecoder().decode(got as Buffer);
}
