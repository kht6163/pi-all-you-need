// Newline-delimited lines from byte chunks, for every JSON-lines reader: an MCP stdio server's stdout (src/mcp/stdio.ts,
// ssh-stdio.ts), the file helper's answers (src/fs-pool.ts) and requests (src/fs-helper.ts, the SSH helper's fs mode
// src/ssh/remote-fs.ts — this file is in its bundle: no imports). (Stage 11.4r, AU3 #14: moved here from
// src/mcp/stdio.ts; the file helper's readers looked for "\n" from their buffer's start again with each chunk, and
// copied the rest of it for each line: a 10 MiB answer in 64 KiB chunks went over about 1 GB.)

/** Thrown by LineSplitter.push when a line (or an unfinished buffer) passes the cap; the buffer is dropped. */
export class LineTooLong extends Error {}
/**
 * Newline-delimited lines from byte chunks, O(n): only a new chunk is scanned for "\n"; an unfinished line waits as a
 * list of chunks and is joined once, when its "\n" comes. "\r" before the "\n" is dropped. A line or an unfinished
 * buffer over `max` bytes throws LineTooLong (the buffer is dropped).
 */
export class LineSplitter {
  private parts: Uint8Array[] = [];
  private size = 0;
  private dec = new TextDecoder();
  constructor(private max: number) {}
  get pending(): number { return this.size; }
  push(chunk: Uint8Array): string[] {
    const out: string[] = [];
    let at = 0;
    for (let nl = chunk.indexOf(10, at); nl >= 0; nl = chunk.indexOf(10, at)) {
      const n = nl - at;
      if (this.size + n > this.max) { this.parts = []; this.size = 0; throw new LineTooLong(`a line over ${this.max} bytes`); }
      let line: Uint8Array = chunk.subarray(at, nl);
      if (this.parts.length) { this.parts.push(line); line = Buffer.concat(this.parts, this.size + n); this.parts = []; this.size = 0; }
      let text = this.dec.decode(line);
      if (text.endsWith("\r")) text = text.slice(0, -1);
      out.push(text);
      at = nl + 1;
    }
    if (at < chunk.length) {
      const rest = chunk.slice(at);
      if (this.size + rest.length > this.max) { this.parts = []; this.size = 0; throw new LineTooLong(`a line over ${this.max} bytes`); }
      this.parts.push(rest);
      this.size += rest.length;
    }
    return out;
  }
}
