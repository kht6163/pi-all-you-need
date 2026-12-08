// Stage 10.6s (D527; the keychain design .wt/notes/10.6/design-keychain.md §3.2, §3.4, §4 "e2e"): a macOS SSH host's
// login keychain in a real page, on the fragment server whose ssh is ssh.ts's fake (tests/fixtures/fake-ssh; this
// module's host, KC_HOSTNAME, is the one where `uname -s` says Darwin) and whose host's /usr/bin/security is the fake
// one (tests/fixtures/fake-security: locked per connection, the right password in its state folder) — never a real
// host or keychain. Settings > SSH shows the tab; the host, added and its key trusted from the test process, connects
// for a person ([test]: a request with a person), so the server asks: the keychain dialog opens by itself (event:
// ssh-auth kind keychain) with its own words (title, warning, the Mac's password field) over the card's "locked" line.
// Esc puts it aside (the card's [Unlock keychain] opens it again); a wrong password keeps it open with the error line
// and the tries left (its 409 is the page's console's network line, taken out); the right one closes it and the card
// says unlocked. The password is in no argv the fake ssh or the fake security saw. The last step removes the host and
// turns the "ssh" switch off, also after a failed step (as ssh.ts: harmless to the other modules with it off).
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, postFromPage, setValueAt, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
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
/** A POST from the test process (rule 9: with an Origin). */
async function post(ctx: E2ECtx, path: string, body: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${ctx.fragSrv.base}${path}`, { method: "POST", headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}

export default [
  {
    name: "ssh-keychain (Stage 10.6s): a macOS host connects, the keychain dialog opens by itself with its own words over the card's locked line; Esc puts it aside, the card's button opens it again",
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
      const scan = await post(ctx, `/api/ssh/hosts/${id}/scan`, {});
      expect((await post(ctx, `/api/ssh/hosts/${id}/trust`, { keys: scan.body.keys.map((k: any) => k.sha256) })).status).toBe(200);
      void post(ctx, `/api/ssh/hosts/${id}/test`, {}).catch(() => {});
      // (under a loaded machine the probe's security call can outlast its 10 s: the card says "not known" then and no
      // question opens; [Check again] reads it once more, and the card's button opens the question)
      await page.until(`${askOpen} || (!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "unknown")`, "the keychain dialog by itself (or the card: not known)", 40_000);
      if (!(await page.eval<boolean>(askOpen))) {
        page.events.push(`${new Date().toISOString()} ssh-keychain: the probe said not known; checked again from the card`);
        await page.eval(`${q(`[data-ui-key="checkKeychain:${id}"]`)}.click()`);
        await page.until(`!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "locked"`, "locked after [Check again]", 30_000);
        await page.eval(`${q(`[data-ui-key="unlockKeychain:${id}"]`)}.click()`);
        await page.until(askOpen, "the keychain dialog from the card", 20_000);
      }
      const d = await page.eval<any>(`(() => { const b = document.getElementById("ssh-ask"); return { title: b.querySelector("#ssh-ask-title").textContent, lede: b.querySelector("#ssh-ask-prompt").textContent, warn: b.querySelector(".ssh-kc-warn").textContent, type: ${field}.type, label: ${field}.getAttribute("aria-label"), focused: document.activeElement === ${field}, buttons: [...b.querySelectorAll(".cf-actions button")].map((x) => x.textContent), app: document.getElementById("app").inert }; })()`);
      expect(d).toEqual({
        title: await tr(page, "ssh.kc.title", { name: KC_HOSTNAME }), lede: await tr(page, "ssh.kc.lede"), warn: await tr(page, "ssh.kc.warn"), type: "password",
        label: await tr(page, "ssh.kc.password"), focused: true, buttons: [await tr(page, "ssh.kc.later"), await tr(page, "ssh.kc.unlockOk")], app: true,
      });
      // behind it: the card connected, its keychain line locked with its one button
      await page.until(`!!${kcLine(id)} && ${kcLine(id)}.dataset.kc === "locked"`, "the card's keychain line");
      expect(await page.eval(`${kcLine(id)}.querySelector(".ssh-kc-text").textContent`)).toBe(await tr(page, "ssh.kc.locked"));
      // Esc: put aside (nothing sent), the card's button opens the same question again
      await page.key("Escape", "Escape", 27);
      await page.until(`${askShut} && !document.getElementById("app").inert`, "the dialog put aside");
      await page.eval(`${q(`[data-ui-key="unlockKeychain:${id}"]`)}.click()`);
      await page.until(askOpen, "the dialog again from the card");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "ssh-keychain (Stage 10.6s): a wrong password keeps the dialog with the error line and the tries left; the right one unlocks (the card says so); the password in no argv",
    timeout: 100_000,
    async run(ctx) {
      const { page } = ctx;
      const id = made.hostId;
      if (!id) throw new Error("no host (the first step failed)");
      await page.until(askOpen, "the dialog open");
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
      expect(await page.eval(`[document.getElementById("ssh-msg").textContent, ${kcLine(id)}.querySelector("button")]`)).toEqual([await tr(page, "ssh.kc.done", { name: KC_HOSTNAME }), null]);
      // the passwords went to security's stdin only: no argv of the fake ssh or of the fake security holds them
      const argv = JSON.stringify([fake.calls().map((c) => [c.argv, c.command ?? ""]), fake.security.calls().map((c) => c.argv)]);
      expect([argv.includes(PASSWORD), argv.includes(WRONG), argv.includes("unlock-keychain")]).toEqual([false, false, true]);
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
