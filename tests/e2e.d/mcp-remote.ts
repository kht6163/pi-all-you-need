// Stage 7.6g (wave 7.6, D391-D405; the design's §10.5): MCP servers of an SSH host in a real page, on the fragment
// server whose ssh is the fake (tests/fixtures/fake-ssh: every "remote" command runs on this machine in the fake's
// remote home; never ~/.ssh, a real host, a real MCP package or registry). Both switches on and a host with its key
// trusted and a remote project on it (from the test process; tests/e2e.d/ssh.ts walks those dialogs). Settings > MCP:
// the view listbox's "SSH hosts" group, the host's view (its servers, this computer's global ones to read); a stdio
// command line pasted there (tests/fixtures/fake-mcp.ts under bun; the add card says it runs on the host), its card
// (scope "host: <name>", "stdio · <name>"), approved in the dialog that names the host and its destination, turned on,
// run there by the helper's mcp mode and Tested. An HTTP server on the host's loopback (an in-process fake MCP server:
// the fake host is this machine), approved in the dialog that names the host, Tested through the master's forward; its
// card says "via <host>". The remote project's view: its three groups (its own, the host's, this computer's global
// ones), a global server turned off there; a session of that project calls the host's tool and its card names the
// host. At 390 px the tab does not scroll sideways. The last step deletes the servers, the session, the project and
// the host and turns both switches off, also after a failed step.
//
// The fake ssh is tests/e2e.d/ssh.ts's: README rule 4 lets no two modules give PIAYN_SSH different values, and that
// module's serverEnv is the fragment server's ssh, so this one takes the fake's folder from it (writing nothing at
// load). Its host is another destination ("mcpbox", not ssh.ts's alias) with its own host key and remote home, and
// this module's last step removes it: ssh.ts's steps (no host yet, the first key unknown) see nothing of it (in one
// module file "mcp-remote" runs before "ssh").
import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { freshSession, leave, postFromPage, seenSettled, setValueAt, shown, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { client } from "../helpers/http.ts";
import { FAKE_MCP, fakeMcpHttp, MCP_TEST_BUN } from "../helpers/mcp.ts";
import { poll } from "../helpers/poll.ts";
import { serverEnv as sshServerEnv } from "./ssh.ts";

/** The fake ssh's folder (<dir>/bin/ssh is the wrapper the fragment server runs). */
const FAKE_DIR = dirname(dirname(sshServerEnv.PIAYN_SSH));
const DEST = "mcpbox";
/** What the steps made (the last step removes it). */
const made: { home?: string; hostId?: string; pid?: string; sid?: string; stdio?: string; http?: string; global?: string; stop?: () => void } = {};

const q = (sel: string) => `document.querySelector(${JSON.stringify(sel)})`;
const cardOf = (id: string) => `document.querySelector('#smc-list [data-mcp-id="${id}"]')`;
const type = (sel: string, v: string) => setValueAt(q(sel), v, { focus: true });
/** The fake ssh's calls (its log: one JSON line each). */
const fakeCalls = (): any[] => (existsSync(join(FAKE_DIR, "log")) ? readFileSync(join(FAKE_DIR, "log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const need = (v: string | undefined, what: string): string => { if (!v) throw new Error(`no ${what} (an earlier step failed)`); return v; };

async function openTab(ctx: E2ECtx) {
  const { page } = ctx;
  await page.eval(`document.getElementById("settings-btn").click()`);
  await page.until(`!document.getElementById("settings").hidden`, "settings open");
  await page.eval(`document.getElementById("st-tab-mcp").click()`);
  await page.until(`location.hash === "#settings/mcp" && !document.getElementById("st-mcp").hidden && document.getElementById("smc-off")?.hidden === true && !!document.getElementById("smc-list")?.firstChild`, "the MCP tab, the switch on");
}
/** The view listbox: open it, pick `value` (a host's id, a project's id, "" for global). */
async function pickView(ctx: E2ECtx, value: string) {
  const { page } = ctx;
  await page.eval(`${q('[data-ui-key="scope"]')}.click()`);
  const opt = `.smc-listbox [data-value="${value}"]`;
  await page.until(`!!${q(opt)}`, `the listbox's option ${value || "global"}`);
  await page.eval(`${q(opt)}.click()`);
  await page.until(`!document.querySelector(".smc-listbox")`, "the listbox closed");
}
/** The group headings of the list (the host's and a project's views). */
const groups = `[...document.querySelectorAll("#smc-list h4.smc-group")].map((n) => n.textContent)`;
/** Approve server `id` in the dialog (it turns on, being off): the dialog's text, after [OK] approved and on. */
async function approveInDialog(ctx: E2ECtx, id: string): Promise<string> {
  const { page } = ctx;
  const card = cardOf(id);
  await page.until(`!!${q(`[data-ui-key="approve:${id}"]`)}`, "the card's Approve");
  await page.eval(`${q(`[data-ui-key="approve:${id}"]`)}.click()`);
  await page.until(`!document.getElementById("confirm").hidden && document.getElementById("cf-body").children.length > 4`, "the approve dialog");
  const body = await page.eval<string>(`document.getElementById("cf-body").textContent`);
  await page.eval(`document.getElementById("cf-ok").click()`);
  await page.until(`document.getElementById("confirm").hidden && !!${card} && ${card}.querySelector(".smc-ap").dataset.state === "approved" && !!${card}.querySelector('[data-ui-key="on:${id}:true"][aria-checked="true"]')`, "approved and on", 20_000);
  return body;
}
/** [Test] on the card of `id`: the line says it passed. */
async function testInCard(ctx: E2ECtx, id: string) {
  const { page } = ctx;
  const card = cardOf(id);
  await page.until(`!!${card}.querySelector('[data-ui-key="test:${id}"]:not([disabled])')`, "Test offered", 20_000);
  await page.eval(`${card}.querySelector('[data-ui-key="test:${id}"]').click()`);
  await page.until(`document.getElementById("smc-msg").className.includes("ok") && document.getElementById("smc-msg").textContent.startsWith(PiaynI18n.t("mcp.testOk", { count: 8, ms: 0 }).split(" · ")[0])`, "Test passed", 30_000);
}

export default [
  {
    name: "mcp-remote (Stage 7.6g): a host's view — a pasted stdio server runs on the host: the add card's note, its card, the dialog naming the host, Test",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      made.home = await freshSession(ctx);
      const c = client(ctx.fragSrv.base);
      for (const id of ["ssh", "mcp"]) expect(await postFromPage(page, "/api/extensions", { id, on: true })).toBe(200);
      // the host: added, its key trusted, connected; a remote project on it
      const r = await c.post("/api/ssh/resolve", { dest: DEST });
      expect(r.status).toBe(200);
      const add = await c.post("/api/ssh/hosts", { dest: DEST, expect: r.j.hash });
      expect(add.status).toBe(201);
      const hostId = (made.hostId = String(add.j.id));
      const host = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId);
      let last: any;
      // the server tries the new host at once and stops at its unknown key (ssh.ts's key dialog opens then); trusted, connected
      await poll("the host's key unknown", async () => { last = await host(); return last?.state === "latched" && last.reason === "host_key_unknown"; }, { ms: 20_000, last: () => last });
      const scan = await c.post(`/api/ssh/hosts/${hostId}/scan`, {});
      expect([scan.status, scan.j.keys.length > 0]).toEqual([200, true]);
      expect((await c.post(`/api/ssh/hosts/${hostId}/trust`, { keys: scan.j.keys.map((k: any) => k.sha256) })).status).toBe(200);
      await poll("the host ready", async () => {
        last = await host();
        if (last?.state === "ready") return true;
        if (last?.state !== "connecting") expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
        return false;
      }, { ms: 30_000, every: 250, last: () => last });
      const rhome = join(FAKE_DIR, "remote", DEST);
      mkdirSync(join(rhome, "mcp-e2e-proj"), { recursive: true });
      const p = await c.post("/api/projects", { host: hostId, path: realpathSync(join(rhome, "mcp-e2e-proj")) });
      expect(p.status).toBe(201);
      made.pid = String(p.j.id);
      // a session there (step 3 uses it); the page loads again to know both (another client's project and session
      // reach a page at its next list read)
      const s = await c.post("/api/sessions", { projectId: made.pid });
      expect(s.status).toBe(201);
      made.sid = String(s.j.id);
      await leave(page);
      await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib && !document.getElementById("new").disabled && __piayn.projects.some((p) => p.id === ${JSON.stringify(made.pid)}) && !!document.querySelector('#sessions .s-row[data-id="${made.sid}"]')`, "the app again, the remote project and its session known");
      // Settings > MCP: the listbox's SSH hosts group has the host; its view: no server there, the global ones to read
      await openTab(ctx);
      await page.eval(`${q('[data-ui-key="scope"]')}.click()`);
      await page.until(`!!${q(`.smc-listbox [data-value="${hostId}"]`)}`, "the host in the listbox");
      const lb = await page.eval<any>(`(() => { const o = ${q(`.smc-listbox [data-value="${hostId}"]`)}; return { group: o.closest('[role="group"]').querySelector(".smc-lb-caption").textContent, label: o.querySelector(".smc-option-label").textContent, hint: o.querySelector(".smc-option-hint").textContent }; })()`);
      expect(lb).toEqual({ group: await tr(page, "mcp.scope.hosts"), label: DEST, hint: await tr(page, "mcp.scope.hostHint", { dest: DEST }) });
      await page.eval(`${q(`.smc-listbox [data-value="${hostId}"]`)}.click()`);
      await page.until(`JSON.stringify(${groups}) === ${JSON.stringify(JSON.stringify([await tr(page, "mcp.group.hostServers", { host: DEST }), await tr(page, "mcp.group.globalsHere")]))}`, "the host's view");
      expect(await page.eval(`${q("#smc-list .smc-empty")}.textContent`)).toBe(await tr(page, "mcp.noneHost"));
      // add: the pasted line, the note says where it runs, added to the host
      await page.eval(`document.getElementById("smc-add-btn").click()`);
      await page.until(`!!document.getElementById("smc-paste")`, "the add card");
      await page.eval(type("#smc-paste", `${MCP_TEST_BUN} ${FAKE_MCP}`));
      await page.eval(`${q('[data-ui-key="a:parse"]')}.click()`);
      await page.until(`!!document.querySelector("#smc-add .smc-cand")`, "the parsed server");
      expect(await page.eval(`${q('[data-ui-key="a:scope"] .smc-select-value')}.textContent`)).toBe(DEST); // (the view's host)
      expect(await page.eval(`${q("#smc-add .smc-cand-note")}.textContent`)).toBe(await tr(page, "mcp.hostNoteRemote", { host: DEST }));
      await page.eval(type('[data-ui-key="a:0:name"]', "rfs"));
      await page.eval(`${q('[data-ui-key="a:ok"]')}.click()`);
      await page.until(`document.getElementById("smc-add").hidden && [...document.querySelectorAll("#smc-list .smc-card .smc-name")].some((n) => n.textContent === "rfs")`, "the new card", 20_000);
      const id = (made.stdio = await page.eval<string>(`[...document.querySelectorAll("#smc-list .smc-card")].find((n) => n.querySelector(".smc-name").textContent === "rfs").dataset.mcpId`));
      const pills = await page.eval<string[]>(`[...${cardOf(id)}.querySelectorAll(".smc-card-head .smc-pill")].map((n) => n.textContent)`);
      expect(pills.slice(0, 2)).toEqual([await tr(page, "mcp.scope.host", { host: DEST }), await tr(page, "mcp.tr.stdioOn", { host: DEST })]);
      // the dialog: the host and its destination first, the program (its realpath on the host) and the script
      const body = await approveInDialog(ctx, id);
      for (const s of [await tr(page, "mcp.approve.remoteStdio", { name: DEST, dest: DEST }), realpathSync(MCP_TEST_BUN), FAKE_MCP]) expect([s, body.includes(s)]).toEqual([s, true]);
      await testInCard(ctx, id);
      const srv = (await c.get(`/api/mcp?host=${hostId}`)).j.servers.find((s: any) => s.id === id);
      expect([srv.status.config, srv.instances.map((i: any) => i.state)]).toEqual(["ok", ["ready"]]);
      // the helper's mcp mode ran it on the host (a channel over the master)
      expect(fakeCalls().some((x) => String(x.command ?? "").endsWith(" mcp'"))).toBe(true);
    },
  },
  {
    name: "mcp-remote (Stage 7.6g): an HTTP server on the host's loopback — the dialog naming the host, Test through the master's forward, the card's via",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const hostId = need(made.hostId, "host");
      const c = client(ctx.fragSrv.base);
      const m = fakeMcpHttp({ name: "rweb" });
      made.stop = m.stop;
      // the host classifies the address (its loopback: this machine for the fake host)
      const r = await c.post("/api/mcp", { name: "rweb", scope: "host", hostId, transport: "http", http: { url: m.url } });
      expect([r.status, r.j.server?.http?.net, r.j.server?.approval?.state]).toEqual([201, "loopback", "needed"]);
      const id = (made.http = String(r.j.server.id));
      await page.until(`!!${cardOf(id)}`, "its card (from the event)");
      const pills = await page.eval<string[]>(`[...${cardOf(id)}.querySelectorAll(".smc-card-head .smc-pill")].map((n) => n.textContent)`);
      expect(pills.slice(0, 2)).toEqual([await tr(page, "mcp.scope.host", { host: DEST }), await tr(page, "mcp.viaHost", { host: DEST, net: await tr(page, "mcp.net.loopback") })]);
      const body = await approveInDialog(ctx, id);
      for (const s of [await tr(page, "mcp.approve.remoteHttp", { name: DEST, dest: DEST }), m.origin]) expect([s, body.includes(s)]).toEqual([s, true]);
      await testInCard(ctx, id);
      // over the master's forward to the address the host resolved
      expect(fakeCalls().filter((x) => x.mode === "control" && x.op === "forward").map((x) => String(x.forward).split(":").slice(1).join(":"))).toContain(`127.0.0.1:${m.port}`);
      expect(m.requests.some((x) => x.rpc.includes("tools/list"))).toBe(true);
    },
  },
  {
    name: "mcp-remote (Stage 7.6g): the remote project's view — its three groups, a global server off there; its session calls the host's tool; 390 px",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const pid = need(made.pid, "remote project"), id = need(made.stdio, "stdio server");
      const c = client(ctx.fragSrv.base);
      // a global server (it runs on this computer): left off, its per-project switch is what this step uses
      const g = await c.post("/api/mcp", { name: "gfs", scope: "global", transport: "stdio", stdio: { line: `${MCP_TEST_BUN} ${FAKE_MCP}` } });
      expect(g.status).toBe(201);
      const gid = (made.global = String(g.j.server.id));
      const sid = need(made.sid, "remote session");
      await pickView(ctx, pid);
      await page.until(`JSON.stringify(${groups}) === ${JSON.stringify(JSON.stringify([await tr(page, "mcp.group.project"), await tr(page, "mcp.group.hostServers", { host: DEST }), await tr(page, "mcp.group.globalsHere")]))}`, "the remote project's three groups");
      await page.until(`!!document.querySelector('.smc-grow[data-mcp-id="${id}"]') && !!document.querySelector('.smc-grow[data-mcp-id="${gid}"]')`, "the host's and the global rows");
      await page.eval(`${q(`[data-ui-key="here:${gid}:false"]`)}.click()`);
      await page.until(`!!document.querySelector('[data-ui-key="here:${gid}:false"][aria-checked="true"]')`, "the global server off in the remote project");
      expect((await c.get(`/api/mcp?project=${pid}`)).j.servers.find((s: any) => s.id === gid).projectsOff).toEqual([pid]);
      // 390 px: the tab does not scroll sideways, nothing is wider than the window
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the app's phone layout");
        const fit = await page.eval<any>(`(() => { const p = document.getElementById("st-mcp"); return { doc: document.documentElement.scrollWidth <= 390, pane: p.scrollWidth <= p.clientWidth, wide: [...p.querySelectorAll("*")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 390.5).map((n) => n.className) }; })()`);
        expect(fit).toEqual({ doc: true, pane: true, wide: [] });
      } finally { await viewport(page, null); }
      await page.until(`innerWidth > 390`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
      // the remote project's session calls the host's tool: its card names the host
      await page.eval(`location.hash = "#${sid}"`);
      await page.until(`${shown} === ${JSON.stringify(sid)} && !document.getElementById("text").disabled`, "the remote session, its composer");
      await submit(page, `STUB_TOOL:mcp__rfs__echo {"text":"from the host"}`);
      const tc = `[...document.querySelectorAll("#log .tool")].find((n) => n.querySelector(".smc-tc") && n.querySelector(".verb").textContent === "echo")`;
      await page.until(`!!(${tc}) && (${tc}).dataset.status === "done"`, "the MCP tool card, done", 30_000);
      expect(await page.eval(`[(${tc}).querySelector(".smc-tc").textContent, (${tc}).querySelector("pre.term").textContent.includes("from the host")]`))
        .toEqual([await tr(page, "mcp.card.ssh", { server: "rfs", host: DEST }), true]);
      await page.until(`document.getElementById("stop").hidden`, "the turn over");
      // every remote command went over the master (the fake's log is ssh.ts's too: it checks the same)
      expect(fakeCalls().filter((x) => x.mode === "fallback")).toEqual([]);
    },
  },
  {
    name: "mcp-remote (Stage 7.6g): cleanup (the servers, the session, the project and the host removed, both switches off)",
    async run(ctx) {
      const { page } = ctx;
      const base = ctx.fragSrv.base;
      const c = client(base);
      // every removal is tried whatever the one before did (a host left behind would fail ssh.ts's first step): the
      // failures are thrown together at the end
      const failed: string[] = [];
      const attempt = async (what: string, fn: () => Promise<unknown>) => { try { await fn(); } catch (e: any) { failed.push(`${what}: ${String(e?.message ?? e).slice(0, 200)}`); } };
      const ok = async (what: string, r: Promise<{ status: number; j: any }>) => { const x = await r; if (x.status !== 200) throw new Error(`${what} answered ${x.status} ${JSON.stringify(x.j)}`); };
      // the page forgets the host's view (the tab keeps its view per browser: a view of a host that is gone answers 400
      // mcp_no_host, a console error, at its next load), leaves the settings and the remote session (README rule 11:
      // back on step 1's session, what it asked for answered)
      await attempt("the page", async () => {
        await page.eval(`localStorage.setItem("piayn.mcp.scope", ""); if (!document.getElementById("settings").hidden) document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden`, "settings closed");
        // (Stage 12.3u) the page's look at the remote session's last run end (the step before's) held by the server before
        // the page leaves it: the page POSTs /seen when that end's `sessions` event comes (100 ms after the run's state),
        // and the delete below landing while that POST is on its way answers it 404, a console error
        if (made.sid) await attempt("the page's look at the run end", () => seenSettled(base, made.sid!));
        if (made.home && made.sid) {
          await page.eval(`location.hash = "#${made.home}"`);
          await page.until(`${shown} === ${JSON.stringify(made.home)} && !(__piayn.lastState && __piayn.lastState.busy) && __piayn.changeLooks.size === 0`, "step 1's session, the page's looks answered");
        }
      });
      for (const id of [made.stdio, made.http, made.global]) if (id) await attempt(`delete ${id}`, () => ok(`DELETE /api/mcp/${id}`, c.del(`/api/mcp/${id}`)));
      await attempt("the fake HTTP server", async () => made.stop?.());
      if (made.sid) await attempt("the session", () => ok("the session's delete", c.post(`/api/sessions/${made.sid}/delete`, {})));
      if (made.pid) await attempt("the project", () => ok("the project's remove", c.post(`/api/projects/${made.pid}/remove`, {})));
      if (made.hostId) await attempt("the host", () => ok("the host's remove", c.post(`/api/ssh/hosts/${made.hostId}/remove`, {})));
      for (const id of ["mcp", "ssh"]) await attempt(`the ${id} switch`, () => ok(`the ${id} switch`, c.post("/api/extensions", { id, on: false })));
      for (const k of Object.keys(made) as (keyof typeof made)[]) delete made[k];
      expect(failed).toEqual([]);
    },
  },
] satisfies E2EStep[];
