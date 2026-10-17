// Size-capped append-only log files: when a file would exceed maxBytes it is rotated to .1 (and .1 to .2, ...),
// keeping `keep` old files. Files are created 600. Callers mask lines before writing.
import { appendFileSync, existsSync, renameSync, rmSync, statSync } from "node:fs";

export function rotatingLog(path: string, opts: { maxBytes?: number; keep?: number } = {}) {
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const keep = opts.keep ?? 2;
  let size = -1;
  return (line: string) => {
    try {
      if (size < 0) size = existsSync(path) ? statSync(path).size : 0;
      const bytes = Buffer.byteLength(line) + 1;
      if (size + bytes > maxBytes && size > 0) {
        rmSync(`${path}.${keep}`, { force: true });
        for (let i = keep - 1; i >= 1; i--) if (existsSync(`${path}.${i}`)) renameSync(`${path}.${i}`, `${path}.${i + 1}`);
        if (keep >= 1) renameSync(path, `${path}.1`); else rmSync(path, { force: true });
        size = 0;
      }
      appendFileSync(path, `${line}\n`, { mode: 0o600 });
      size += bytes;
    } catch {}
  };
}
