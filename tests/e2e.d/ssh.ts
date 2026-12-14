// Stage 3.9g (D165–D169; the wiki's SSH remote projects design §9, §10): the whole SSH remote projects feature in a real
// page, on the fragment server whose ssh is the fake (tests/fixtures/fake-ssh through tests/helpers/ssh.ts fakeSsh +
// sshEnv: never ~/.ssh, never a real host; every "remote" command runs on this machine in the fake's remote home) with
// host keys checked. Settings > SSH: the "ssh" switch turned on, the add card's destination typed and completed from
// the config's alias, the #confirm dialog with what ssh -G resolved and the "no sandbox" warning, [Add]; the host's
// first key opens the key check on its own (#confirm with its SHA256 fingerprint), [Trust], the card turns connected
// (event: ssh, no reload). The folder picker's remote group: the host, its fake home browsed, a folder opened as a
// project (POST /api/projects {host, path}); the sidebar row has the remote icon and "host:~/path", the session opened
// there shows the header's host chip, and the stub model's bash runs on the "remote" (its pwd, its output in the reply).
// The host goes down (the fake's failure list says unreachable, then disconnect and connect from the card): the card
// says why and the project row's tooltip gives the reason; the chip's tone follows. At 390 px the SSH tab does not
// scroll sideways. The last step removes the session, the project and the host and turns the switch off, also after a
// failed step (the other modules click New in the fragment server's own project).
//
// One exception to tests/e2e.d/README.md rule 1 (no file writes at load): sshEnv needs the fake's wrapper and config to
// exist when it is called, and the fragment server starts with every module's serverEnv before any step runs (rule 10's
// "a fixture the server should run" cannot be committed here: sshEnv refuses anything but a fakeSsh folder under the OS
// temp folder). So the module makes that folder at load (mkdtemp, a few small files, no server, no Chrome); its cleanup
// step removes it, and a load removes the folders of processes that are gone. The ssh env stays on the shared fragment server for every module: harmless, since the
// "ssh" switch is off outside this module's steps (no SSH request is sent with it off).
import { expect } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, layers, postFromPage, seenSettled, setValueAt, shown, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { removedAtEnd } from "../helpers/env.ts";
import { fakeSsh, sshEnv } from "../helpers/ssh.ts";

/** True while process `pid` exists (signal 0: a check only; EPERM: someone else's, alive). */
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };
// bun test runs no process "exit" handler and a module may not register afterAll: the cleanup step removes this load's
// folder, the test file's end removes it when that step did not run (Stage 5.8f, removedAtEnd: a filtered run, the shape
// test's load), and a load removes the folders of processes that are gone (a crash)
for (const d of readdirSync(tmpdir())) {
  const m = /^piayn-e2e-ssh-(\d+)-/.exec(d);
  if (m && Number(m[1]) !== process.pid && !alive(Number(m[1]))) rmSync(join(tmpdir(), d), { recursive: true, force: true });
}
// (Stage 10.6n) its real path: the fake host's HOME and the folders browsed there (real paths) then agree under a TMPDIR
// through a link (macOS' /tmp is /private/tmp: under `bun run test` the row said the whole path, not ~/e2e-remote-proj)
const FAKE_ROOT = removedAtEnd(realpathSync(mkdtempSync(join(tmpdir(), `piayn-e2e-ssh-${process.pid}-`))));
const HOSTNAME = "192.0.2.97";
const ALIAS = "e2ebox";
/** (Stage 10.6s) Also ssh-keychain.ts's (its macOS host, KC_HOSTNAME: `uname -s` says Darwin there only). */
export const KC_HOSTNAME = "192.0.2.98";
export const fake = fakeSsh(FAKE_ROOT, {
  hostKeys: true,
  uname: `Darwin@${KC_HOSTNAME}`,
  config: `Host ${ALIAS}\n  HostName ${HOSTNAME}\n  IdentityFile ${join(FAKE_ROOT, "no-such-key")}\n  UserKnownHostsFile ${join(FAKE_ROOT, "no-such-kh")}\n`,
});
/**
 * The fragment server's first SSH backoff (ms; Stage 12.1b, a stub server's PIAYN_SSH_BACKOFF_MS, src/ssh/state.ts
 * sshBackoffFirstMs): "the host down" waits until a failure is past it, which was 2 s (SSH_LIMITS.backoffMs.first).
 */
