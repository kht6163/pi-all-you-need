// A macOS SSH host's login keychain, the pure parts (Stage 10.6r, D527; design .wt/notes/10.6/design-keychain.md §4):
// the fixed command templates (the absolute /usr/bin/security, "$HOME"'s login keychain, no password in any), the
// payload a password takes (UTF-8 128 bytes on stdin — security's getpass reads that much — 129 bytes and more as a
// `security -i` line), quoteV1 round-tripped through a reader of security -i's words (KC0's characters: blank ' " \ $ %
// # ; and Korean), the one-line rule (newline, CR, NUL refused), the exit codes and show-keychain-info's line; and the
// questions over a stub transport (createKeychain): asked once a connection by a person's request (not when keychainAsk is
// false or a login question is up), 5 wrong passwords in 10 minutes close it (keychain_rate, the button refused too), 3
// opens a minute, a connection that changed (before or during the unlock: keychain_stale), the master gone closes it,
// the written bytes zeroed, an unlocked keychain looked at again past its auto-lock time (not asked again).
// (Stage 10.6v, D529) The owner's trust in the host's account (asked once a host): no question by itself before it, an
// answer without it refused before anything is written, saved only when an answer that carried it unlocked; the OS pin
// (a host first seen as another OS that now says darwin has no keychain); [Lock again]; SshHosts' pin, trust and the
// rule that moves old files (a host stored as darwin is pinned darwin).
// Run:
//   bun test tests/unit-ssh-keychain.test.ts
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SshError } from "../src/ssh/errors.ts";
import { refuse } from "../src/refusal.ts";
import { keychainHost, SshHosts } from "../src/ssh/hosts.ts";
import { createKeychain, exitKind, LOCK_COMMAND, LOGIN_KEYCHAIN, parseInfo, passwordOk, PROBE_COMMAND, quoteV1, SECURITY, SHELL_COMMAND, UNLOCK_COMMAND, unlockPayload } from "../src/ssh/keychain.ts";
import { SSH_LIMITS, type SshAuthEvent, type SshChannelRequest } from "../src/ssh/types.ts";

/** security -i's words (as tests/fixtures/fake-security reads them): blanks split, "…" quotes, "\" escapes. */
function words(line: string): string[] | null {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === " ") i++;
    if (i >= line.length) break;
    let w = "";
    if (line[i] === '"') {
      i++;
      for (;;) {
        if (i >= line.length) return null;
        const c = line[i++]!;
        if (c === "\\") { if (i >= line.length) return null; w += line[i++]; } else if (c === '"') break; else w += c;
      }
    } else while (i < line.length && line[i] !== " ") w += line[i++];
    out.push(w);
  }
  return out;
}
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const HOME = "/Users/u";

describe("the templates", () => {
  test("absolute /usr/bin/security, the login keychain below $HOME, nothing that varies", () => {
    expect([SECURITY, LOGIN_KEYCHAIN]).toEqual(["/usr/bin/security", "Library/Keychains/login.keychain-db"]);
    expect(PROBE_COMMAND).toBe('/usr/bin/security show-keychain-info "$HOME/Library/Keychains/login.keychain-db"');
    expect(UNLOCK_COMMAND).toBe('/usr/bin/security unlock-keychain "$HOME/Library/Keychains/login.keychain-db"');
    expect(SHELL_COMMAND).toBe("/usr/bin/security -i");
    expect(LOCK_COMMAND).toBe('/usr/bin/security lock-keychain "$HOME/Library/Keychains/login.keychain-db"');
    for (const c of [PROBE_COMMAND, UNLOCK_COMMAND, SHELL_COMMAND, LOCK_COMMAND]) expect([c, / -p\b/.test(c)]).toEqual([c, false]);
  });
});

