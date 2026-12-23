// PR create, the flow (Stage 9.9f, D477-D478; src/pr-create.ts), without a server, gh or git: a fake read runner (Gh), a
// fake write runner (GhWrite), a fake folder git and a push record. What it pins:
// - the switch off: GET {enabled: false}, preview and create 409 pr_off with no gh and no git;
// - GET: the folder's branch, the push record of that branch, ahead; a subagent's, an SSH host's, a detached folder;
// - preview's refusals in order (pr_not_pushed, pr_push_first, an Enterprise remote pr_host, another repository
//   pr_moved, the default branch, archived, no push access), an open PR already there -> {existing} (a fork's PR with the
//   same head name is not one), the title (the session's, else the commit's subject; checkPrTitle) and the body
//   (checkPrBody: PR comment's rules, pr_body_*);
// - create only with the preview's token and hash: the one write argv, the payload's five keys, the note, the first
//   repository remembered, a log line with the peer and never the title or body; the token used once;
// - create's outcomes: pr_changed, pr_expired, pr_busy, the repository replaced (pr_moved), a PR that appeared
//   meanwhile ({existing}, no write), GitHub's 4xx (pr_refused), the budget (pr_gh_busy), `sent: maybe` and an odd answer
//   (pr_unknown, never created again), headMoved.
// Run: bun test tests/pr-create.test.ts
import { describe, expect, test } from "bun:test";
import { checkPrBody, checkPrTitle, GhWriteError, ghWriteArgs } from "../src/github-write.ts";
import { ghArgs, GhError } from "../src/github.ts";
import { registerSecret } from "../src/mask.ts";
import { createPrCreate, PR_CREATE_EXTENSION, prCreateNote, prCreateNoteText, type PrCreateNoteData } from "../src/pr-create.ts";
import { cleanEnv } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const SHA = "0123456789abcdef0123456789abcdef01234567", NEW = "89abcdef0123456789abcdef0123456789abcdef";
/** (Stage 9.9s) GitHub's tip of branch feat-x (src/github.ts ghArgs.branchHead, written out: the argv as gh gets it). */
const TIP = "api repos/o/n/git/ref/heads/feat-x";
const tip = (sha: string) => ({ ref: "refs/heads/feat-x", object: { sha, type: "commit" } });
const REPO = { id: 4242, full_name: "o/n", private: false, permissions: { push: true, admin: false }, archived: false, default_branch: "main" };

/** A world of fakes: answers by argv (joined with spaces); records every call. */
function world(o: { on?: boolean; git?: Record<string, string | null>; gh?: Record<string, unknown>; pushed?: { repo: string; sha: string; at: number } | null; sub?: boolean; remote?: boolean; title?: string } = {}) {
  const git: Record<string, string | null> = {
    "symbolic-ref --quiet HEAD": "refs/heads/feat-x", "rev-parse --verify --quiet HEAD^{commit}": SHA,
    "remote get-url origin": "https://github.com/o/n.git", "remote get-url upstream": null, [`log -1 --no-show-signature --format=%s ${SHA}`]: "Fix the parser", ...o.git,
  };
  const ghAnswers: Record<string, unknown> = { [ghArgs.repo("o/n").join(" ")]: REPO, [ghArgs.prByBranch("o/n", "feat-x").join(" ")]: [], [TIP]: tip(SHA), ...o.gh };
  const calls = { git: [] as string[], gh: [] as string[], writes: [] as { args: string[]; payload: any }[], notes: [] as PrCreateNoteData[], logs: [] as string[], added: [] as unknown[] };
  let writeAnswer: (args: readonly string[], payload: string) => Promise<string> = async (_a, p) => {
    const j = JSON.parse(p);
    return JSON.stringify({ number: 12, html_url: "https://github.com/o/n/pull/12", draft: j.draft, head: { ref: j.head, sha: SHA }, base: { ref: j.base } });
  };
  let now = 1_000_000;
  const known = new Set<number>();
  const pc = createPrCreate({
    enabled: () => o.on ?? true,
    watchable: () => false,
    gh: async (args) => {
      calls.gh.push(args.join(" "));
      const a = ghAnswers[args.join(" ")];
      if (a instanceof Error) throw a;
      if (a === undefined) throw new GhError("not_found", "no such answer");
      return typeof a === "string" ? a : JSON.stringify(a);
    },
    ghWrite: async (args, payload) => { calls.writes.push({ args: [...args], payload: JSON.parse(payload) }); return writeAnswer(args, payload); },
    session: async () => ({
      pid: "p1", sub: o.sub ?? false, remote: o.remote ?? false, title: o.title ?? "",
      git: async (args) => { calls.git.push(args.join(" ")); const v = git[args.join(" ")]; return v === null || v === undefined ? { code: 1, stdout: "" } : { code: 0, stdout: `${v}\n` }; },
      note: async (d) => { calls.notes.push(d); },
    }),
    pushed: (pid, branch) => (o.pushed === null ? undefined : pid === "p1" && branch === "feat-x" ? (o.pushed ?? { repo: "o/n", sha: SHA, at: 5 }) : undefined),
    repos: { known: (_p, id) => known.has(id), add: (pid, r) => { known.add(r.id); calls.added.push([pid, r]); } },
    log: (l) => calls.logs.push(l),
    now: () => now,
  });
  return { pc, calls, ghAnswers, git, setWrite: (f: typeof writeAnswer) => { writeAnswer = f; }, tick: (ms: number) => { now += ms; } };
}
/** `<status> <code>` of a refusal, else "ok". */
const res = async (p: Promise<unknown>): Promise<string> => { try { await p; return "ok"; } catch (e: any) { return e?.code ? `${e.status} ${e.code}` : `thrown ${e?.message ?? e}`; } };

