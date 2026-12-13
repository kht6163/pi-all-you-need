/**
 * Skill installs from git (Stage 11.1c, D560; design 11.1 §5, §7): the switch "skills-install" (order 59, off by
 * default) and the routes Settings > Skills (Stage 11.1e) uses. The list and load modes are src/features/skills.ts's
 * (Stage 11.1b); the npx skills CLI's routes and manager src/features/skills-npx.ts's (Stage 11.1g), through the same job
 * lock.
 *
 * - POST /api/skills/preview {source, ref?, path?} -> 200 src/skills/install.ts PreviewAnswer: the repository's skills
 *   (network: ls-remote and a depth-1 fetch of the one ref, into the server's bare repository for that URL).
 * - POST /api/skills/install {previewId, pick: [name], replace?} -> 200 {ok, installed: [{id, name, path}]}: written
 *   into $PIAYN_HOME/skills/<name> from the previewed commit (no network); `event: skills` {} to every stream.
 * (c2, D561; design §6)
 * - GET /api/skills (src/features/skills.ts) gets, through src/skills/managers.ts decorateSkillsAnswer, each
 *   $PIAYN_HOME/skills row's `managed` {kind, id, ref?, short?, modified, update?, rollback (Stage 11.1g: whether its
 *   manager can roll back)}, `install` {on} and `check` {auto,
 *   lastCheck?}. GET /api/skills/managed -> {install, check, managed: [ManagedSkill]} (every manager's).
 * - POST /api/skills/check -> {ok, findings: [{id, update?: {commit?, newerTag?}, error?}]}: every manager's check (git:
 *   ls-remote; a moved branch fetched and the skill's files compared), kept in the lock; event: skills.
 * - POST /api/skills/managed/<kind>:<name>/update {force?} -> {ok, id, from, to, changed}; /rollback {commit, force?}
 *   (git: a commit of the skill's history, from the bare repository without the network when it is there; another kind
 *   without a roll back: 409 skill_no_rollback); DELETE /api/skills/managed/<kind>:<name> -> {ok, id} (a skill piayn
 *   installed only: no_such_skill 404 otherwise; allowed with the switch off). A folder changed since it was written:
 *   409 skill_modified {name, files} unless force (then the folder is kept as a backup). (The design's
 *   /api/skills/<id>/... : /api/skills is Stage 11.1b's exact route, so the ids live under a tree of their own.)
 * - POST /api/skills/auto-check {on}: the automatic check (off by default): once a day while on and the switch is on,
 *   it only notes what it found.
 * Refusals {error, code, params?}: 409 skills_install_off (the switch: nothing run), skill_busy {running}, skill_exists
 * {name, by: git | npx | local}, skills_no_git; 400 skill_source_refused {reason: url | scheme | credentials | ref |
 * path | address | dns}, bad_skill_pick {name?}; 404 skill_ref_missing {ref?}, skill_none, skill_preview_gone; 413
 * skill_too_large {what}; 502 / 504 skill_git_failed {step, timeout?}. English and fixed; git's words only in the log.
 * Both auth modes (as push): with --auth off anyone who can reach the server can install a skill when the switch is on;
 * each preview and install is logged with the peer. The answers are maskDeep'd.
 * At registration (each start): src/skills/extract.ts tidySkillsFolder (a write that did not finish).
 */
import { join } from "node:path";
import type { LookupFn } from "../addresses.ts";
import { maskDeep } from "../mask.ts";
import { isJsonObject, Refusal, refuse, refusalReply } from "../refusal.ts";
import type { RunMark } from "../run-mark.ts";
import { tidySkillsFolder } from "../skills/extract.ts";
import type { SkillGitLimits } from "../skills/git.ts";
import { createGitSkills } from "../skills/install.ts";
import { SkillError, skillJob, skillJobRunning } from "../skills/job.ts";
import { managedSkills, managerFor, registerSkillManager, setSkillsAnswerHook, skillManagers, type CheckFinding, type UpdateDone } from "../skills/managers.ts";