describe("the payload", () => {
  test("128 UTF-8 bytes: the stdin form (the password and a newline; the command holds none of it); 129: security -i", () => {
    const pw128 = "가".repeat(42) + "xy"; // 126 + 2
    expect(new TextEncoder().encode(pw128).length).toBe(128);
    const a = unlockPayload(pw128, HOME);
    expect([a.command, text(a.bytes)]).toEqual([UNLOCK_COMMAND, `${pw128}\n`]);
    const pw129 = `${pw128}z`;
    const b = unlockPayload(pw129, HOME);
    expect(b.command).toBe(SHELL_COMMAND);
    expect(b.command.includes(pw129)).toBe(false);
    const line = text(b.bytes);
    expect(line.endsWith("\n") && line.indexOf("\n") === line.length - 1).toBe(true);
    expect(words(line.slice(0, -1))).toEqual(["unlock-keychain", "-p", pw129, `${HOME}/${LOGIN_KEYCHAIN}`]);
    expect(SSH_LIMITS.keychain.stdinBytes).toBe(128);
    // a home with a trailing slash names the same file
    expect(words(text(unlockPayload("p".repeat(200), "/Users/u/").bytes).slice(0, -1))![3]).toBe(`${HOME}/${LOGIN_KEYCHAIN}`);
  });

  test("quoteV1 round-trips through security -i's words: KC0's characters, long ones", () => {
    const hard = [`a b`, `it's`, `say "hi"`, `back\\slash`, `\\"`, `$HOME`, `100%`, `#x`, `a;b`, `한글 비밀번호`, `"\\\\"`, " lead and trail ", "x".repeat(1000)];
    for (const s of hard) expect([s, words(`w ${quoteV1(s)} ${quoteV1("/Users/a \"q\"/k")}`)]).toEqual([s, ["w", s, '/Users/a "q"/k']]);
    // only " and \ are escaped (a single quote, $ and the rest go as they are)
    expect(quoteV1(`a'$"\\`)).toBe(`"a'$\\"\\\\"`);
  });

  test("one line: a newline, CR or NUL is refused before anything is made (keychain_bad_password)", () => {
    for (const s of ["a\nb", "a\rb", "a\0b", "\n"]) {
      expect(passwordOk(s)).toBe(false);
      let code = "";
      try { unlockPayload(s, HOME); } catch (e: any) { code = e.code; expect(String(e.message).includes(s)).toBe(false); }
      expect(code).toBe("keychain_bad_password");
    }
    for (const s of ["", "tab\there", "ünï"]) expect(passwordOk(s)).toBe(true);
  });
});

describe("what security says", () => {
  test("exit codes (KC0): 0 ok, 36 locked, 44 no item, 50 no keychain, 51 wrong, no exit a timeout, else other", () => {
    expect([0, 36, 44, 50, 51, null, 2, 255, 1].map(exitKind)).toEqual(["ok", "locked", "no_item", "no_keychain", "wrong", "timeout", "other", "other", "other"]);
  });

  test("show-keychain-info's line: no-timeout, timeout=Ns, lock-on-sleep; a path with quotes; nothing else read", () => {
    const p = `/Users/u/Library/Keychains/login.keychain-db`;
    expect(parseInfo(`Keychain "${p}" no-timeout\n`)).toEqual({});
    expect(parseInfo(`Keychain "${p}" timeout=300s`)).toEqual({ timeoutSec: 300 });
    expect(parseInfo(`\nKeychain "${p}" lock-on-sleep timeout=300s\n`)).toEqual({ timeoutSec: 300, sleep: true });
    expect(parseInfo(`Keychain "/Users/a "b"/k" lock-on-sleep no-timeout`)).toEqual({ sleep: true });
    for (const s of ["", "security: SecKeychainCopySettings x: User interaction is not allowed.", `Keychain "${p}" timeout=abc`, `xKeychain "${p}" timeout=5s`]) expect([s, parseInfo(s)]).toEqual([s, {}]);
  });
});

