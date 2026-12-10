// Stage 10.6s (D527; the keychain design .wt/notes/10.6/design-keychain.md §3.2, §3.4, §4 "e2e"): a macOS SSH host's
// login keychain in a real page, on the fragment server whose ssh is ssh.ts's fake (tests/fixtures/fake-ssh; this
// module's host, KC_HOSTNAME, is the one where `uname -s` says Darwin) and whose host's /usr/bin/security is the fake
// one (tests/fixtures/fake-security: locked per connection, the right password in its state folder) — never a real
// host or keychain. Settings > SSH shows the tab; the host, added and its key trusted from the test process (once the
// add's own first connection ended latched host_key_unknown, as the page's flow does: Stage 10.6z), connects for a
// person ([test]: a request with a person, its answer awaited). (Stage 10.6v, D529) The owner has not said yet that
// they trust the host's account, so nothing opens by itself: the card's "locked" line says why, and its [Unlock keychain] opens the
// dialog (event: ssh-auth kind keychain) with its own words (title, the warning, the scope, the Mac's password field —
// a text field masked by -webkit-text-security, autocomplete off: S2) and the box "I trust this host's account"
// ([Unlock] off until it is checked). Esc puts it aside (the card's button opens it again); a wrong password keeps it
// open with the error line and the tries left (its 409 is the page's console's network line, taken out); the right one
// closes it and the card says unlocked, since when, and offers [Lock again], which locks it. The password is in no argv
// the fake ssh or the fake security saw. Trusted now, the next connection's dialog opens by itself, without the box.
// The last step removes the host and turns the "ssh" switch off, also after a failed step (as ssh.ts: harmless to the
// other modules with it off).
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, postFromPage, setValueAt, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";
import { fake, KC_HOSTNAME } from "./ssh.ts";

const PASSWORD = "e2e-mac pw \"q\" $x-0123456789";
const WRONG = "e2e-wrong-password-0123456789";
/** The host the first step added (the last removes it). */
const made: { hostId?: string } = {};

const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
const card = (id: string) => `document.querySelector('#ssh-list [data-ssh-id="${id}"]')`;
const kcLine = (id: string) => `(${card(id)} && ${card(id)}.querySelector(".ssh-kc"))`;
const askOpen = `(!document.getElementById("ssh-ask").hidden && !!document.querySelector('#ssh-ask .cf-panel[data-kind="keychain"]'))`;
const askShut = `document.getElementById("ssh-ask").hidden`;
const field = q('#ssh-ask input[data-ui-key="ssh-ask"]');
/**
 * (Stage 10.6z) What a failed wait for the card names: the host as GET /api/ssh says it (state, reason, platform, osPin,
 * keychain), the card's text in the page, and the fragment server's last ssh lines.
 */
