// The page's boot run (Stage 8.9e, D438; design 8.9 S1 §6): web/core/boot-run.ts bootRun with a stand-in page in
// happy-dom. Covers the "no provider yet -> Settings > Providers first" path whose source check R3 (8.9d) dropped:
// replace, not push; the route of the hash wins; a session's #id opens it; a 401 drops the early answers and shows the
// login form.
// Run: bun run t tests/web-boot.test.ts
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

await webEnv();
const { bootRun } = await import("../web/core/boot-run.ts");

/** A stand-in page that records what the boot asked of it, in order. */
function standIn(anyConfigured: boolean) {
  const log: string[] = [];
  const nodes: Record<string, any> = {};
  const P: any = {
    LIST: { startActive: () => { log.push("list"); return { answer: Promise.resolve([]) }; }, drop: () => log.push("drop") },
    loadProjects: () => { log.push("projects"); return Promise.resolve([]); },
    loadModels: () => { log.push("models"); return Promise.resolve([]); },
    I18N: { ready: () => { log.push("i18n"); return Promise.resolve(true); } },
    $: (id: string) => (nodes[id] ??= { id, hidden: false, focus: () => log.push(`focus ${id}`) }),
    applyMe: (me: any) => { log.push(`me ${me.auth}`); },
    anyConfigured,
    current: null,
    page: "chat",
    settingsTab: "",
    showSettings: (tab: string) => { log.push(`settings ${tab}`); P.page = "settings"; P.settingsTab = tab; },
    showApp: () => { log.push("app"); return Promise.resolve(); },
    showLogin: () => log.push("login"),
  };
  return { P, log, nodes };
}
const answer = (status: number, body: unknown = {}) => async (url: string) => (url === "/api/me" ? new Response(JSON.stringify(body), { status }) : new Response("[]", { status: 200 }));
const at = (hash: string) => { history.replaceState(null, "", `/${hash}`); return history.length; };

describe("web/core/boot-run.ts bootRun (Stage 8.9e)", () => {
  test("no provider configured, no hash: Settings > Providers first (#settings/providers by replace), before the app", async () => {
    const len = at("");
    const { P, log, nodes } = standIn(false);
    await bootRun(P, answer(200, { auth: "off" }) as any);
    expect([location.hash, history.length]).toEqual(["#settings/providers", len]);
    expect(log).toEqual(["list", "projects", "models", "i18n", "me off", "settings providers", "app", "focus st-tab-providers"]);
    expect(nodes.logout.hidden).toBe(true);
  });

  test("no provider configured but #settings/models: the route wins", async () => {
    at("#settings/models");
    const { P, log } = standIn(false);
    await bootRun(P, answer(200, { auth: "token" }) as any);
    expect(location.hash).toBe("#settings/models");
    expect(log.filter((x) => x.startsWith("settings"))).toEqual(["settings models"]);
  });

  test("configured and #12: that session is the current one; no settings", async () => {
    at("#12");
    const { P, log, nodes } = standIn(true);
    await bootRun(P, answer(200, { auth: "token" }) as any);
    expect([P.current, location.hash, nodes.logout.hidden]).toEqual(["12", "#12", false]);
    expect(log.slice(4)).toEqual(["me token", "app"]);
  });

  test("a 401: the early answers dropped, the login form; no app", async () => {
    at("");
    const { P, log } = standIn(false);
    await bootRun(P, answer(401) as any);
    expect(log).toEqual(["list", "projects", "models", "i18n", "drop", "login"]);
    expect(location.hash).toBe("");
  });
});