/** A stub transport and host (one darwin host "h1"): security's exits by command, the bytes written, the hook. */
function rig(o: { ask?: false; trusted?: false; pin?: "linux" } = {}) {
  const r = {
    master: 1, live: true, now: 1_000_000, probeExit: 36 as number, probeText: "", unlockExit: 51 as number, lockExit: 0 as number,
    trustAt: (o.trusted === false ? undefined : 1) as number | undefined, commands: [] as string[],
    written: [] as { bytes: Uint8Array; text: string }[], onWrite: undefined as undefined | (() => void),
    logins: [] as any[], events: [] as SshAuthEvent[], logs: [] as string[], hook: undefined as undefined | ((id: string) => void),
    stateFns: [] as ((s: any) => void)[],
  };
  const channel = (req: SshChannelRequest) => {
    const probe = req.command === PROBE_COMMAND;
    r.commands.push(req.command);
    if (req.command === LOCK_COMMAND) return { stdout: new Response("").body!, stderr: new Response("").body!, write: async () => { throw new Error("nothing is written to lock-keychain"); }, end: () => {}, kill: () => {}, exited: Promise.resolve({ code: r.lockExit, signal: null }) };
    return {
      stdout: new Response("").body!, stderr: new Response(probe ? r.probeText : "password to unlock x: ").body!,
      write: async (b: Uint8Array) => { r.written.push({ bytes: b, text: text(b) }); r.onWrite?.(); },
      end: () => {}, kill: () => {},
      exited: Promise.resolve({ code: probe ? r.probeExit : r.unlockExit, signal: null }),
    };
  };
  const t: any = {
    masterNo: () => (r.live ? r.master : undefined),
    liveOpen: async (_id: string, m: number, req: SshChannelRequest) => { if (!r.live || m !== r.master) throw refuse(SshError, "ssh_stale", "gone"); return channel(req); },
    onState: (cb: any) => { r.stateFns.push(cb); return () => {}; },
    setInteractive: (fn: any) => { r.hook = fn; },
    questions: () => r.logins,
  };
  const hosts: any = {
    get: (id: string) => (id === "h1" ? { id, name: "mac", platform: { os: "darwin" }, osPin: o.pin ?? "darwin", ...(o.ask === false ? { keychainAsk: false } : {}) } : id === "h2" ? { id, name: "lin", platform: { os: "linux" }, osPin: "linux" } : undefined),
    keychainTrusted: (id: string) => (id === "h1" && !o.pin ? r.trustAt : undefined),
    trustKeychain: async (id: string, at: number) => { if (id === "h1") r.trustAt = at; },
  };
  const kc = createKeychain({ transport: t, hosts, log: (l) => r.logs.push(l), now: () => r.now, env: {} });
  kc.onAuth((e) => r.events.push(e));
  const probe = () => kc.probe("h1", r.master, HOME, async (req) => channel(req) as any);
  const opened = () => r.events.filter((e): e is Extract<SshAuthEvent, { echo: boolean }> => "kind" in e);
  const code = async (p: Promise<unknown> | (() => unknown)) => { try { await (typeof p === "function" ? p() : p); return "ok"; } catch (e: any) { return [e.code, e.params ?? null]; } };
  return { r, kc, probe, opened, code };
}