async function hostReport(ctx: E2ECtx, id: string): Promise<string> {
  const v = await fetch(`${ctx.fragSrv.base}/api/ssh`).then((r) => r.json()).then((b: any) => (b.hosts ?? []).find((h: any) => h.id === id), (e) => String(e));
  const pick = v && typeof v === "object" ? { state: v.state, reason: v.reason, platform: v.platform?.os, osPin: v.osPin, keychain: v.keychain } : v;
  const shown = await ctx.page.eval<string>(`(${card(id)} || { textContent: "(no card)" }).textContent`).catch((e) => String(e));
  const lines = ctx.fragSrv.log().split("\n").filter((l) => /\bssh\b|keychain/i.test(l)).slice(-30).join("\n");
  return `the host: ${JSON.stringify(pick)}\nthe card: ${shown}\nthe fragment server's ssh lines:\n${lines}`;
}
/** A POST from the test process (rule 9: with an Origin). */
async function post(ctx: E2ECtx, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${ctx.fragSrv.base}${path}`, { method: "POST", headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}

export default [
  {
    name: "ssh-keychain (Stage 10.6s, 10.6v): a macOS host connects, nothing opens by itself (not trusted yet: the card says so); the card's button opens the dialog with its own words and the trust box; Esc puts it aside, the button opens it again",
    timeout: 100_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      // the host's login keychain file (show-keychain-info: there, locked) and the fake security's right password
      const kc = join(fake.remoteHome(KC_HOSTNAME), "Library", "Keychains");
      mkdirSync(kc, { recursive: true });
      writeFileSync(join(kc, "login.keychain-db"), "");
      writeFileSync(join(fake.security.dir, "password"), PASSWORD);
      expect(await postFromPage(page, "/api/extensions", { id: "ssh", on: true })).toBe(200);
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`!document.getElementById("settings").hidden`, "settings open");
      await page.eval(`document.getElementById("st-tab-ssh").click()`);
      await page.until(`location.hash === "#settings/ssh" && !document.getElementById("st-ssh").hidden && document.getElementById("ssh-off")?.hidden`, "the SSH tab, the switch on");
      // added (resolved, its hash sent) and its key trusted from here; then [test], a request with a person: the probe
      // finds the keychain locked and that request asks
      const sum = await post(ctx, "/api/ssh/resolve", { dest: KC_HOSTNAME });
      expect(sum.status).toBe(200);
      const add = await post(ctx, "/api/ssh/hosts", { dest: KC_HOSTNAME, expect: sum.body.hash });
      expect(add.status).toBe(201);
      const id = (made.hostId = add.body.id as string);
      // (Stage 10.6z) the add's own first connection (src/features/ssh.ts: in the background, a person's) ends latched
      // host_key_unknown, as in the page's flow (its key check opens on that latch). Trusted before that end, its master
      // (spawned before the trust) still says unknown after it, and [test] joins that start: latched, no keychain line
      // (the merge line's 40 s wait under load, 10.6y1)
      await poll("the add's connection latched host_key_unknown", async () => {
        const h = ((await (await fetch(`${ctx.fragSrv.base}/api/ssh`)).json()) as any).hosts?.find((x: any) => x.id === id);
        return h?.state === "latched" && h.reason === "host_key_unknown" ? true : null;
      }, { ms: 20_000 });
      const scan = await post(ctx, `/api/ssh/hosts/${id}/scan`, {});
      expect((await post(ctx, `/api/ssh/hosts/${id}/trust`, { keys: scan.body.keys.map((k: any) => k.sha256) })).status).toBe(200);
      // (Stage 10.6z) its answer awaited: [test] answers once the host is ready (the probe, the keychain's included,
      // done) or failed with its reason — a connection that failed says so here, not as a card that never came
      const test = await post(ctx, `/api/ssh/hosts/${id}/test`, {});
      expect({ status: test.status, state: test.body?.status?.state, reason: test.body?.status?.reason ?? null }).toEqual({ status: 200, state: "ready", reason: null });
      // (under a loaded machine the probe's security call can outlast its 10 s: the card says "not known" then;
      // [Check again] reads it once more)
      await page.until(`!!${kcLine(id)} && ["locked", "unknown"].includes(${kcLine(id)}.dataset.kc)`, "the card's keychain line", 40_000)
        .catch(async (e) => { throw new Error(`${(e as Error).message}\n${await hostReport(ctx, id)}`); });
      if (await page.eval<boolean>(`${kcLine(id)}.dataset.kc === "unknown"`)) {
        page.events.push(`${new Date().toISOString()} ssh-keychain: the probe said not known; checked again from the card`);
        await page.eval(`${q(`[data-ui-key="checkKeychain:${id}"]`)}.click()`);
        await page.until(`!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "locked"`, "locked after [Check again]", 30_000);
      }
      // (Stage 10.6v, D529) not trusted yet: nothing opened by itself, the card says why
      await Bun.sleep(400);
      expect(await page.eval(`[${askShut}, ${kcLine(id)}.querySelector(".ssh-kc-text").textContent, ${kcLine(id)}.querySelector(".ssh-kc-detail").textContent]`))
        .toEqual([true, await tr(page, "ssh.kc.locked"), await tr(page, "ssh.kc.untrusted")]);
      await page.eval(`${q(`[data-ui-key="unlockKeychain:${id}"]`)}.click()`);
      await page.until(askOpen, "the keychain dialog from the card", 20_000);
      const d = await page.eval<any>(`(() => { const b = document.getElementById("ssh-ask"); const f = ${field}; return { title: b.querySelector("#ssh-ask-title").textContent, lede: b.querySelector("#ssh-ask-prompt").textContent, warn: b.querySelector(".ssh-kc-warn").textContent, scope: b.querySelector(".ssh-kc-scope").textContent, type: f.type, masked: getComputedStyle(f).webkitTextSecurity, autocomplete: f.autocomplete, label: f.getAttribute("aria-label"), focused: document.activeElement === f, trust: [b.querySelector('[data-ui-key="ssh-kc-trust"]').checked, b.querySelector('[data-ui-key="ssh-kc-trust"]').closest("label").textContent], buttons: [...b.querySelectorAll(".cf-actions button")].map((x) => [x.textContent, x.disabled]), app: document.getElementById("app").inert }; })()`);
      expect(d).toEqual({
        title: await tr(page, "ssh.kc.title", { name: KC_HOSTNAME }), lede: await tr(page, "ssh.kc.lede"), warn: await tr(page, "ssh.kc.warn"), scope: await tr(page, "ssh.kc.scope"),
        type: "text", masked: "disc", autocomplete: "off", label: await tr(page, "ssh.kc.password"), focused: true, trust: [false, await tr(page, "ssh.kc.trustCheck")],
        buttons: [[await tr(page, "ssh.kc.later"), false], [await tr(page, "ssh.kc.unlockOk"), true]], app: true,
      });
      // Esc: put aside (nothing sent), the card's button opens the same question again
      await page.key("Escape", "Escape", 27);
      await page.until(`${askShut} && !document.getElementById("app").inert`, "the dialog put aside");
      await page.eval(`${q(`[data-ui-key="unlockKeychain:${id}"]`)}.click()`);
      await page.until(askOpen, "the dialog again from the card");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ssh-keychain (Stage 10.6s, 10.6v): the trust box checked, a wrong password keeps the dialog with the error line and the tries left; the right one unlocks (the card: since when, [Lock again]); the password in no argv; [Lock again] locks it",
    timeout: 100_000,
    async run(ctx) {
      const { page } = ctx;
      const id = made.hostId;
      if (!id) throw new Error("no host (the first step failed)");
      await page.until(askOpen, "the dialog open");
      // the trust box: [Unlock] on once it is checked
      await page.eval(`document.querySelector('#ssh-ask [data-ui-key="ssh-kc-trust"]').click()`);
      await page.until(`!document.querySelectorAll("#ssh-ask .cf-actions button")[1].disabled`, "[Unlock] on");
      // (Stage 11.1o) a Korean input method's compositions in the masked text field (Chrome's own composition events):
      // left alone while composing, the keys once each is committed (안 → dks, ㅃ → Q), at the caret
      await page.eval(setValueAt(field, "", { focus: true }));
      for (const step of ["ㅇ", "아", "안"]) await page.send("Input.imeSetComposition", { text: step, selectionStart: 1, selectionEnd: 1 });
      expect(await page.eval(`${field}.value`)).toBe("안");
      await page.send("Input.insertText", { text: "안" });
      await page.send("Input.imeSetComposition", { text: "ㅃ", selectionStart: 1, selectionEnd: 1 });
      await page.send("Input.insertText", { text: "ㅃ" });
      await page.until(`${field}.value === "dksQ"`, "the keys in the field", 5_000).catch(async (e) => { throw new Error(`${e}: ${JSON.stringify(await page.eval(`${field}.value`))}`); });
      expect(await page.eval(`[${field}.selectionStart, ${field}.selectionEnd]`)).toEqual([4, 4]);
      // wrong: the server answers 409 keychain_wrong_password {left}; the dialog stays, its field empty
      await page.eval(setValueAt(field, WRONG, { focus: true }));
      await page.eval(`document.querySelectorAll("#ssh-ask .cf-actions button")[1].click()`);
      await page.until(`!document.querySelector("#ssh-ask .ssh-ask-err").hidden`, "the error line", 40_000);
      const wrong = await tr(page, "ssh.kc.wrong");
      expect(await page.eval(`[${askOpen}, ${field}.value, document.querySelector("#ssh-ask .ssh-ask-err").textContent]`)).toEqual([true, "", `${wrong} ${await tr(page, "ssh.kc.left", { count: 4 })}`]);
      // (the refusal is the browser's network log line, asked for; nothing else)
      const mine = page.errors.splice(0);
      expect(mine.filter((e) => !/^log \(network\): Failed to load resource: the server responded with a status of 409 \(Conflict\) \S+\/api\/ssh\/auth\/[\w-]+$/.test(e))).toEqual([]);
      // right: closed, the line says so, the card's keychain line unlocked (event: ssh)
      await page.eval(setValueAt(field, PASSWORD, { focus: true }));
      await page.eval(`document.querySelectorAll("#ssh-ask .cf-actions button")[1].click()`);
      await page.until(`${askShut} && !document.getElementById("app").inert`, "the dialog closed", 40_000);
      await page.until(`!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "unlocked"`, "the card's keychain line unlocked", 20_000);
      expect(await page.eval(`[document.getElementById("ssh-msg").textContent, ${kcLine(id)}.querySelector(".ssh-kc-text").textContent, ${kcLine(id)}.querySelector("button").textContent, !!${kcLine(id)}.querySelector(".ssh-kc-detail")]`))
        .toEqual([await tr(page, "ssh.kc.done", { name: KC_HOSTNAME }), await tr(page, "ssh.kc.unlocked"), await tr(page, "ssh.kc.lock"), true]);
      // the passwords went to security's stdin only: no argv of the fake ssh or of the fake security holds them
      const argv = JSON.stringify([fake.calls().map((c) => [c.argv, c.command ?? ""]), fake.security.calls().map((c) => c.argv)]);
      expect([argv.includes(PASSWORD), argv.includes(WRONG), argv.includes("unlock-keychain")]).toEqual([false, false, true]);
      // [Lock again]: locked (the card's line follows), said in the tab's line. (Stage 10.6am) Two signals: the server
      // locks, looks again and sends `event: ssh` (the card's line) before it answers the POST; the tab's line is set
      // from that answer (web/features/ssh/edits.ts verb). Under load the answer came after the event (macOS CI
      // 48033098873, load 21.6: the card locked, the line still the unlock's) — so the answer is held here until the
      // card says locked, always that order, and the line is waited for once it goes
      const lockDone = await tr(page, "ssh.kc.lockDone", { name: KC_HOSTNAME });
      await page.eval(`(() => { const f0 = window.fetch, h = window.__e2eKcHold = { on: true, held: [], f0 };
        window.fetch = async (u, o) => { const r = await f0(u, o); if (h.on && String(u).endsWith("/keychain-lock")) await new Promise((go) => h.held.push(go)); return r; }; })()`);
      try {
        await page.eval(`${q(`[data-ui-key="lockKeychain:${id}"]`)}.click()`);
        await page.until(`window.__e2eKcHold.held.length > 0`, "[Lock again]'s answer held", 20_000);
        await page.until(`!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "locked"`, "locked again (its event, before its answer)", 20_000);
      } finally {
        await page.eval(`(() => { const h = window.__e2eKcHold; if (h) { h.on = false; window.fetch = h.f0; for (const go of h.held.splice(0)) go(); } })()`);
      }
      await page.until(`document.getElementById("ssh-msg").textContent === ${JSON.stringify(lockDone)}`, "the tab's line: locked again (from the answer)", 20_000)
        .catch(async (e) => { throw new Error(`${(e as Error).message}\nthe tab's line: ${await page.eval<string>(`document.getElementById("ssh-msg").textContent`).catch(String)}`); });
      expect(await page.eval(`${kcLine(id)}.dataset.kc`)).toBe("locked");
      expect(fake.security.calls().some((c) => c.argv[0] === "lock-keychain")).toBe(true);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ssh-keychain (Stage 10.6v): trusted now, the next connection's dialog opens by itself, without the trust box",
    timeout: 100_000,
    async run(ctx) {
      const { page } = ctx;
      const id = made.hostId;
      if (!id) throw new Error("no host (the first step failed)");
      expect((await post(ctx, `/api/ssh/hosts/${id}/disconnect`, {})).status).toBe(200);
      await page.until(`!${kcLine(id)}`, "the line gone with the connection", 20_000);
      void post(ctx, `/api/ssh/hosts/${id}/test`, {}).catch(() => {});
      await page.until(askOpen, "the keychain dialog by itself", 40_000);
      expect(await page.eval(`[!!document.querySelector('#ssh-ask [data-ui-key="ssh-kc-trust"]'), document.querySelectorAll("#ssh-ask .cf-actions button")[1].disabled]`)).toEqual([false, false]);
      await page.key("Escape", "Escape", 27);
      await page.until(`${askShut} && !document.getElementById("app").inert`, "the dialog put aside");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ssh-keychain (Stage 10.6s): cleanup — the host removed, the switch off",
    timeout: 20_000,
    async run(ctx) {
      try {
        if (made.hostId) expect((await post(ctx, `/api/ssh/hosts/${made.hostId}/remove`, {})).status).toBe(200);
      } finally {
        made.hostId = undefined;
        expect((await post(ctx, "/api/extensions", { id: "ssh", on: false })).status).toBe(200);
        rmSync(fake.remoteHome(KC_HOSTNAME), { recursive: true, force: true });
        rmSync(join(fake.security.dir, "password"), { force: true });
      }
    },
  },
] satisfies E2EStep[];
