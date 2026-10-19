// The file viewer over HTTP (Stage 2.4a, src/view.ts): GET /api/sessions/:id/view?path= (kinds text / image / dir /
// binary / too_large, masking, confinement to the project root by realpath: "..", absolute paths, symlinks out, "~"),
// GET /api/sessions/:id/raw?path= (sniffed images only, never SVG; cross-site refused; known secrets refused), and a
// worktree session resolving relative paths in its worktree. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port)
// with a temp PIAYN_HOME and HOME; reads go through the real sandbox file helper. Run:
//   bun test tests/view.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-view-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "view-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: SECRET })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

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

  test("start, a project with files and a session", async () => {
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
    s = await startServer(home);
    const J = { "content-type": "application/json", origin: s.base };
    const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J, body: JSON.stringify({ path: P }) })).json() as any;
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J, body: JSON.stringify({ projectId: p.project?.id ?? p.id }) })).json() as any;
    sid = String(r.id);
    expect(sid).toMatch(/^\d+$/);
  }, 40000);

  test("text: the file, its absolute path, a relative display, the extension as lang; masked", async () => {
    let r = await view("src/app.ts");
    expect([r.status, r.j]).toEqual([200, { kind: "text", path: join(P, "src/app.ts"), display: "src/app.ts", size: 20, lang: "ts", text: "export const x = 1;\n" }]);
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
    expect((await view("blob.bin")).j).toEqual({ kind: "binary", path: join(P, "blob.bin"), display: "blob.bin", size: 5, lang: "bin" });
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

  test("raw: a sniffed image with its type; not an image, svg, a secret, outside, cross-site -> refused", async () => {
    const r = await raw("pic.png");
    expect([r.status, r.type, Buffer.from(r.buf).equals(PNG)]).toEqual([200, "image/png", true]);
    for (const p of ["fake.png", "logo.svg", "src/app.ts", "src", "leak.png", "nope.png"]) expect([p, (await raw(p)).status]).toEqual([p, 404]);
    expect((await raw("link-out")).status).toBe(403);
    expect((await raw("pic.png", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await raw("pic.png", { "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect(s.log()).toContain("viewer image refused: contains a known secret");
    expect(s.log()).not.toContain(SECRET);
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

  test("stop", async () => { await s.stop(); });
});