describe("the questions (a stub transport)", () => {
  test("asked once a connection by a person's request; not again after [Later]; a new connection asks again; not with keychainAsk false or a login question up", async () => {
    const { r, kc, probe, opened } = rig();
    await probe();
    expect(kc.view("h1")).toEqual({ keychain: "locked" });
    r.hook!("h1");
    r.hook!("h1");
    expect(opened().map((e) => [e.hostId, e.kind, e.prompt, e.echo, e.expires - r.now])).toEqual([["h1", "keychain", "", false, SSH_LIMITS.keychain.askMs]]);
    expect(kc.cancel(opened()[0]!.id)).toBe(true);
    r.hook!("h1");
    expect(opened().length).toBe(1);
    // the master gone: no view; a new one is probed and asked again
    r.live = false;
    expect(kc.view("h1")).toEqual({});
    r.master = 2; r.live = true;
    await probe();
    r.logins.push({ hostId: "h1" });
    r.hook!("h1");
    expect(opened().length).toBe(1); // (a login question is up)
    r.logins.length = 0;
    r.hook!("h1");
    expect(opened().length).toBe(2);
    // the master leaving ready closes its question
    for (const fn of r.stateFns) fn({ id: "h1", state: "idle" });
    expect(kc.questions()).toEqual([]);
    expect(r.events.at(-1)).toEqual({ id: opened()[1]!.id, done: true });
    const off = rig({ ask: false });
    await off.probe();
    off.r.hook!("h1");
    expect([off.opened().length, off.kc.view("h1")]).toEqual([0, { keychain: "locked" }]);
    expect(typeof off.kc.ask("h1")).toBe("string"); // (the button still asks)
  });

  test("5 wrong in 10 minutes: left 4..1, then keychain_rate and the question closed; the button refused until the window passes; the bytes zeroed", async () => {
    const { r, kc, probe, opened, code } = rig();
    await probe();
    const id = kc.ask("h1");
    for (const left of [4, 3, 2, 1]) expect(await code(kc.answer(id, `wrong-${left}`))).toEqual(["keychain_wrong_password", { left }]);
    expect(kc.has(id)).toBe(true);
    const [c, p] = (await code(kc.answer(id, "wrong-5"))) as [string, any];
    expect([c, p.retryInSec]).toEqual(["keychain_rate", 600]);
    expect(kc.has(id)).toBe(false);
    expect(await code(() => kc.ask("h1"))).toEqual(["keychain_rate", { retryInSec: 600 }]);
    r.hook!("h1");
    expect(opened().length).toBe(1); // (the hook asks nothing either)
    // every password went out once, as its line, and its bytes are zero now
    expect(r.written.map((w) => w.text)).toEqual(["wrong-4\n", "wrong-3\n", "wrong-2\n", "wrong-1\n", "wrong-5\n"]);
    for (const w of r.written) expect([...w.bytes].every((b) => b === 0)).toBe(true);
    expect(r.logs.join("\n")).not.toContain("wrong-");
    r.now += SSH_LIMITS.keychain.wrongWindowMs;
    expect(typeof kc.ask("h1")).toBe("string");
  });

  test("3 questions a host a minute; the open one's id again does not count", async () => {
    const { r, kc, probe, code } = rig();
    await probe();
    const a = kc.ask("h1");
    expect(kc.ask("h1")).toBe(a);
    kc.cancel(a);
    kc.cancel(kc.ask("h1"));
    kc.cancel(kc.ask("h1"));
    expect(await code(() => kc.ask("h1"))).toEqual(["keychain_rate", { retryInSec: 60 }]);
    r.now += 60_000;
    expect(typeof kc.ask("h1")).toBe("string");
  });

  test("a connection that changed: before the unlock and during it, keychain_stale and the question closed; right: unlocked, its settings, the question closed, the bytes zeroed", async () => {
    const { r, kc, probe, code } = rig();
    await probe();
    let id = kc.ask("h1");
    r.master = 2; // (another master, the host ready: as if its state never left ready)
    expect(await code(kc.answer(id, "pw-1"))).toEqual(["keychain_stale", null]);
    expect(kc.has(id)).toBe(false);
    await probe();
    id = kc.ask("h1");
    r.onWrite = () => { r.master = 3; };
    r.unlockExit = 0;
    expect(await code(kc.answer(id, "pw-2"))).toEqual(["keychain_stale", null]);
    expect(kc.has(id)).toBe(false);
    r.onWrite = undefined;
    await probe();
    id = kc.ask("h1");
    r.probeExit = 0;
    r.probeText = `Keychain "${HOME}/${LOGIN_KEYCHAIN}" lock-on-sleep timeout=5s\n`;
    expect(await kc.answer(id, "pw-3")).toEqual({ keychain: "unlocked" });
    expect([kc.has(id), kc.view("h1")]).toEqual([false, { keychain: "unlocked", keychainTimeout: 5, keychainSleep: true, keychainSince: r.now, keychainChecked: r.now, keychainEarlier: r.now }]); // (Stage 10.7h: pw-2 went to master 2 before it changed)
    expect(r.written.map((w) => [w.text, [...w.bytes].every((b) => b === 0)])).toEqual([["pw-2\n", true], ["pw-3\n", true]]);
    // a "yes" the probe does not confirm: keychain_failed {code: 0}, the question stays
    const s = rig();
    s.r.unlockExit = 0;
    await s.probe();
    const sid = s.kc.ask("h1");
    expect(await s.code(s.kc.answer(sid, "pw"))).toEqual(["keychain_failed", { code: 0 }]);
    s.r.unlockExit = 2;
    expect(await s.code(s.kc.answer(sid, "pw"))).toEqual(["keychain_failed", { code: 2 }]);
    expect(s.kc.has(sid)).toBe(true);
    expect(await s.code(s.kc.answer(sid, "a\nb"))).toEqual(["keychain_bad_password", null]);
  });

  test("past an unlocked keychain's auto-lock time a person's request looks again: locked shown, nobody asked", async () => {
    const { r, kc, probe, opened } = rig();
    r.probeExit = 0;
    r.probeText = `Keychain "${HOME}/${LOGIN_KEYCHAIN}" timeout=5s\n`;
    await probe();
    const seen = { keychain: "unlocked", keychainTimeout: 5, keychainSince: r.now, keychainChecked: r.now };
    expect(kc.view("h1")).toEqual(seen);
    let changed = 0;
    kc.onChange(() => changed++);
    r.probeExit = 36;
    r.hook!("h1");
    await Bun.sleep(10);
    expect(kc.view("h1")).toEqual(seen); // (within its 5 s: not looked at)
    r.now += 6000;
    r.hook!("h1");
    await Bun.sleep(10);
    expect([kc.view("h1"), changed]).toEqual([{ keychain: "locked" }, 1]);
    r.hook!("h1");
    expect(opened()).toEqual([]);
  });

  test("the refusals: not connected, not macOS, no login keychain, unlocked, no such host", async () => {
    const { r, kc, probe, code } = rig();
    expect(await code(() => kc.ask("h2"))).toEqual(["keychain_unsupported", null]);
    expect(await code(() => kc.ask("h3"))).toEqual(["no_such_host", null]);
    r.live = false;
    expect(await code(() => kc.ask("h1"))).toEqual(["keychain_not_connected", null]);
    r.live = true;
    r.probeExit = 50;
    await probe();
    expect([kc.view("h1"), await code(() => kc.ask("h1")), await code(kc.check("h1"))]).toEqual([{}, ["keychain_unsupported", null], ["keychain_unsupported", null]]);
    r.probeExit = 0;
    await probe();
    expect(await code(() => kc.ask("h1"))).toEqual(["keychain_not_locked", null]);
    expect(await kc.check("h1")).toBe("unlocked");
  });
});

