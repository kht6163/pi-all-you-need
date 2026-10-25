// A remote helper that breaks the protocol on purpose (Stage 3.9d): the helper client must cut it off instead of
// trusting it. Run as `bun hostile-helper.ts <case>` through a test channel (tests/helpers/ssh-helper.ts); it reads the
// first input like the real helper (a params frame, or the fs mode's start line), writes the sync line, then misbehaves:
// - frame modes: junk (no sync line in 64 KiB), type (an unknown frame type), huge (a header announcing a payload over
//   the cap, then silence), caps (more stdout than maxBytes), skip (an `s` frame without a window), exit (an `x` of the
//   wrong shape), early (output before `r`), window (an output frame over the window), silent (never answers again,
//   ignores `k`), noexit (ends without `x`);
// - fs mode: fs-id (answers with another id), fs-extra (an extra line after an answer), fs-b64 ({__b64} where text is
//   due), fs-outside (a path outside the root), fs-long (one very long line), fs-junk (no sync line).
const mode = process.argv[2] ?? "";
const out = (b: Uint8Array | string) => process.stdout.write(b);
const frame = (type: string, payload: Uint8Array | string = new Uint8Array(0)) => {
  const body = typeof payload === "string" ? new TextEncoder().encode(payload) : payload;
  const f = new Uint8Array(5 + body.length);
  f[0] = type.charCodeAt(0);
  new DataView(f.buffer).setUint32(1, body.length);
  f.set(body, 5);
  return f;
};
const hold = () => setInterval(() => {}, 1000);

let buf = new Uint8Array(0);
process.stdin.on("data", (c: Uint8Array) => {
  const all = new Uint8Array(buf.length + c.length);
  all.set(buf); all.set(c, buf.length);
  buf = all;
  if (started) return;
  if (mode.startsWith("fs-")) {
    const nl = buf.indexOf(10);
    if (nl < 0) return;
    started = true;
    const first = JSON.parse(new TextDecoder().decode(buf.subarray(0, nl)));
    buf = buf.subarray(nl + 1);
    fs(first.nonce);
    return;
  }
  if (buf.length < 5) return;
  const len = new DataView(buf.buffer, buf.byteOffset).getUint32(1);
  if (buf.length < 5 + len) return;
  started = true;
  framed(JSON.parse(new TextDecoder().decode(buf.subarray(5, 5 + len))));
});
let started = false;

function framed(p: any) {
  if (mode === "junk") { out("x".repeat(70_000)); hold(); return; }
  out(`piayn-sync ${p.nonce}\n`);
  const ready = frame("r", JSON.stringify({ ok: true }));
  switch (mode) {
    case "type": out(ready); out(frame("Z", "?")); break;
    case "huge": { out(ready); const h = new Uint8Array(5); h[0] = "o".charCodeAt(0); new DataView(h.buffer).setUint32(1, 16 * 1024 * 1024 + 1); out(h); break; }
    case "caps": out(ready); out(frame("o", "a".repeat(p.maxBytes))); out(frame("o", "b")); break;
    case "skip": out(ready); out(frame("s", JSON.stringify({ stream: "stdout", skipped: { bytes: 1, newlines: 0, endsWithNewline: false } }))); break;
    case "exit": out(ready); out(frame("x", JSON.stringify({ code: "0", signal: null, truncated: false, timedOut: false }))); break;
    case "early": out(frame("o", "too soon")); out(ready); break;
    case "window": out(ready); out(frame("o", "w".repeat(p.window.maxBytes + 5))); break;
    case "silent": out(ready); break;
    case "noexit": out(ready); out(frame("o", "bye")); setTimeout(() => process.exit(0), 50); return;
  }
  hold();
}

function fs(nonce: string) {
  if (mode === "fs-junk") { out("y".repeat(70_000)); hold(); return; }
  out(`piayn-sync ${nonce}\n${JSON.stringify({ ready: true })}\n`);
  let text = "";
  const onLine = (line: string) => {
    const msg = JSON.parse(line);
    if (msg.m === "ping") return;
    const reply = (r: unknown, id = msg.id) => out(`${JSON.stringify({ id, r })}\n`);
    switch (mode) {
      case "fs-id": reply({ ok: true, value: "x" }, msg.id + 1); break;
      case "fs-extra": reply({ ok: true, value: "x" }); reply({ ok: true, value: "late" }); break;
      case "fs-b64": reply({ ok: true, value: { __b64: "aGk=" } }); break;
      case "fs-outside": reply({ ok: true, value: "/etc/passwd" }); break;
      case "fs-long": out(`${"z".repeat(5000)}\n`); break;
    }
  };
  const take = () => {
    let i: number;
    while ((i = text.indexOf("\n")) >= 0) { const l = text.slice(0, i); text = text.slice(i + 1); if (l) onLine(l); }
  };
  text = new TextDecoder().decode(buf);
  take();
  process.stdin.removeAllListeners("data");
  process.stdin.on("data", (c: Uint8Array) => { text += new TextDecoder().decode(c); take(); });
  hold();
}
process.stdin.on("end", () => process.exit(0));