/** The automatic check: at most this often; looked at this often. */
export const AUTO_CHECK_MS = 24 * 3600_000;
const AUTO_TICK_MS = 3600_000;
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";

/** The switch (Settings > Extensions, order 59): off until the owner turns it on. */
export const SKILLS_INSTALL_EXTENSION = "skills-install";
registerExtension(SKILLS_INSTALL_EXTENSION, { order: 59, default: false });

export type SkillInstallRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** $PIAYN_HOME */
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The server's run marker (PIAYN_RUN of every git, src/run-mark.ts). */
  mark?: RunMark;
  /** Pushes `event: <name>` to every open stream. */
  notify: (data: string, event: string) => void;
  /** Tests: DNS, shorter limits, each git's pid. */
  lookup?: LookupFn;
  limits?: Partial<SkillGitLimits>;
  onSpawn?: (pid: number, args: string[]) => void;
};

export function registerSkillInstallRoutes(d: SkillInstallRouteDeps) {
  const { route, json, log, extensions } = d;
  try { for (const l of tidySkillsFolder(join(d.home, "skills"))) log(`skills: start tidy: ${l}`); } catch (e: any) { log(`skills: start tidy failed: ${e?.message ?? e}`); }
  const gs = createGitSkills({ home: d.home, env: d.env, ...(d.mark ? { mark: d.mark } : {}), log: (l) => log(l), lookup: d.lookup, limits: d.limits, onSpawn: d.onSpawn });
  const on = () => extensions.isEnabled(SKILLS_INSTALL_EXTENSION);
  const off = () => json(...refusalReply(refuse(Refusal, "skills_install_off", "skill installs are off (Settings > Extensions)", { status: 409 }), "none"));
  const answer = async (fn: () => Promise<unknown>): Promise<Response> => {
    try { return json(200, maskDeep(await fn())); } catch (e) {
      if (e instanceof SkillError) return json(...refusalReply(e));
      throw e;
    }
  };
  /** A POST with a JSON object body of at most `max` bytes, the switch on. */
  const post = (max: number, fn: (body: Record<string, any>, peer: string) => Promise<unknown>) => async ({ req, smallJson, peer }: { req: Request; smallJson: (m: number) => Promise<{ body?: any; error?: Response }>; peer?: string }): Promise<Response> => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    if (!on()) return off();
    const { body, error } = await smallJson(max);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_skill_request", "a JSON object is required", { status: 400 }), "none"));
    return answer(() => fn(body, peer ?? "?"));
  };

  route("/api/skills/preview", {}, post(4096, (body, peer) => skillJob("git preview", async () => {
    log(`skills: preview asked by ${peer}`);
    return gs.preview({ source: body.source, ref: body.ref, path: body.path });
  })));
  route("/api/skills/install", {}, post(8192, (body, peer) => skillJob("git install", async () => {
    log(`skills: install asked by ${peer}`);
    const r = await gs.install(body.previewId, body.pick, body.replace === true);
    changed();
    return { ok: true, ...r };
  })));

  // ---- (c2, D561) the list's extra fields, the check, update, roll back, remove, the automatic check's setting
  registerSkillManager("git", gs.manager);
  const changed = () => d.notify(JSON.stringify({}), "skills");
  const checkState = () => { const l = gs.lock.read(); return { auto: l.autoCheck === true, ...(l.lastCheck ? { lastCheck: l.lastCheck } : {}) }; };
  setSkillsAnswerHook((body) => {
    const byName = new Map(managedSkills().map((m) => [m.name, m]));
    for (const row of body.skills) {
      const m = row.source === "global" ? byName.get(row.name) : undefined;
      if (m) row.managed = { kind: m.kind, id: m.id, ...(m.ref ? { ref: m.ref } : {}), ...(m.short ? { short: m.short } : {}), modified: m.modified === true, ...(m.update ? { update: m.update } : {}), rollback: m.rollback === true };
    }
    body.install = { on: on() };
    body.check = checkState();
  });
  /** Every manager's check (one job); remembered by each; event: skills. */
  const checkAll = () => skillJob("check", async () => {
    const findings: CheckFinding[] = [];
    for (const [kind, m] of skillManagers()) {
      try { findings.push(...await m.check()); } catch (e: any) { findings.push({ id: `${kind}:*`, error: e instanceof SkillError ? e.code : "skill_check_failed" }); }
    }
    // (AU2 #6: every manager's check counts, not only git's — the automatic check's once a day starts here)
    gs.lock.change((l) => { l.lastCheck = Date.now(); });
    changed();
    return findings;
  });
  route("/api/skills/check", {}, post(1024, async (_b, peer) => {
    log(`skills: update check asked by ${peer}`);
    return { ok: true, findings: await checkAll() };
  }));
  route("/api/skills/auto-check", {}, async ({ req, smallJson, peer }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    if (!isJsonObject(body) || typeof body.on !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_skill_request", "on is true or false", { status: 400 }), "none"));
    gs.lock.change((l) => { if (body.on) l.autoCheck = true; else delete l.autoCheck; });
    log(`skills: the automatic update check turned ${body.on ? "on" : "off"} by ${peer ?? "?"}`);
    changed();
    return json(200, { ok: true, check: checkState() });
  });
  // /api/skills/managed (GET: every managed skill), /api/skills/managed/<kind>:<name> (DELETE), .../update, .../rollback
  route("/api/skills/managed", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const rest = url.pathname.slice("/api/skills/managed".length);
    if (rest === "" || rest === "/") {
      if (req.method !== "GET") return json(405, { error: "method not allowed" });
      return json(200, maskDeep({ install: { on: on() }, check: checkState(), managed: managedSkills() }));
    }
    const m = /^\/([^/]+)(?:\/(update|rollback))?$/.exec(rest);
    if (!m) return json(...refusalReply(refuse(Refusal, "not_found", "not found", { status: 404 }), "none"));
    let id: string;
    try { id = decodeURIComponent(m[1]!); } catch { return json(...refusalReply(refuse(Refusal, "no_such_skill", "no such managed skill", { status: 404 }), "none")); }
    const verb = m[2];
    if (!verb) {
      if (req.method !== "DELETE") return json(405, { error: "method not allowed" });
      // (allowed with the switch off: removing fetches nothing)
      return answer(async () => skillJob("remove", async () => {
        const { name, m: mgr } = managerFor(id);
        await mgr.remove(name);
        log(`skills: ${id} removed by ${peer ?? "?"}`);
        changed();
        return { ok: true, id };
      }));
    }
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    if (!on()) return off();
    const { body, error } = await smallJson(1024);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_skill_request", "a JSON object is required", { status: 400 }), "none"));
    return answer(async () => skillJob(verb, async () => {
      const { kind, name, m: mgr } = managerFor(id);
      log(`skills: ${verb} of ${id} asked by ${peer ?? "?"}`);
      let r: UpdateDone;
      if (verb === "update") r = await mgr.update(name, { force: body.force === true });
      else {
        if (!mgr.rollback) throw refuse(SkillError, "skill_no_rollback", `a ${kind} skill cannot go back to an earlier version`, { status: 409 });
        r = await mgr.rollback(name, body.commit, { force: body.force === true });
      }
      changed();
      return { ok: true, ...r };
    }));
  });

  // The automatic check (design §6; off by default, the owner's decision): at most once a day while it and the switch are
  // on; notifies only (nothing is updated by itself). PIAYN_SKILLS_CHECK=off (every test server) leaves the timer out.
  if (d.env.PIAYN_SKILLS_CHECK !== "off") {
    const tick = setInterval(() => {
      const l = gs.lock.read();
      if (!l.autoCheck || !on() || Date.now() - (l.lastCheck ?? 0) < AUTO_CHECK_MS || skillJobRunning()) return;
      checkAll().then((f) => log(`skills: automatic update check: ${f.filter((x) => x.update).length} update(s)`), () => {});
    }, AUTO_TICK_MS);
    (tick as any).unref?.();
  }
  return gs;
}