describe("(Stage 10.6v, D529) the account's trust, the OS pin, [Lock again] (a stub transport)", () => {
  test("not trusted yet: a person's request asks nothing (the button does); an answer without trust is refused before anything is written, the question kept; a wrong one or an unconfirmed yes with trust saves nothing; the right one saves it; trusted, the next connection asks by itself", async () => {
    const { r, kc, probe, opened, code } = rig({ trusted: false });
    await probe();
    r.hook!("h1");
    expect(opened()).toEqual([]);
    const id = kc.ask("h1");
    expect(await code(kc.answer(id, "pw"))).toEqual(["keychain_trust_needed", null]);
    expect(await code(kc.answer(id, "pw", false))).toEqual(["keychain_trust_needed", null]);
    expect([r.written, r.commands, kc.has(id)]).toEqual([[], [PROBE_COMMAND], true]);
    expect(await code(kc.answer(id, "wrong", true))).toEqual(["keychain_wrong_password", { left: 4 }]);
    expect(r.trustAt).toBeUndefined();
    r.unlockExit = 0; // (security says yes, the look after says locked)
    expect(await code(kc.answer(id, "pw", true))).toEqual(["keychain_failed", { code: 0 }]);
    expect(r.trustAt).toBeUndefined();
    r.probeExit = 0;
    r.now += 5;
    expect(await kc.answer(id, "pw", true)).toEqual({ keychain: "unlocked" });
    expect(r.trustAt).toBe(r.now);
    expect(r.logs.some((l) => l === "[ssh mac] keychain: the owner trusts this account (saved)")).toBe(true);
    r.master = 2; r.probeExit = 36; r.unlockExit = 51;
    await probe();
    r.hook!("h1");
    expect(opened().length).toBe(2);
  });

  test("the OS pin: a host first seen as another OS that says darwin now — not probed, no view, no question by itself or from the button, no check, no lock", async () => {
    const { r, kc, probe, opened, code } = rig({ pin: "linux" });
    await probe();
    r.hook!("h1");
    expect([kc.view("h1"), opened(), r.commands]).toEqual([{}, [], []]);
    expect([await code(() => kc.ask("h1")), await code(kc.check("h1")), await code(kc.lock("h1"))]).toEqual([["keychain_unsupported", null], ["keychain_unsupported", null], ["keychain_unsupported", null]]);
    expect(r.commands).toEqual([]);
  });

  test("[Lock again]: lock-keychain on the live master (nothing written), looked at again: locked, not asked again by itself; a failure or still unlocked: keychain_failed; not connected", async () => {
    const { r, kc, probe, opened, code } = rig();
    r.probeExit = 0;
    await probe();
    expect(kc.view("h1").keychain).toBe("unlocked");
    r.probeExit = 36;
    expect(await kc.lock("h1")).toBe("locked");
    expect([r.commands, kc.view("h1"), r.written]).toEqual([[PROBE_COMMAND, LOCK_COMMAND, PROBE_COMMAND], { keychain: "locked" }, []]);
    expect(r.logs.at(-1)).toBe("[ssh mac] keychain: locked again by a person");
    r.hook!("h1");
    expect(opened()).toEqual([]);
    r.lockExit = 2;
    expect(await code(kc.lock("h1"))).toEqual(["keychain_failed", { code: 2 }]);
    r.lockExit = 0; r.probeExit = 0;
    expect(await code(kc.lock("h1"))).toEqual(["keychain_failed", { code: 0 }]);
    r.live = false;
    expect(await code(kc.lock("h1"))).toEqual(["keychain_not_connected", null]);
  });

  test("an unlocked view says since when (kept while it stays unlocked) and when it was last looked at", async () => {
    const { r, kc, probe } = rig();
    r.probeExit = 0;
    await probe();
    const t0 = r.now;
    r.now += 60_000;
    expect(await kc.check("h1")).toBe("unlocked");
    expect(kc.view("h1")).toEqual({ keychain: "unlocked", keychainSince: t0, keychainChecked: r.now });
  });

  // (Stage 10.7h; SF9's O2 measure on a Mac) the unlock is the connection's security session: what was started on it
  // outlives it and still reads the keychain, and [Lock again] on a later connection does not reach it — so a later
  // connection's view says when an earlier one was last seen unlocked (not when it was locked again before it ended)
  test("an earlier connection last seen unlocked: the later ones' views say when (whatever their own state); locked before it ended: none", async () => {
    const { r, kc, probe } = rig();
    r.probeExit = 0;
    await probe();
    r.now += 60_000;
    expect(await kc.check("h1")).toBe("unlocked");
    const seen = r.now;
    r.master = 2; r.probeExit = 36; r.now += 60_000;
    await probe();
    expect(kc.view("h1")).toEqual({ keychain: "locked", keychainEarlier: seen });
    // [Lock again] here does not reach the earlier one: kept; so does a third connection
    expect(await kc.lock("h1")).toBe("locked");
    expect(kc.view("h1")).toEqual({ keychain: "locked", keychainEarlier: seen });
    r.master = 3; r.probeExit = 0; r.now += 60_000;
    await probe();
    expect(kc.view("h1")).toEqual({ keychain: "unlocked", keychainSince: r.now, keychainChecked: r.now, keychainEarlier: seen });
    // locked again (by a person) while connection 3 was live: connection 4 carries the earlier one only
    r.probeExit = 36;
    expect(await kc.lock("h1")).toBe("locked");
    r.master = 4;
    await probe();
    expect(kc.view("h1")).toEqual({ keychain: "locked", keychainEarlier: seen });
    // never unlocked on any connection: none
    const n = rig();
    await n.probe();
    n.r.master = 2;
    await n.probe();
    expect(n.kc.view("h1")).toEqual({ keychain: "locked" });
    // a password written to a connection that then changed (keychain_stale): it may have unlocked that one
    const s = rig();
    await s.probe();
    const id = s.kc.ask("h1");
    s.r.unlockExit = 0;
    s.r.onWrite = () => { s.r.master = 2; };
    expect(await s.code(s.kc.answer(id, "pw"))).toEqual(["keychain_stale", null]);
    const sent = s.r.now;
    s.r.now += 1000;
    await s.probe();
    expect(s.kc.view("h1")).toEqual({ keychain: "locked", keychainEarlier: sent });
  });
});

