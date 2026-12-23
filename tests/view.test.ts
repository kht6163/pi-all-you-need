// The file viewer over HTTP (Stage 2.4a, src/view.ts): GET /api/sessions/:id/view?path= (kinds text / image / dir /
// binary / too_large, masking, confinement to the project root by realpath: "..", absolute paths, symlinks out, "~"),
// GET /api/sessions/:id/raw?path= (sniffed images only, never SVG; cross-site refused; known secrets refused), GET /html
// (Stage 3.8o: an HTML file as a sandboxed document; the preview flag), GET /download (Stage 5.0p: a file's bytes as an
// attachment), and a
// worktree session resolving relative paths in its worktree. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port)
// with a temp PIAYN_HOME and HOME; reads go through the server's real file helper. Run:
//   bun test tests/view.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-view-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "view-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);
const git = (cwd: string, ...args: string[]) => hostGit(cwd, args);

const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };

// a 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

describe("GET /view and /raw", () => {
  const home = join(tmp, "home1");
  const P = join(tmp, "proj");
  const OUT = join(tmp, "outside");
  let s: Srv, sid = "";
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const r = await fetch(`${s.base}${path}`, { headers });
    const buf = new Uint8Array(await r.arrayBuffer());
    let j: any = {};
    try { j = JSON.parse(new TextDecoder().decode(buf)); } catch {}
    return { status: r.status, j, buf, type: r.headers.get("content-type") ?? "" };
  };
  const view = (path: string) => get(`/api/sessions/${sid}/view?path=${encodeURIComponent(path)}`);
  const raw = (path: string, headers: Record<string, string> = {}) => get(`/api/sessions/${sid}/raw?path=${encodeURIComponent(path)}`, headers);

  beforeAll(async () => { // a project with files and a session
    mkdirSync(join(P, "src", "deep"), { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(P, "README.md"), "# Hello\n\nSee `src/app.ts`.\n");
    writeFileSync(join(P, "src", "app.ts"), "export const x = 1;\n");
    writeFileSync(join(P, "src", "deep", `key-${SECRET}.txt`), "named after a secret\n");
    writeFileSync(join(P, "src", "deep", "plain.txt"), "plain\n");
    writeFileSync(join(P, "secret.txt"), `key=${SECRET}\nAKIA plain\n`);
    writeFileSync(join(P, "blob.bin"), Buffer.from([1, 2, 0, 3, 4]));
    writeFileSync(join(P, "big.log"), "x".repeat(512 * 1024 + 1));
    writeFileSync(join(P, "pic.png"), PNG);
    writeFileSync(join(P, "fake.png"), "not a png");
    writeFileSync(join(P, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    writeFileSync(join(P, "leak.png"), Buffer.concat([PNG, Buffer.from(SECRET)]));
    writeFileSync(join(OUT, "passwd"), "outside the project\n");
    symlinkSync(join(OUT, "passwd"), join(P, "link-out"));
    symlinkSync(OUT, join(P, "dir-out"));
    symlinkSync(join(P, "src", "app.ts"), join(P, "link-in"));
    symlinkSync(join(P, "missing"), join(P, "dangling"));
    s = await startServer({ home, env: SERVER_ENV });
    const J = { "content-type": "application/json", origin: s.base };
    const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J, body: JSON.stringify({ path: P }) })).json() as any;
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J, body: JSON.stringify({ projectId: p.project?.id ?? p.id }) })).json() as any;
    sid = String(r.id);
    expect(sid).toMatch(/^\d+$/);
  }, 40000);

  test("text: the file, its absolute path, a relative display, the extension as lang; masked", async () => {
    await maskingOn(s);
    let r = await view("src/app.ts");
    expect([r.status, r.j]).toEqual([200, { kind: "text", path: join(P, "src/app.ts"), display: "src/app.ts", size: 20, lang: "ts", text: "export const x = 1;\n", download: true }]);
    r = await view(join(P, "README.md")); // absolute, inside the root
    expect([r.j.kind, r.j.display, r.j.lang]).toEqual(["text", "README.md", "md"]);
    r = await view("./src/../secret.txt");
    expect(r.j.text).toBe("key=[REDACTED]\nAKIA plain\n");
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
    // a symlink inside the project: shown at its real place
    r = await view("link-in");
    expect([r.status, r.j.kind, r.j.path, r.j.display]).toEqual([200, "text", join(P, "src/app.ts"), "src/app.ts"]);
  });

  test("dir: dirs first, names only, symlinks marked, parent; the session's folder for an empty path", async () => {
    await maskingOn(s);
    let r = await view("");
    expect([r.status, r.j.kind, r.j.path, r.j.display, r.j.parent, r.j.truncated]).toEqual([200, "dir", P, ".", null, false]);
    expect(r.j.entries[0]).toEqual({ name: "src", dir: true, link: false });
    expect(r.j.entries.map((e: any) => e.name)).toEqual(["src", "README.md", "big.log", "blob.bin", "dangling", "dir-out", "fake.png", "leak.png", "link-in", "link-out", "logo.svg", "pic.png", "secret.txt"]);
    expect(r.j.entries.find((e: any) => e.name === "link-out")).toEqual({ name: "link-out", dir: false, link: true });
    r = await view("src");
    expect([r.j.kind, r.j.display, r.j.parent, r.j.entries]).toEqual(["dir", "src", P, [{ name: "deep", dir: true, link: false }, { name: "app.ts", dir: false, link: false }]]);
    // a name that holds a known secret: masked and marked (the browser cannot open it by that name)
    r = await view("src/deep");
    expect(r.j.entries).toEqual([{ name: "key-[REDACTED].txt", dir: false, link: false, masked: true }, { name: "plain.txt", dir: false, link: false }]);
    expect(JSON.stringify(r.j)).not.toContain(SECRET);
  });

  test("binary, too_large, image kinds; svg is text, never an image", async () => {
    expect((await view("blob.bin")).j).toEqual({ kind: "binary", path: join(P, "blob.bin"), display: "blob.bin", size: 5, lang: "bin", download: true });
    expect((await view("big.log")).j).toMatchObject({ kind: "too_large", size: 512 * 1024 + 1 });
    expect((await view("pic.png")).j).toMatchObject({ kind: "image", size: PNG.length, lang: "png" });
    const svg = await view("logo.svg");
    expect([svg.j.kind, svg.j.lang]).toEqual(["text", "svg"]);
  });

  test("confinement: .., absolute outside, symlinks out (file and folder), dangling, ~ -> 403; missing -> 404; bad -> 400", async () => {
    for (const p of ["..", "../outside/passwd", join(OUT, "passwd"), "/etc/passwd", "link-out", "dir-out", "dir-out/passwd", "dangling", "~", "~/x"]) {
      const r = await view(p);
      expect([p, r.status, r.j.code]).toEqual([p, 403, "outside_project"]);
      expect(r.j.text).toBeUndefined();
    }
    expect([(await view("nope.txt")).status, (await view("nope.txt")).j.code]).toEqual([404, "no_such_file"]);
    expect((await view("src/app.ts/x")).status).toBe(404);
    const nul = await get(`/api/sessions/${sid}/view?path=a%00b`);
    expect([nul.status, nul.j.code]).toEqual([400, "bad_path"]);
    expect((await view("a".repeat(4097))).j.code).toBe("bad_path");
    expect((await get(`/api/sessions/99999/view?path=x`)).status).toBe(404);
  });

  // Stage 4.7r (D230; after pi-pocket (MIT) cd013d55): what the server may not read is a 403 with its own code, not
  // "no such file or folder" (root reads anything, so the check is for other users)
  // Stage 4.7w (D233): /raw and /html (and its ?check=1) answer the same 403 file_no_access; /view of an image or an
  // HTML file too large to show as text does not read it (its kind, the preview flag)
  test.skipIf(process.getuid?.() === 0)("a folder or file the server cannot read: 403 folder_no_access / file_no_access (view, raw, html)", async () => {
    const dir = join(P, "locked"), file = join(P, "locked.txt"), png = join(P, "locked.png"), page = join(P, "locked.html");
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, "hidden\n");
    writeFileSync(png, PNG);
    writeFileSync(page, `<p>${"x".repeat(512 * 1024)}</p>`);
    for (const p of [dir, file, png, page]) chmodSync(p, 0o000);
    const html = (path: string, q = "") => get(`/api/sessions/${sid}/html?path=${encodeURIComponent(path)}${q}`);
    const NO_FILE = { error: "the server cannot read this file", code: "file_no_access" };
    try {
      const d = await view("locked");
      expect([d.status, d.j]).toEqual([403, { error: "the server cannot read this folder", code: "folder_no_access" }]);
      const f = await view("locked.txt");
      expect([f.status, f.j]).toEqual([403, NO_FILE]);
      expect([(await view("locked.png")).j.kind, (await view("locked.html")).j]).toEqual(["image", expect.objectContaining({ kind: "too_large", preview: true })]);
      for (const r of [await raw("locked.png"), await html("locked.html"), await html("locked.html", "&check=1")]) expect([r.status, r.j]).toEqual([403, NO_FILE]);
      // (Stage 5.0p; Stage 11.7q from tests/host-mode.test.ts) the download reads through the file helper too
      const dl = await get(`/api/sessions/${sid}/download?path=locked.txt`);
      expect([dl.status, dl.j]).toEqual([403, NO_FILE]);
      // not a file: as before
      expect([(await raw("locked")).status, (await raw("locked")).j.code, (await html("locked")).status]).toEqual([404, "no_such_file", 404]);
    } finally { chmodSync(dir, 0o755); for (const p of [file, png, page]) chmodSync(p, 0o644); }
    expect([(await view("locked")).j.kind, (await view("locked.txt")).j.text]).toEqual(["dir", "hidden\n"]);
    const ok = await raw("locked.png");
    expect([ok.status, ok.type]).toEqual([200, "image/png"]);
    const dl = await get(`/api/sessions/${sid}/download?path=locked.png`);
    expect([dl.status, Buffer.from(dl.buf).equals(PNG)]).toEqual([200, true]);
    const chk = await html("locked.html", "&check=1");
    expect([chk.status, chk.buf.length, (await html("locked.html")).buf.length]).toEqual([204, 0, 512 * 1024 + 7]);
    expect((await html("locked.txt", "&check=1")).j.code).toBe("no_such_file");
  });

  test("raw: a sniffed image with its type; not an image, svg, a secret, outside, cross-site -> refused", async () => {
    await maskingOn(s);
    const r = await raw("pic.png");
    expect([r.status, r.type, Buffer.from(r.buf).equals(PNG)]).toEqual([200, "image/png", true]);
    for (const p of ["fake.png", "logo.svg", "src/app.ts", "src", "leak.png", "nope.png"]) expect([p, (await raw(p)).status]).toEqual([p, 404]);
    expect((await raw("link-out")).status).toBe(403);
    expect((await raw("pic.png", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await raw("pic.png", { "sec-fetch-site": "same-origin" })).status).toBe(200);
    await waitLog(s, "viewer image refused: contains a known secret");
  });

  test("html (Stage 3.8o): an .html/.htm file's masked text as a sandboxed, network-less document; preview flag in /view; others refused", async () => {
    await maskingOn(s);
    // made here, after the folder listings above are checked
    mkdirSync(join(P, "web"), { recursive: true });
    writeFileSync(join(P, "web", "page.html"), `<!doctype html><p>key=${SECRET}</p><script>1</script>`);
    writeFileSync(join(P, "web", "old.HTM"), "<p>old</p>");
    writeFileSync(join(P, "web", "big.html"), `<p>${"x".repeat(512 * 1024)}</p>`);
    writeFileSync(join(P, "web", "bin.html"), Buffer.from([60, 0, 1, 2]));
    writeFileSync(join(P, "web", "note.txt"), "<p>not html</p>");
    const html = (path: string, headers: Record<string, string> = {}) => fetch(`${s.base}/api/sessions/${sid}/html?path=${encodeURIComponent(path)}`, { headers });
    const r = await html("web/page.html");
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("<!doctype html><p>key=[REDACTED]</p><script>1</script>");
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toStartWith("sandbox allow-scripts allow-downloads; default-src 'none';");
    for (const d of ["connect-src 'none'", "frame-ancestors 'self'", "form-action 'none'", "base-uri 'none'"]) expect(csp).toContain(d);
    expect(csp).not.toContain("allow-same-origin");
    expect([r.headers.get("content-type"), r.headers.get("x-content-type-options"), r.headers.get("x-frame-options"), r.headers.get("cache-control")])
      .toEqual(["text/html; charset=utf-8", "nosniff", null, "private, no-store"]);
    expect((await html("web/old.HTM")).status).toBe(200);
    const big = await html("web/big.html"); // over the text view's cap, under the raw cap
    expect([big.status, (await big.text()).length]).toEqual([200, 512 * 1024 + 7]);
    for (const p of ["web/bin.html", "web/note.txt", "web", "web/nope.html", "pic.png"]) expect([p, (await html(p)).status]).toEqual([p, 404]);
    expect((await html("link-out")).status).toBe(403);
    expect((await html("web/page.html", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await html("web/page.html", { "sec-fetch-site": "none" })).status).toBe(200);
    // /view: the preview flag on HTML files (text or too large to show), not on others
    expect((await view("web/page.html")).j).toMatchObject({ kind: "text", lang: "html", preview: true });
    expect((await view("web/big.html")).j).toMatchObject({ kind: "too_large", preview: true });
    expect((await view("web/old.HTM")).j).toMatchObject({ lang: "htm", preview: true });
    expect((await view("web/bin.html")).j.preview).toBeUndefined();
    expect((await view("web/note.txt")).j.preview).toBeUndefined();
    expect(s.log()).not.toContain(SECRET);
  });

  test("download (Stage 5.0p, D269): the bytes as they are, both name forms, 1 MiB steps and past the helper's 10 MiB, a secret unmasked; refusals; at most two at once", async () => {
    await maskingOn(s);
    mkdirSync(join(P, "dl"), { recursive: true });
    const rnd = (n: number) => { const b = Buffer.alloc(n); for (let i = 0; i + 4 <= n; i += 4093) b.writeUInt32LE((i * 2654435761) >>> 0, i); b[n - 1] = 0xa5; return b; };
    const zip = Buffer.concat([Buffer.from("PK\x03\x04"), rnd(70_000)]);
    const weird = `résumé #1 "draft".zip`, quote = "it's (1)*.txt";
    writeFileSync(join(P, "dl", weird), zip);
    writeFileSync(join(P, "dl", quote), "q\n");
    const MIB = 1024 * 1024;
    for (const [n, size] of [["one.bin", MIB], ["one-plus.bin", MIB + 1], ["eleven.bin", 11 * MIB]] as const) writeFileSync(join(P, "dl", n), rnd(size));
    writeFileSync(join(P, "dl", "env.txt"), `TOKEN=${SECRET}\n`);
    writeFileSync(join(P, "dl", "huge.bin"), ""); truncateSync(join(P, "dl", "huge.bin"), 512 * MIB + 1); // sparse: no 512 MiB written
    const fifo = Bun.spawnSync(["mkfifo", join(P, "dl", "pipe")]).exitCode === 0;
    const dl = (path: string, headers: Record<string, string> = {}, q = "") => fetch(`${s.base}/api/sessions/${sid}/download?path=${encodeURIComponent(path)}${q}`, { headers });
    const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());
    // the bytes, identical; Content-Disposition in both forms (an ASCII fallback, filename* RFC 5987); no-store, nosniff
    let r = await dl(`dl/${weird}`);
    // (Bun 1.4.3 sends a body it streams chunked: the route's Content-Length does not go out; the bytes are the opened size)
    expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control"), r.headers.get("x-content-type-options"), r.headers.get("cross-origin-resource-policy"), r.headers.get("content-encoding")])
      .toEqual([200, "application/octet-stream", "private, no-store", "nosniff", "same-origin", null]); // (a download is never gzipped: D594)
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="r_sum_ #1 _draft_.zip"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%231%20%22draft%22.zip`);
    expect((await bytes(r)).equals(zip)).toBe(true);
    expect((await dl(`dl/${quote}`)).headers.get("content-disposition")).toEndWith(`filename*=UTF-8''it%27s%20%281%29%2A.txt`);
    for (const n of ["one.bin", "one-plus.bin", "eleven.bin"]) {
      const got = await bytes(await dl(`dl/${n}`));
      expect([n, got.length, got.equals(readFileSync(join(P, "dl", n)))]).toEqual([n, readFileSync(join(P, "dl", n)).length, true]);
    }
    // never masked (as opening the folder gives it); the viewer still masks the same file's text
    expect((await bytes(await dl("dl/env.txt"))).toString()).toBe(`TOKEN=${SECRET}\n`);
    expect((await view("dl/env.txt")).j).toMatchObject({ text: "TOKEN=[REDACTED]\n", download: true });
    // /view says which files can be downloaded: any regular file up to 512 MiB (an image, a binary, one too large to show)
    expect([(await view("big.log")).j.download, (await view("pic.png")).j.download, (await view("blob.bin")).j.download, (await view("dl/huge.bin")).j.download, (await view("dl")).j.download]).toEqual([true, true, true, undefined, undefined]);
    // refusals: a folder and a FIFO (not a file), over 512 MiB, outside, cross-site, missing; ?check=1 answers without the bytes
    const code = async (r: Response) => [r.status, ((await r.json().catch(() => ({}))) as any).code];
    expect(await code(await dl("dl"))).toEqual([404, "not_a_file"]);
    if (fifo) expect(await code(await dl("dl/pipe"))).toEqual([404, "not_a_file"]);
    expect(await code(await dl("dl/huge.bin"))).toEqual([413, "download_too_large"]);
    expect(await code(await dl("dl/huge.bin", {}, "&check=1"))).toEqual([413, "download_too_large"]);
    expect(await code(await dl("../outside/passwd"))).toEqual([403, "outside_project"]);
    expect(await code(await dl("link-out"))).toEqual([403, "outside_project"]);
    expect((await dl(`dl/${weird}`, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(await code(await dl("dl/nope.bin"))).toEqual([404, "no_such_file"]);
    r = await dl("dl/eleven.bin", {}, "&check=1");
    expect([r.status, (await r.arrayBuffer()).byteLength]).toEqual([204, 0]);
    // two at once per project: a third waits for one to end (429 download_busy); a client that goes frees its slot
    const open = await Promise.all([dl("dl/eleven.bin"), dl("dl/eleven.bin")]);
    const readers = open.map((x) => x.body!.getReader());
    for (const rd of readers) expect((await rd.read()).done).toBe(false);
    expect(await code(await dl("dl/one.bin"))).toEqual([429, "download_busy"]);
    expect((await dl("dl/one.bin", {}, "&check=1")).status).toBe(204); // a check holds no slot
    for (const rd of readers) await rd.cancel();
    let after = 0;
    for (let i = 0; i < 200 && after !== 200; i++) { const x = await dl("dl/one.bin"); after = x.status; await x.arrayBuffer().catch(() => {}); if (after !== 200) await Bun.sleep(25); }
    expect(after).toBe(200);
    // the log: byte counts, no path, no name
    await Bun.sleep(50);
    await waitLog(s, `file download (${zip.length} bytes)`);
    expect(s.log()).not.toContain("résumé");
    expect(s.log()).not.toContain("eleven");
  }, 60000);

  // (Stage 11.9k, D594; src/api-gzip.ts, the rest in tests/static-gzip.test.ts) a JSON GET of 1 KB or more is gzipped for
  // the page's own request; another site's (Sec-Fetch-Site), one without gzip in Accept-Encoding, a small one: as it is
  test("gzip: a file's /view for the page's own request, the same JSON unzipped; not for another site's, without Accept-Encoding, or small", async () => {
    await maskingOn(s);
    mkdirSync(join(P, "gz"), { recursive: true });
    writeFileSync(join(P, "gz", "long.ts"), Array.from({ length: 400 }, (_, i) => `export const line${i} = "${SECRET}";\n`).join(""));
    const url = `${s.base}/api/sessions/${sid}/view?path=gz/long.ts`;
    const rawGet = async (headers: Record<string, string>, u = url) => {
      const r = await fetch(u, { headers, decompress: false } as RequestInit);
      return { enc: r.headers.get("content-encoding"), vary: r.headers.get("vary"), buf: Buffer.from(await r.arrayBuffer()) };
    };
    const plain = await rawGet({ "accept-encoding": "identity" });
    const j = JSON.parse(plain.buf.toString("utf8"));
    expect([plain.enc, plain.vary, j.kind, plain.buf.length > 1024, plain.buf.includes(SECRET)]).toEqual([null, "Accept-Encoding", "text", true, false]);
    for (const sfs of ["same-origin", undefined]) {
      const gz = await rawGet({ "accept-encoding": "gzip, deflate, br", ...(sfs ? { "sec-fetch-site": sfs } : {}) });
      expect([sfs, gz.enc, gz.vary, gunzipSync(gz.buf).equals(plain.buf), gz.buf.length < plain.buf.length / 4]).toEqual([sfs, "gzip", "Accept-Encoding", true, true]);
    }
    expect((await rawGet({ "accept-encoding": "gzip", "sec-fetch-site": "cross-site" })).enc).toBe(null);
    const small = await rawGet({ "accept-encoding": "gzip", "sec-fetch-site": "same-origin" }, `${s.base}/api/sessions/${sid}/view?path=src/app.ts`);
    expect([small.enc, small.buf.length < 1024]).toEqual([null, true]);
  });

  test.skipIf(!hasGit)("a worktree session: relative paths in its worktree, the root's files still reachable", async () => {
    const G = join(tmp, "gitproj");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "root copy\n");
    git(G, "init", "-q"); git(G, "add", "-A"); git(G, "commit", "-qm", "init");
    const J = { "content-type": "application/json", origin: s.base };
    const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J, body: JSON.stringify({ path: G }) })).json() as any;
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J, body: JSON.stringify({ projectId: p.project?.id ?? p.id, worktree: true }) })).json() as any;
    expect(r.worktree?.branch).toBeTruthy();
    const W = join(G, ".piayn", "worktrees", String(r.id));
    writeFileSync(join(W, "a.txt"), "worktree copy\n");
    const v = await get(`/api/sessions/${r.id}/view?path=a.txt`);
    expect([v.j.kind, v.j.text, v.j.path, v.j.display]).toEqual(["text", "worktree copy\n", join(W, "a.txt"), "a.txt"]);
    const top = await get(`/api/sessions/${r.id}/view?path=${encodeURIComponent(join(G, "a.txt"))}`);
    expect([top.j.text, top.j.display]).toEqual(["root copy\n", "../../../a.txt"]);
    const up = await get(`/api/sessions/${r.id}/view?path=..`);
    expect([up.j.kind, up.j.display, up.j.path]).toEqual(["dir", "..", join(G, ".piayn/worktrees")]);
  }, 60000);

  afterAll(async () => { await s?.stop(); });
});
