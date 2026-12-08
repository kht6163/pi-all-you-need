// A macOS SSH host's login keychain, the pure parts (Stage 10.6r, D527; design .wt/notes/10.6/design-keychain.md §4):
// the fixed command templates (the absolute /usr/bin/security, "$HOME"'s login keychain, no password in any), the
// payload a password takes (UTF-8 128 bytes on stdin — security's getpass reads that much — 129 bytes and more as a
// `security -i` line), quoteV1 round-tripped through a reader of security -i's words (KC0's characters: blank ' " \ $ %
// # ; and Korean), the one-line rule (newline, CR, NUL refused), the exit codes and show-keychain-info's line; and the
// questions over a stub transport (createKeychain): asked once a connection by a person's request (not when keychainAsk is
// false or a login question is up), 5 wrong passwords in 10 minutes close it (keychain_rate, the button refused too), 3
// opens a minute, a connection that changed (before or during the unlock: keychain_stale), the master gone closes it,
// the written bytes zeroed, an unlocked keychain looked at again past its auto-lock time (not asked again).
// Run:
//   bun test tests/unit-ssh-keychain.test.ts
import { describe, expect, test } from "bun:test";
import { SshError } from "../src/ssh/errors.ts";
import { createKeychain, exitKind, LOGIN_KEYCHAIN, parseInfo, passwordOk, PROBE_COMMAND, quoteV1, SECURITY, SHELL_COMMAND, UNLOCK_COMMAND, unlockPayload } from "../src/ssh/keychain.ts";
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
    for (const c of [PROBE_COMMAND, UNLOCK_COMMAND, SHELL_COMMAND]) expect([c, / -p\b/.test(c)]).toEqual([c, false]);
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
function rig(o: { ask?: false } = {}) {
  const r = {
    master: 1, live: true, now: 1_000_000, probeExit: 36 as number, probeText: "", unlockExit: 51 as number,
    written: [] as { bytes: Uint8Array; text: string }[], onWrite: undefined as undefined | (() => void),
    logins: [] as any[], events: [] as SshAuthEvent[], logs: [] as string[], hook: undefined as undefined | ((id: string) => void),
    stateFns: [] as ((s: any) => void)[],
  };
  const channel = (req: SshChannelRequest) => {
    const probe = req.command === PROBE_COMMAND;
    return {
      stdout: new Response("").body!, stderr: new Response(probe ? r.probeText : "password to unlock x: ").body!,
      write: async (b: Uint8Array) => { r.written.push({ bytes: b, text: text(b) }); r.onWrite?.(); },
      end: () => {}, kill: () => {},
      exited: Promise.resolve({ code: probe ? r.probeExit : r.unlockExit, signal: null }),
    };
  };
  const t: any = {
    masterNo: () => (r.live ? r.master : undefined),
    liveOpen: async (_id: string, m: number, req: SshChannelRequest) => { if (!r.live || m !== r.master) throw new SshError("ssh_stale", "gone"); return channel(req); },
    onState: (cb: any) => { r.stateFns.push(cb); return () => {}; },
    setInteractive: (fn: any) => { r.hook = fn; },
    questions: () => r.logins,
  };
  const hosts: any = { get: (id: string) => (id === "h1" ? { id, name: "mac", platform: { os: "darwin" }, ...(o.ask === false ? { keychainAsk: false } : {}) } : id === "h2" ? { id, name: "lin", platform: { os: "linux" } } : undefined) };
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
    expect([kc.has(id), kc.view("h1")]).toEqual([false, { keychain: "unlocked", keychainTimeout: 5, keychainSleep: true }]);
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
    expect(kc.view("h1")).toEqual({ keychain: "unlocked", keychainTimeout: 5 });
    let changed = 0;
    kc.onChange(() => changed++);
    r.probeExit = 36;
    r.hook!("h1");
    await Bun.sleep(10);
    expect(kc.view("h1")).toEqual({ keychain: "unlocked", keychainTimeout: 5 }); // (within its 5 s: not looked at)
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