describe("PR create (src/pr-create.ts)", () => {
  test("the switch off: GET {enabled: false}; preview and create 409 pr_off, nothing asked", async () => {
    expect(PR_CREATE_EXTENSION).toBe("pr-create");
    const w = world({ on: false });
    expect(await w.pc.info("1")).toEqual({ ok: true, enabled: false });
    expect([await res(w.pc.preview("1", { action: "preview" })), await res(w.pc.create("1", { action: "create", token: "a".repeat(32), expect: "b".repeat(64) }))]).toEqual(["409 pr_off", "409 pr_off"]);
    expect([w.calls.gh, w.calls.git, w.calls.writes]).toEqual([[], [], []]);
  });

  test("GET: the branch, its push record and ahead; a subagent's, an SSH host's, a detached folder; no gh", async () => {
    expect(await world().pc.info("1")).toEqual({ ok: true, enabled: true, branch: "feat-x", head: SHA, pushed: { repo: "o/n", sha: SHA, at: 5 }, ahead: false });
    expect(await world({ git: { "rev-parse --verify --quiet HEAD^{commit}": NEW } }).pc.info("1")).toMatchObject({ pushed: { sha: SHA }, ahead: true });
    expect(await world({ pushed: null }).pc.info("1")).toEqual({ ok: true, enabled: true, branch: "feat-x", head: SHA, ahead: false });
    expect(await world({ sub: true }).pc.info("1")).toEqual({ ok: true, enabled: true, unavailable: "subagent" });
    expect(await world({ remote: true }).pc.info("1")).toEqual({ ok: true, enabled: true, unavailable: "remote" });
    const d = world({ git: { "symbolic-ref --quiet HEAD": null } });
    expect(await d.pc.info("1")).toEqual({ ok: true, enabled: true, unavailable: "detached" });
    expect(d.calls.gh).toEqual([]);
  });

  test("preview's refusals: not pushed, ahead, Enterprise, another repository, the default branch, archived, no access; detached, subagent, SSH", async () => {
    const p = (o: Parameters<typeof world>[0]) => res(world(o).pc.preview("1", { action: "preview", title: "T" }));
    expect([
      await p({ pushed: null }), await p({ git: { "rev-parse --verify --quiet HEAD^{commit}": NEW } }),
      await p({ git: { "remote get-url origin": "https://ghe.example.com/o/n.git" } }),
      await p({ git: { "remote get-url origin": "https://github.com/else/where.git" } }),
      await p({ git: { "remote get-url origin": null } }),
      await p({ gh: { [ghArgs.repo("o/n").join(" ")]: { ...REPO, full_name: "o/renamed" } } }),
      await p({ gh: { [ghArgs.repo("o/n").join(" ")]: { ...REPO, default_branch: "Feat-X" } } }),
      await p({ gh: { [ghArgs.repo("o/n").join(" ")]: { ...REPO, archived: true } } }),
      await p({ gh: { [ghArgs.repo("o/n").join(" ")]: { ...REPO, permissions: { push: false } } } }),
      await p({ gh: { [ghArgs.repo("o/n").join(" ")]: new GhError("signed_out", "x") } }),
      await p({ git: { "symbolic-ref --quiet HEAD": null } }), await p({ sub: true }), await p({ remote: true }),
    ]).toEqual([
      "409 pr_not_pushed", "409 pr_push_first", "409 pr_host", "409 pr_moved", "404 pr_no_remote", "409 pr_moved", "409 pr_default_branch", "409 pr_archived", "403 pr_no_access",
      "503 pr_gh_signed_out", "409 pr_detached", "409 pr_subagent", "409 pr_remote_unsupported",
    ]);
    // the upstream remote names the pushed repository: taken
    expect(await p({ git: { "remote get-url origin": "https://github.com/me/fork.git", "remote get-url upstream": "git@github.com:o/n.git" } })).toBe("ok");
  });

  test("an open PR already there -> {existing} (a fork's PR with the same head name is not one); the title and body", async () => {
    const other = { number: 3, url: "https://github.com/o/n/pull/3", headRepositoryOwner: { login: "someone" } };
    const ours = { number: 9, url: "https://github.com/o/n/pull/9", headRepositoryOwner: { login: "o" } };
    const w = world({ gh: { [ghArgs.prByBranch("o/n", "feat-x").join(" ")]: [other, ours] } });
    expect(await w.pc.preview("1", { action: "preview" })).toEqual({ existing: { number: 9, url: "https://github.com/o/n/pull/9" } });
    const w2 = world({ gh: { [ghArgs.prByBranch("o/n", "feat-x").join(" ")]: [other] }, title: "  Session title  " });
    const a: any = await w2.pc.preview("1", { action: "preview" });
    expect(a.preview).toEqual({
      token: expect.stringMatching(/^[0-9a-f]{32}$/), hash: expect.stringMatching(/^[0-9a-f]{64}$/), repo: "o/n", private: false, base: "main", head: "feat-x", sha: SHA, pushedAt: 5,
      title: "Session title", body: "", draft: false, warnings: { links: [] }, firstRepo: true, watchable: false,
    });
    // no session title: the pushed commit's subject; a body's links are warned
    const w3 = world();
    const b: any = await w3.pc.preview("1", { action: "preview", body: "See https://example.com/x", draft: true });
    expect([b.preview.title, b.preview.body, b.preview.draft, b.preview.warnings]).toEqual(["Fix the parser", "See https://example.com/x", true, { links: ["example.com"] }]);
    // the body's and the title's refusals (422, pr_body_* as PR comment's prc_*, same params)
    const q = (o: Record<string, unknown>) => res(world().pc.preview("1", { action: "preview", ...o }));
    expect([await q({ body: "thanks @octocat" }), await q({ body: "@claude fix" }), await q({ body: "![x](y.png)" }), await q({ body: "/deploy" }), await q({ title: "" }), await q({ title: "a\nb" }),
      await q({ title: "x".repeat(257) }), await q({ title: "zero\u200bwidth" }), await q({ draft: "yes" }), await q({ title: 5 })])
      .toEqual(["422 pr_body_mention_other", "422 pr_body_bot_command", "422 pr_body_image", "422 pr_body_command", "422 pr_title_empty", "422 pr_title_bad", "422 pr_title_too_long", "422 pr_title_hidden", "400 bad_pr", "400 bad_pr"]);
    try { await world().pc.preview("1", { action: "preview", body: "cc @octocat" }); } catch (e: any) { expect(e.params).toEqual({ name: "octocat" }); }
  });

  test("checkPrTitle / checkPrBody", () => {
    maskingOn();
    expect(checkPrTitle("  Fix it  ")).toEqual({ ok: true, title: "Fix it" });
    expect([checkPrTitle("x".repeat(256)).ok, (checkPrTitle("a\tb") as any).code, (checkPrTitle("a\u00a0b") as any).code, (checkPrTitle("   ") as any).code]).toEqual([true, "pr_title_bad", "pr_title_hidden", "pr_title_empty"]);
    const SECRET = "pr-create-secret-9f1-QxZ";
    registerSecret(SECRET, "test");
    expect([(checkPrTitle(`leak ${SECRET}`) as any).code, (checkPrBody(`leak ${SECRET}`) as any).code]).toEqual(["pr_title_secret", "pr_body_secret"]);
    expect(checkPrBody(undefined)).toEqual({ ok: true, body: "", warnings: { links: [], mentions: [] }, counts: { links: 0, mentions: 0 } });
    expect(checkPrBody("  \n ")).toMatchObject({ ok: true, body: "" });
    expect(checkPrBody("a\r\nb")).toMatchObject({ ok: true, body: "a\nb" });
    expect([(checkPrBody("x".repeat(16_001)) as any).code, (checkPrBody("x\n".repeat(401)) as any).code, checkPrBody("x\n".repeat(400)).ok]).toEqual(["pr_body_too_long", "pr_body_too_long", true]);
  });

  test("preview -> create: the token and the hash only; one write argv, five keys; the note, the first repository, the log (peer, no title or body); the token used once", async () => {
    const w = world();
    const { preview: p }: any = await w.pc.preview("1", { action: "preview", title: "Fix the parser", body: "What and why. SECRET-WORD" });
    expect(await res(w.pc.create("1", { action: "create", token: p.token, expect: "0".repeat(64) }))).toBe("409 pr_changed");
    expect(await res(w.pc.create("1", { action: "create", token: "f".repeat(32), expect: p.hash }))).toBe("409 pr_expired");
    expect(await res(w.pc.create("2", { action: "create", token: p.token, expect: p.hash }))).toBe("409 pr_expired"); // (another session's token)
    expect(await res(w.pc.create("1", { action: "create", token: p.token }))).toBe("400 bad_pr");
    expect(w.calls.writes).toEqual([]);
    const done: any = await w.pc.create("1", { action: "create", token: p.token, expect: p.hash }, { peer: "127.0.0.9" });
    expect(done).toEqual({ ok: true, pr: { number: 12, url: "https://github.com/o/n/pull/12", draft: false, headSha: SHA } });
    expect(w.calls.writes).toEqual([{ args: ghWriteArgs.pullCreate("o/n"), payload: { title: "Fix the parser", head: "feat-x", base: "main", body: "What and why. SECRET-WORD", draft: false } }]);
    expect(Object.keys(w.calls.writes[0]!.payload).sort()).toEqual(["base", "body", "draft", "head", "title"]);
    expect(w.calls.notes).toEqual([{ number: 12, url: "https://github.com/o/n/pull/12", repo: "o/n", head: "feat-x", base: "main", at: expect.any(Number) }]);
    expect(w.calls.added).toEqual([["p1", { id: 4242, name: "o/n" }]]);
    expect(w.calls.logs.filter((l) => l.includes("created"))).toEqual(["session 1: pull request #12 created on o/n (feat-x → main; peer 127.0.0.9)"]);
    expect(w.calls.logs.join("\n")).not.toMatch(/SECRET-WORD|Fix the parser/);
    expect(await res(w.pc.create("1", { action: "create", token: p.token, expect: p.hash }))).toBe("409 pr_expired");
    expect(w.calls.writes.length).toBe(1);
    // the next preview: the repository is no first one
    w.ghAnswers[ghArgs.prByBranch("o/n", "feat-x").join(" ")] = [];
    expect(((await w.pc.preview("1", { action: "preview", title: "Again" })) as any).preview.firstRepo).toBe(false);
  });

  test("create's outcomes: expired by time, busy, the repository replaced, a PR meanwhile, GitHub's 4xx, the budget, sent maybe, an odd answer, headMoved", async () => {
    const ready = async (w: ReturnType<typeof world>) => ((await w.pc.preview("1", { action: "preview", title: "T" })) as any).preview;
    const go = (w: ReturnType<typeof world>, p: any) => w.pc.create("1", { action: "create", token: p.token, expect: p.hash });
    let w = world(), p = await ready(w);
    w.tick(10 * 60_000 + 1);
    expect(await res(go(w, p))).toBe("409 pr_expired");
    // two at once: the second 429 pr_busy (the first's write waits)
    w = world(); p = await ready(w);
    let release!: () => void;
    w.setWrite(async (_a, pl) => { await new Promise<void>((r) => { release = r; }); const j = JSON.parse(pl); return JSON.stringify({ number: 12, html_url: "https://github.com/o/n/pull/12", draft: false, head: { ref: j.head, sha: SHA }, base: { ref: j.base } }); });
    const first = go(w, p);
    await Bun.sleep(5);
    expect(await res(go(w, p))).toBe("429 pr_busy");
    release();
    expect(await res(first)).toBe("ok");
    // the repository replaced or made private since the preview: no write
    for (const [patch, what] of [[{ id: 9 }, "id"], [{ private: true }, "visibility"]] as const) {
      w = world(); p = await ready(w);
      w.ghAnswers[ghArgs.repo("o/n").join(" ")] = { ...REPO, ...patch };
      await go(w, p).then(() => expect("created").toBe("refused"), (e) => expect([e.code, e.params]).toEqual(["pr_moved", { what }]));
      expect(w.calls.writes).toEqual([]);
    }
    // a PR opened meanwhile: shown, no write
    w = world(); p = await ready(w);
    w.ghAnswers[ghArgs.prByBranch("o/n", "feat-x").join(" ")] = [{ number: 5, url: "https://github.com/o/n/pull/5", headRepositoryOwner: { login: "o" } }];
    expect(await go(w, p)).toEqual({ existing: { number: 5, url: "https://github.com/o/n/pull/5" } });
    expect(w.calls.writes).toEqual([]);
    // the write's failures
    const failing = async (e: unknown) => { const x = world(), q = await ready(x); x.setWrite(async () => { throw e; }); return [await res(go(x, q)), await res(go(x, q)), x.calls.writes.length]; };
    expect(await failing(new GhWriteError("failed", "gh: Validation Failed (HTTP 422)", "no", true))).toEqual(["409 pr_refused", "409 pr_expired", 1]);
    expect(await failing(new GhWriteError("budget", "waiting", "no"))).toEqual(["429 pr_gh_busy", "429 pr_gh_busy", 2]); // (not consumed: try again)
    expect(await failing(new GhWriteError("failed", "gh took too long", "maybe"))).toEqual(["502 pr_unknown", "409 pr_expired", 1]);
    expect(await failing(new GhWriteError("missing", "no gh", "no"))).toEqual(["503 pr_gh_missing", "503 pr_gh_missing", 2]);
    // unknown: the compare address to look at; never created again
    w = world(); p = await ready(w);
    w.setWrite(async () => JSON.stringify({ number: 12, html_url: "https://github.com/else/where/pull/12", draft: false, head: { ref: "feat-x", sha: SHA }, base: { ref: "main" } }));
    await go(w, p).then(() => expect("created").toBe("unknown"), (e) => expect([e.status, e.code, e.params]).toEqual([502, "pr_unknown", { compareUrl: "https://github.com/o/n/compare/main...feat-x" }]));
    expect([w.calls.notes, w.calls.added]).toEqual([[], []]);
    // GitHub made it from a newer remote head: headMoved
    w = world(); p = await ready(w);
    w.setWrite(async (_a, pl) => { const j = JSON.parse(pl); return JSON.stringify({ number: 13, html_url: "https://github.com/O/N/pull/13", draft: false, head: { ref: j.head, sha: NEW }, base: { ref: j.base } }); });
    expect(await go(w, p)).toEqual({ ok: true, pr: { number: 13, url: "https://github.com/O/N/pull/13", draft: false, headSha: NEW }, headMoved: true });
  });

  test("SR2 S2: GitHub's tip of the branch is the pushed commit, at the preview and right before the write; else 409 pr_head_moved, nothing made; the branch gone: pr_not_pushed", async () => {
    // at the preview
    let w = world({ gh: { [TIP]: tip(NEW) } });
    await w.pc.preview("1", { action: "preview", title: "T" }).then(() => expect("previewed").toBe("refused"), (e) => expect([e.status, e.code, e.params]).toEqual([409, "pr_head_moved", { branch: "feat-x", sha7: NEW.slice(0, 7) }]));
    expect(w.calls.gh).toContain(TIP);
    // moved between the preview and the create: no write, the preview kept (push, then look again)
    w = world();
    const { preview: p }: any = await w.pc.preview("1", { action: "preview", title: "T" });
    w.ghAnswers[TIP] = tip(NEW);
    expect(await res(w.pc.create("1", { action: "create", token: p.token, expect: p.hash }))).toBe("409 pr_head_moved");
    expect(w.calls.writes).toEqual([]);
    // deleted on GitHub meanwhile
    w.ghAnswers[TIP] = new GhError("not_found", "HTTP 404");
    expect(await res(w.pc.create("1", { action: "create", token: p.token, expect: p.hash }))).toBe("409 pr_not_pushed");
    expect(w.calls.writes).toEqual([]);
    // back where it was: made (the tip read right before the write)
    w.ghAnswers[TIP] = tip(SHA);
    const n = w.calls.gh.length;
    expect(await res(w.pc.create("1", { action: "create", token: p.token, expect: p.hash }))).toBe("ok");
    expect(w.calls.gh.slice(n).at(-1)).toBe(TIP);
    expect(w.calls.writes.length).toBe(1);
    // an odd answer: not made either
    w = world({ gh: { [TIP]: { object: { sha: "nope" } } } });
    expect(await res(w.pc.preview("1", { action: "preview", title: "T" }))).toBe("502 pr_gh_failed");
  });

  test("SR2 O4, O5: the default title's git log shows no signature; a preview given back counts in PR_PREVIEWS_MAX (the oldest goes)", async () => {
    const w = world();
    expect(((await w.pc.preview("1", { action: "preview" })) as any).preview.title).toBe("Fix the parser");
    expect(w.calls.git).toContain(`log -1 --no-show-signature --format=%s ${SHA}`);
    // session a's create waits in the write, 16 other previews meanwhile, then a's write is refused before GitHub: a's preview back
    const ready = async (sid: string) => ((await w.pc.preview(sid, { action: "preview", title: "T" })) as any).preview;
    const a = await ready("a");
    let release!: () => void;
    w.setWrite(async () => { await new Promise<void>((r) => { release = r; }); throw new GhWriteError("budget", "waiting", "no"); });
    const first = w.pc.create("a", { action: "create", token: a.token, expect: a.hash });
    await Bun.sleep(5);
    const others: any[] = [];
    for (let i = 1; i <= 16; i++) others.push(await ready(`s${i}`));
    release();
    expect(await res(first)).toBe("429 pr_gh_busy");
    w.setWrite(async (_a, pl) => { const j = JSON.parse(pl); return JSON.stringify({ number: 12, html_url: "https://github.com/o/n/pull/12", draft: false, head: { ref: j.head, sha: SHA }, base: { ref: j.base } }); });
    // 16 kept: the oldest other one went, a's (given back) and the newest stay
    expect(await res(w.pc.create("s1", { action: "create", token: others[0].token, expect: others[0].hash }))).toBe("409 pr_expired");
    expect(await res(w.pc.create("a", { action: "create", token: a.token, expect: a.hash }))).toBe("ok");
    expect(await res(w.pc.create("s16", { action: "create", token: others[15].token, expect: others[15].hash }))).toBe("ok");
  });

  test("the note: the model's text and the transcript's view", () => {
    const d = { number: 12, url: "https://github.com/o/n/pull/12", repo: "o/n", head: "feat-x", base: "main", at: 1 };
    expect(prCreateNoteText(d)).toBe("[note] The user opened pull request #12 (https://github.com/o/n/pull/12) on o/n from feat-x into main.");
    expect(prCreateNote(d)).toEqual({ params: { number: 12, repo: "o/n", head: "feat-x", base: "main" }, text: "Opened pull request #12 on o/n (feat-x → main)." });
    for (const bad of [{ ...d, number: 0 }, { ...d, url: "https://evil.example/o/n/pull/12" }, { ...d, head: "-x" }, { ...d, repo: "o" }, null]) expect(prCreateNote(bad)).toBeUndefined();
  });
});