describe("(Stage 10.6v, D529) SshHosts: the OS pin and the account's trust", () => {
  const H = (c: string) => c.repeat(64);
  const sum = (user: string, hash: string, hostname = "192.0.2.91") => ({ hostname, user, port: 22, proxyJump: [], proxyCommand: false, knownHostsCommand: false, pkcs11: false, matchExec: false, identityFiles: [], userKnownHostsFiles: [], hash });
  const plat = (os: "darwin" | "linux") => ({ os, arch: "arm64", flavor: "posix", home: "/h", family: "posix", shell: "zsh", runtime: { kind: "bun", path: "/b", version: "1.3.0" } }) as any;
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e.code; } };

  test("the pin is the first OS seen; another OS later keeps it and drops the trust; acceptOs moves it; the trust is saved by trustKeychain alone, bound to the account (an approve that changes it drops it); the edit turns it off only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-kc-hosts-"));
    try {
      const file = join(dir, "hosts.json");
      const s = new SshHosts({ file });
      s.load();
      const h = await s.add({ dest: "mac" }, { approved: H("a"), addedBy: "t", summary: sum("u", H("a")) });
      expect([h.osPin, keychainHost(h), s.keychainTrusted(h.id)]).toEqual([undefined, false, undefined]);
      await s.setPlatform(h.id, plat("darwin"));
      expect([s.get(h.id)!.osPin, keychainHost(s.get(h.id)), s.keychainTrusted(h.id)]).toEqual(["darwin", true, undefined]);
      await s.trustKeychain(h.id, 1234);
      expect(s.keychainTrusted(h.id)).toBe(1234);
      const again = new SshHosts({ file });
      again.load();
      expect(again.keychainTrusted(h.id)).toBe(1234);
      expect(await code(s.edit(h.id, { keychainTrust: true }))).toBe("bad_keychain_trust");
      expect(await code(s.edit(h.id, { keychainTrust: "no" }))).toBe("bad_keychain_trust");
      // an approve of the same account keeps it; one whose login name changed drops it
      await s.approve(h.id, H("b"), sum("u", H("b")));
      expect(s.keychainTrusted(h.id)).toBe(1234);
      await s.approve(h.id, H("c"), sum("root", H("c")));
      expect([s.keychainTrusted(h.id), "keychainTrust" in s.get(h.id)!]).toEqual([undefined, false]);
      await s.trustKeychain(h.id, 5);
      await s.edit(h.id, { keychainTrust: false });
      expect([s.keychainTrusted(h.id), "keychainTrust" in s.get(h.id)!]).toEqual([undefined, false]);
      // the host another OS now: the pin stays, the trust goes (and stays gone when it says darwin again)
      await s.trustKeychain(h.id, 6);
      await s.setPlatform(h.id, plat("linux"));
      expect([s.get(h.id)!.osPin, keychainHost(s.get(h.id)), "keychainTrust" in s.get(h.id)!]).toEqual(["darwin", false, false]);
      await s.setPlatform(h.id, plat("darwin"));
      expect([keychainHost(s.get(h.id)), s.keychainTrusted(h.id)]).toEqual([true, undefined]);
      // a Linux host that says darwin later: pinned linux, no trust can be saved; acceptOs moves the pin (no trust with it)
      const l = await s.add({ dest: "lin" }, { approved: H("d"), addedBy: "t", summary: sum("u", H("d"), "192.0.2.92") });
      await s.setPlatform(l.id, plat("linux"));
      await s.setPlatform(l.id, plat("darwin"));
      expect([s.get(l.id)!.osPin, keychainHost(s.get(l.id))]).toEqual(["linux", false]);
      expect(await code(s.trustKeychain(l.id, 7))).toBe("keychain_unsupported");
      expect(await code(s.edit(l.id, { acceptOs: "yes" }))).toBe("bad_accept_os");
      await s.edit(l.id, { acceptOs: true });
      expect([s.get(l.id)!.osPin, keychainHost(s.get(l.id)), s.keychainTrusted(l.id)]).toEqual(["darwin", true, undefined]);
      expect(JSON.parse(readFileSync(file, "utf8")).hosts.map((x: any) => x.osPin)).toEqual(["darwin", "darwin"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("an older file (no pin): a host stored as darwin is pinned darwin, another OS to that one, none without a platform; a trust for another account is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-kc-hosts-"));
    try {
      const file = join(dir, "hosts.json");
      const row = (id: string, dest: string, os?: "darwin" | "linux", more: object = {}) => ({ id, dest, name: dest, approved: H("a"), createdAt: 1, addedBy: "t", ...(os ? { platform: plat(os) } : {}), ...more });
      writeFileSync(file, JSON.stringify({ v: 1, serverId: "0123456789abcdef", hosts: [
        row("hmacmacmac1", "mac", "darwin"), row("hlinlinlin1", "lin", "linux"), row("hnonenonen1", "none"),
        row("hforgedfor1", "forged", "darwin", { keychainTrust: { at: 9, target: "someone@elsewhere:22" } }),
      ] }));
      const s = new SshHosts({ file });
      s.load();
      expect(s.list().map((h) => [h.dest, h.osPin ?? null, keychainHost(h)])).toEqual([["mac", "darwin", true], ["lin", "linux", false], ["none", null, false], ["forged", "darwin", true]]);
      expect(s.keychainTrusted("hforgedfor1")).toBeUndefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the ssh_host section (the model's words)", () => {
  test("a macOS host's ends with the keychain's fixed line (the same bytes whatever the keychain's state); Linux and Windows have none", async () => {
    const { sshHostSection } = await import("../src/ssh/remote-files.ts");
    const plat = (os: "darwin" | "linux" | "windows") => ({ os, arch: "arm64", flavor: os === "windows" ? "win32" : "posix", home: "/h", family: "posix", shell: "bash", runtime: { kind: "bun", path: "/b", version: "1.3.0" } }) as any;
    const mac = sshHostSection("m", plat("darwin"));
    expect(mac.endsWith("Ask the user to unlock it with [Unlock keychain] in Settings > SSH; never ask for the password in the chat and never run `security unlock-keychain` yourself.")).toBe(true);
    expect(/locked for this SSH connection/.test(mac) && !/unlocked|keychain: /.test(mac)).toBe(true);
    for (const os of ["linux", "windows"] as const) expect([os, sshHostSection("m", plat(os)).includes("keychain")]).toEqual([os, false]);
  });
});