const BACKOFF_MS = 500;
/**
 * The fragment server's ssh: the fake (the only way a test server gets one), and its first backoff. (Stage 10.6ao: no
 * longer a backoff of a minute, Stage 10.6aj's — a failed host's project row keeps its reason past the backoff,
 * src/ssh/remote.ts shown.)
 */
export const serverEnv = { ...sshEnv(fake), PIAYN_SSH_BACKOFF_MS: String(BACKOFF_MS) };

/** What the steps made (the last step removes it). */
const made: { hostId?: string; pid?: string; sid?: string } = {};
/** The fake remote home and the project folder in it (made in step 2, real paths). */
let rhome = "", root = "";

const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
const visible = (sel: string) => `(() => { const n = ${q(sel)}; return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
const card = (id: string) => `document.querySelector('#ssh-list [data-ssh-id="${id}"]')`;
const statusText = (id: string) => `((${card(id)} || document).querySelector(".ssh-status-text") || {}).textContent`;
const type = (sel: string, v: string) => setValueAt(q(sel), v, { focus: true });
async function hostsOf(ctx: E2ECtx): Promise<any[]> {
  return ((await (await fetch(`${ctx.fragSrv.base}/api/ssh`)).json()) as any).hosts ?? [];
}
async function openSshTab(ctx: E2ECtx) {
  const { page } = ctx;
  await page.eval(`document.getElementById("settings-btn").click()`);
  await page.until(`!document.getElementById("settings").hidden`, "settings open");
  await page.eval(`document.getElementById("st-tab-ssh").click()`);
  await page.until(`location.hash === "#settings/ssh" && !document.getElementById("st-ssh").hidden && document.getElementById("ssh-off")?.hidden && document.getElementById("ssh-add-btn")?.disabled === false`, "the SSH tab, the switch on");
}
async function closeSettings(ctx: E2ECtx) {
  await ctx.page.eval(`document.getElementById("st-close").click()`);
  await ctx.page.until(`document.getElementById("settings").hidden`, "settings closed");
}

export default [
  {
    name: "ssh (Stage 3.9g): Settings > SSH — the alias typed, the resolve summary with the no-sandbox warning, the first host key trusted, connected",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "ssh", on: true })).toBe(200);
      await openSshTab(ctx);
      await page.until(`!!document.querySelector("#ssh-list .ssh-empty")`, "no host yet");
      // the add card: "e2e" typed, the config's alias offered and taken
      await page.eval(`document.getElementById("ssh-add-btn").click()`);
      await page.until(`${visible("#ssh-add")} && document.activeElement === ${q('[data-ui-key="add-dest"]')}`, "the add card, the destination focused");
      await page.eval(type('[data-ui-key="add-dest"]', "e2e"));
      await page.until(`[...document.querySelectorAll("#ssh-aliases .ssh-alias")].some((b) => b.textContent === ${JSON.stringify(ALIAS)})`, "the alias offered");
      await page.eval(`[...document.querySelectorAll("#ssh-aliases .ssh-alias")].find((b) => b.textContent === ${JSON.stringify(ALIAS)}).click()`);
      expect(await page.eval(`${q('[data-ui-key="add-dest"]')}.value`)).toBe(ALIAS);
      // [Check]: what ssh -G resolved, the warnings first (no sandbox; this server runs auth off)
      await page.eval(`${q('[data-ui-key="add-check"]')}.click()`);
      await page.until(`!document.getElementById("confirm").hidden && ${layers(1)}`, "the add dialog");
      const add = await page.eval<any>(`(() => { const b = document.getElementById("cf-body"); return { title: document.getElementById("cf-title").textContent, warns: [...b.querySelectorAll(".cf-warn")].map((n) => n.textContent), text: b.textContent, ok: document.getElementById("cf-ok").textContent }; })()`);
      expect(add.title).toBe(await tr(page, "ssh.cf.titleAdd", { dest: ALIAS }));
      expect(add.warns.slice(0, 2)).toEqual([await tr(page, "ssh.cf.noSandbox"), await tr(page, "ssh.cf.authOff")]);
      for (const s of [HOSTNAME, "22", join(FAKE_ROOT, "no-such-key"), join(FAKE_ROOT, "no-such-kh")]) expect([s, add.text.includes(s)]).toEqual([s, true]);
      expect(add.ok).toBe(await tr(page, "ssh.cf.add"));
      await page.eval(`document.getElementById("cf-ok").click()`);
      // the server tests the new host at once; its key was never seen: the key check opens by itself
      const keyTitle = await tr(page, "ssh.key.title", { name: ALIAS });
      await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-title").textContent === ${JSON.stringify(keyTitle)}`, "the host-key dialog", 20_000);
      const hosts = await hostsOf(ctx);
      expect(hosts.map((h) => [h.name, h.dest, h.state, h.reason])).toEqual([[ALIAS, ALIAS, "latched", "host_key_unknown"]]);
      made.hostId = hosts[0].id as string;
      expect(await page.eval(`/SHA256:[A-Za-z0-9+/]{43}/.test(document.getElementById("cf-body").textContent)`)).toBe(true);
      expect(await page.eval(`document.getElementById("cf-ok").textContent`)).toBe(await tr(page, "ssh.key.trust"));
      await page.eval(`document.getElementById("cf-ok").click()`);
      // trusted, connected: the card's state follows event: ssh (the dialog closed, the host's OS probed)
      const id = made.hostId;
      const ready = await tr(page, "ssh.st.ready");
      await page.until(`document.getElementById("confirm").hidden && !!${card(id)} && ${card(id)}.dataset.tone === "ok" && (${statusText(id)} || "").startsWith(${JSON.stringify(ready)})`, "the card connected", 20_000);
      const c = await page.eval<any>(`(() => { const c = ${card(id)}; return { name: c.querySelector(".ssh-name").textContent, dest: c.querySelector(".ssh-dest").textContent, os: !!c.querySelector(".ssh-os"), warn: c.querySelector(".ssh-nosandbox").textContent, acts: [...c.querySelectorAll(".ssh-actions button")].map((b) => b.dataset.uiKey) }; })()`);
      expect(c).toEqual({ name: ALIAS, dest: ALIAS, os: true, warn: await tr(page, "ssh.noSandbox"), acts: [`disconnect:${id}`, `edit:${id}`, `remove:${id}`] });
      // (Stage 4.8b) waited for: the card follows event: ssh, which can come before the test call's answer and the list
      // read after it (sshTest says "connected" only then; under load the line still said "trusted"). (Stage 5.1p) It
      // never said it when the probe's event loaded the list again over sshTest's own load: an app bug, fixed there
      const connected = await tr(page, "ssh.connected", { name: ALIAS });
      await page.until(`document.getElementById("ssh-msg").textContent === ${JSON.stringify(connected)}`, "the line says connected");
      // every remote command went over the master (never a direct connection of its own)
      expect(fake.calls().filter((x) => x.mode === "fallback")).toEqual([]);
      // 390 px: the tab does not scroll sideways, the card fits
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the app's phone layout");
        const fit = await page.eval<any>(`(() => { const p = document.getElementById("st-ssh"), r = ${card(id)}.getBoundingClientRect(); return { doc: document.documentElement.scrollWidth <= 390, pane: p.scrollWidth <= p.clientWidth, card: r.left >= 0 && r.right <= 390, wide: [...p.querySelectorAll("*")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 390.5).map((n) => n.className) }; })()`);
        expect(fit).toEqual({ doc: true, pane: true, card: true, wide: [] });
      } finally { await viewport(page, null); }
      await page.until(`innerWidth > 390`, "the desktop width again");
      await closeSettings(ctx);
    },
  },
  {
    name: "ssh (Stage 3.9g): the picker's remote group — the host's fake home browsed, a folder opened as a project; its row (remote icon, host:~/path), the host chip",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const id = made.hostId;
      if (!id) throw new Error("no host (the first step failed)");
      rhome = realpathSync(fake.remoteHome(HOSTNAME));
      root = join(rhome, "e2e-remote-proj");
      mkdirSync(join(root, "sub"), { recursive: true });
      writeFileSync(join(root, "hello.txt"), "on the remote\n");
      // New's ▾ > "Add a project…": the picker, its remote group has the host (its dot in the ready tone)
      await page.eval(`document.getElementById("new-pick").click()`);
      await page.until(`!document.getElementById("project-menu").hidden && !!${q('#project-menu [data-act="add"]')}`, "the project menu");
      await page.eval(`${q('#project-menu [data-act="add"]')}.click()`);
      const group = await tr(page, "ssh.picker.group");
      const place = `[...document.querySelectorAll("#pk-places .pk-places-g")].filter((g) => g.querySelector(".pk-places-h").textContent === ${JSON.stringify(group)}).map((g) => g.querySelector(".pk-place"))[0]`;
      await page.until(`!document.getElementById("picker").hidden && !!${place}`, "the picker's remote group");
      expect(await page.eval(`[${place}.querySelector(".pk-place-name").textContent, ${place}.querySelector(".ssh-dot").dataset.tone, ${place}.title.startsWith(${JSON.stringify(`${ALIAS} · `)})]`)).toEqual([ALIAS, "ok", true]);
      await page.eval(`${place}.click()`);
      // the host's home listed: "e2ebox:" before the crumbs, the project folder among its folders
      const item = `[...document.querySelectorAll("#pk-list .pk-item")].find((b) => b.dataset.path === ${JSON.stringify(root)})`;
      await page.until(`(${q("#pk-crumbs .pk-crumb-host")} || {}).textContent === ${JSON.stringify(`${ALIAS}:`)} && !!${item}`, "the host's home listed");
      expect(await page.eval(`${q('#pk-crumbs .pk-crumb[aria-current="location"]')}.title`)).toBe(rhome);
      // into the folder (Enter), then Open: a project on the host and a session in it
      await page.eval(`${item}.focus()`);
      await page.key("Enter", "Enter", 13);
      await page.until(`${q('#pk-crumbs .pk-crumb[aria-current="location"]')}.title === ${JSON.stringify(root)} && !!document.querySelector('#pk-list .pk-item') && !document.getElementById("pk-open").disabled`, "the project folder listed");
      expect(await page.eval(`document.getElementById("pk-sel-path").title`)).toBe(`${ALIAS}:${root}`);
      const before = ((await (await fetch(`${ctx.fragSrv.base}/api/sessions?all=1`)).json()) as any).sessions.map((s: any) => String(s.id));
      await page.eval(`document.getElementById("pk-open").click()`);
      await page.until(`document.getElementById("picker").hidden && /^#\\d+$/.test(location.hash) && !${JSON.stringify(before)}.includes(location.hash.slice(1)) && ${shown} === location.hash.slice(1) && ${layers(0)}`, "a session in the new project");
      made.sid = await page.eval<string>(`location.hash.slice(1)`);
      const proj = ((await (await fetch(`${ctx.fragSrv.base}/api/projects`)).json()) as any).projects.find((p: any) => p.host);
      expect([proj?.path, proj?.host, proj?.display, proj?.available]).toEqual([root, { id, name: ALIAS }, `${ALIAS}:~/e2e-remote-proj`, true]);
      made.pid = proj.id as string;
      // the sidebar's project header: the remote icon and "e2ebox:~/e2e-remote-proj"
      await page.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
      const head = `document.querySelector('#sessions .proj-head[data-project="${made.pid}"]')`;
      await page.until(`!!${head}`, "the remote project's header");
      expect(await page.eval(`[!!${head}.querySelector(".proj-remote"), ${head}.querySelector(".proj-path").textContent, ${head}.classList.contains("unavailable")]`)).toEqual([true, `${ALIAS}:~/e2e-remote-proj`, false]);
      // the session header's host chip: the host's name, the ready tone; its title says the state
      await page.until(`!document.getElementById("ssh-chip").hidden && document.querySelector("#ssh-chip .ssh-chip-text").textContent === ${JSON.stringify(ALIAS)} && document.getElementById("ssh-chip").dataset.tone === "ok"`, "the host chip");
    },
  },
  {
    name: "ssh (Stage 3.9g): the remote session — the stub model's bash runs on the host (its folder, its output in the reply)",
    async run(ctx) {
      const { page } = ctx;
      if (!made.sid) throw new Error("no remote session (an earlier step failed)");
      await page.until(`${shown} === ${JSON.stringify(made.sid)} && !document.getElementById("text").disabled`, "the remote session, its composer");
      await submit(page, "STUB_BASH:echo ssh-e2e-$((6*7)); pwd; cat hello.txt");
      // the tool card's output: the marker, the remote folder (pwd), the file read there; the reply quotes it
      const out = `ssh-e2e-42\n${root}\non the remote\n`;
      await page.until(`[...document.querySelectorAll("#log .term")].some((n) => n.textContent === ${JSON.stringify(out)})`, "the bash output from the host", 15_000);
      await page.until(`document.getElementById("log").textContent.includes("tool finished: ssh-e2e-42")`, "the reply");
      await page.until(`document.getElementById("stop").hidden`, "the turn over");
      expect(fake.calls().filter((x) => x.mode === "fallback")).toEqual([]);
    },
  },
  {
    name: "ssh (Stage 3.9g): the host down — the card says why, the project row's tooltip gives the reason, the chip's tone follows",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const id = made.hostId;
      if (!id || !made.pid) throw new Error("no host or project (an earlier step failed)");
      // (Stage 10.6aj) the page's project list, asked again at the host's event, answered late as on macOS's runner under
      // load: held until the failure is past its retry time (the server's backoff, BACKOFF_MS; before Stage 10.6ao the row never
      // turned there — a failed host past its retryAt was listed available, with no later event to ask again; now the
      // row is the host's last connection, src/ssh/remote.ts shown)
      const hold = await holdRequests(page, "*/api/projects*");
      const reason = await page.eval<string>(`PiaynLib.requestErrorText("ssh_unreachable", "", {})`);
      expect(reason.length > 0).toBe(true);
      let held = "";
      try {
        fake.fail("unreachable");
        await openSshTab(ctx);
        await page.until(`!!${q(`[data-ui-key="disconnect:${id}"]`)}`, "the card's Disconnect");
        await page.eval(`${q(`[data-ui-key="disconnect:${id}"]`)}.click()`);
        // (Stage 10.6n) the remote session open behind Settings asks for its host again on its own (its page's requests):
        // on macOS's runner, under load, that dial came at once after Disconnect (the status "connecting" with Connect
        // still drawn, Connect gone at the click, or idle never seen in 20 s). So: Disconnect taken (its button gone, the
        // master down), then Connect clicked when it is there and enabled (on Linux it always was, idle); either dial ends
        // unreachable below
        await page.until(`!${q(`[data-ui-key="disconnect:${id}"]`)}`, "disconnected: the card's Disconnect gone");
        await page.eval(`(() => { const b = ${q(`[data-ui-key="connect:${id}"]`)}; if (b && !b.disabled) b.click(); })()`);
        await page.until(`!!${card(id)} && ${card(id)}.dataset.tone === "warn" && (${statusText(id)} || "").includes(${JSON.stringify(reason)})`, "the card failed: unreachable", 20_000);
        expect(await page.eval(`(${statusText(id)}).startsWith(${JSON.stringify(await tr(page, "ssh.st.failed"))})`)).toBe(true);
        expect(await page.eval(`!!${q(`[data-ui-key="retry:${id}"]`)}`)).toBe(true);
        const h = (await hostsOf(ctx)).find((x) => x.id === id);
        held = `the host ${h?.state} ${h?.reason ?? ""} since ${h?.since}, retry at ${h?.retryAt}; ${hold.ids.length} project list request(s) held`;
        while (h && Date.now() < Number(h.retryAt ?? Number(h.since) + BACKOFF_MS) + 300) await Bun.sleep(50);
      } finally { await hold.release(Math.max(1, hold.ids.length)).catch((e) => { throw new Error(`${held}: ${e}`); }); }
      // the project row follows the host's event (no session list refresh): unavailable, the reason in its tooltip; its
      // "+" open (Stage 10.6ao: a new session there dials the host again, tests/ssh-row.test.ts)
      const head = `document.querySelector('#sessions .proj-head[data-project="${made.pid}"]')`;
      const deny = await tr(page, "deny.ssh_unreachable");
      await page.until(`!!${head} && ${head}.classList.contains("unavailable") && ${head}.querySelector(".proj-label").title.endsWith(${JSON.stringify(` · ${deny}`)})`, `the project row unavailable: unreachable (${held})`);
      await closeSettings(ctx);
      expect(await page.eval(`[!!${head}.querySelector(".proj-warn"), ${head}.querySelector(".proj-plus").getAttribute("aria-disabled"), ${head}.querySelector(".proj-plus").title]`))
        .toEqual([true, null, await tr(page, "project.retryNew", { name: await page.eval<string>(`${head}.querySelector(".proj-name").textContent`), reason: deny })]);
      // the chip of the remote session still open: the failed tone, its title the state
      await page.until(`document.getElementById("ssh-chip").dataset.tone === "warn" && document.getElementById("ssh-chip").title.includes(${JSON.stringify(reason)})`, "the chip's tone");
    },
  },
  {
    name: "ssh (Stage 3.9g): cleanup (the session, the project and the host removed, the switch off)",
    async run(ctx) {
      fake.fail("");
      const base = ctx.fragSrv.base;
      const H = { origin: base, "content-type": "application/json" };
      // (Stage 12.3u) the page's look at the remote session's last run end held first: the run ended while the step before
      // had Settings over it, so the page POSTs /seen when Settings closes, just before this; a delete landing while that
      // POST is on its way answers it 404, a console error. Not waited for, the removals still run (a host left behind
      // would fail the first step next time); thrown at the end
      const settled = made.sid ? await seenSettled(base, made.sid).then(() => "", (e: any) => String(e?.message ?? e)) : "";
      if (made.sid) expect((await fetch(`${base}/api/sessions/${made.sid}/delete`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      if (made.pid) expect((await fetch(`${base}/api/projects/${made.pid}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      for (const h of await hostsOf(ctx)) expect((await fetch(`${base}/api/ssh/hosts/${h.id}/remove`, { method: "POST", headers: H, body: "{}" })).status).toBe(200);
      expect((await fetch(`${base}/api/extensions`, { method: "POST", headers: H, body: JSON.stringify({ id: "ssh", on: false }) })).status).toBe(200);
      Object.assign(made, { hostId: undefined, pid: undefined, sid: undefined });
      // nothing uses the fake any more (no host, the switch off): its folder goes (the server keeps only its path)
      rmSync(FAKE_ROOT, { recursive: true, force: true });
      expect(settled).toBe("");
    },
  },
] satisfies E2EStep[];
