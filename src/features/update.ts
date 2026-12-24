/**
 * Update check and apply (Stage 10.9o, D548, D549; src/update.ts, src/update-apply.ts): Settings > General > About's
 * update block. Registered by registerUpdateRoutes with src/server.ts route (global route table), behind the Host,
 * peer, Origin, 415 and auth checks.
 *   GET  /api/update        the status (src/shared/update.ts UpdateStatus); while a newer release is out, `apply`: whether
 *                           [Update] can move this checkout or why not (no network, at most every 10 s); (Stage 13.2f)
 *                           `unfinished`: the last [Update] failed and could not put the version or packages before back,
 *                           or the server died in the middle of it (in the two POSTs' status too)
 *   POST /api/update        {auto: boolean} -> {ok, status}: the daily check's switch, kept in data/update.json; another
 *                           body: 400 update_bad_body
 *   POST /api/update/check  -> {ok, status}; 409 update_off (this server checks nothing: PIAYN_UPDATE_SOURCE) or
 *                           update_busy (an update runs), 429 update_too_soon (a check less than a minute ago) /
 *                           update_rate_limited {resetAt}, 502 the fetch's code (the last good list stays)
 *   POST /api/update/apply  {tag} (the newest release the page showed) -> {ok, from, to, installed, restart: "auto" |
 *                           "manual", supervisorChanged?}; held open while it runs (its step in the status and the SSE
 *                           event). 409 update_off (no source, or a stub server without PIAYN_UPDATE_ROOT), update_none,
 *                           update_stale (another release is newest now), update_busy / restart_busy, a refusal of the
 *                           checkout (update_not_git, update_branch, update_dirty, ... with params.commands),
 *                           update_check_failed {stage, detail, rolledBack, depsRestored?: false}; 502 update_fetch, update_tag_mismatch,
 *                           GitHub's codes; 500 update_move {line, detail, rolledBack?, depsRestored?}. Under a supervisor the server restarts after the answer
 *                           (exit 75), else the page says to restart by hand.
 *                           (D551) A bun global package install (src/update-package.ts): `bun add -g` of the release —
 *                           from {version, spec}, to {tag, spec}; 409 update_unmanaged, update_local_install,
 *                           update_legacy_name (Stage 11.0a, D554: installed as `piayn`, the package's old name),
 *                           update_fork_install {repo}, update_not_writable (params.commands), update_not_published,
 *                           update_no_provenance, update_wrong_repository {repo}; 502 update_registry {reason},
 *                           update_install_version {have, want}, update_install_integrity {registry}, (GitHub)
 *                           update_tag_mismatch {fetched, listed} and GitHub's codes; 500 update_install {line, detail};
 *                           update_off also for a stub server without PIAYN_UPDATE_BUN / PIAYN_UPDATE_NPM.
 * /api/me's `update` (src/features/about.ts) and the SSE `update` event (src/server.ts) come from the same book.
 */
import { join } from "node:path";
import { type Drain, drainTotal } from "../drain.ts";
import { acquireLock, LockHeld } from "../lock.ts";
import { maskDeep } from "../mask.ts";
import { isJsonObject, refuse, refusalReply } from "../refusal.ts";
import { createUpdateBook, UpdateError, updateRoot, type UpdateBook } from "../update.ts";
import { ApplyError, createUpdater, type Updater } from "../update-apply.ts";
import { packageInstaller } from "../update-package.ts";
import type { UpdateApply, UpdateStatus } from "../shared/update.ts";
import type { RestartGate } from "./about.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export { createUpdateBook, createUpdater, packageInstaller, updateRoot };

export type UpdateRouteDeps = {
  route: RouteFn; json: Json; log: Log; update: UpdateBook;
  /** (D549) The checkout's updater (undefined: this server moves no checkout — no source, or a stub without PIAYN_UPDATE_ROOT). */
  updater?: Updater;
  /** Shared with POST /api/restart (src/features/about.ts). */
  gate: RestartGate;
  /** $PIAYN_HOME/data: data/update.lock (another server of this home). */
  dataDir: string;
  supervised: boolean; service: boolean;
  /** Shuts the server down with exit 75 (as POST /api/restart). */
  restart: () => void;
  now?: () => number;
  /** (Stage 11.2a, D565) "when idle" (src/drain.ts; its gate is `gate`). */
  drain?: Drain;
};

export function registerUpdateRoutes({ route, json, log, update, updater, gate, dataDir, supervised, service, restart, now = Date.now, drain }: UpdateRouteDeps): void {
  const failed = (e: unknown) => {
    if (e instanceof ApplyError) return json(...refusalReply(e));
    if (e instanceof UpdateError) return json(...refusalReply(e));
    throw e;
  };
  // GET's `apply`: the checks before a fetch, kept 10 s (each is a few local gits)
  let cached: { tag: string; at: number; v: UpdateApply } | undefined;
  const applyOf = async (tag: string): Promise<UpdateApply> => {
    if (!updater) return { ok: false, code: "update_off", params: {} };
    if (cached && cached.tag === tag && now() - cached.at < 10_000 && now() >= cached.at) return cached.v;
    const v = await updater.check(tag);
    cached = { tag, at: now(), v };
    return v;
  };
  const withUnfinished = async (s: UpdateStatus): Promise<UpdateStatus> => {
    const unfinished = await updater?.unfinished(s, (last) => {
      // (never over the record of an [Update] that began meanwhile)
      const is = update.status();
      if (!is.applying && is.last?.at === last.at) update.setLast(last);
    });
    return unfinished ? { ...s, unfinished } : s;
  };
  // (Stage 13.3e) one that left nothing is settled at the start, before a person changes the checkout's files
  void withUnfinished(update.status()).catch(() => {});
  route("/api/update", {}, async ({ req, smallJson, peer }) => {
    if (req.method === "POST") {
      const { body, error } = await smallJson(256);
      if (error) return error;
      if (!isJsonObject(body) || typeof body.auto !== "boolean") return json(...refusalReply(refuse(UpdateError, "update_bad_body", "send {auto: true | false}", { status: 400 })));
      if (body.auto !== update.status().auto) log(`update: the daily check switched ${body.auto ? "on" : "off"} from the web UI${peer ? ` (peer ${peer})` : ""}`);
      return json(200, maskDeep({ ok: true, status: await withUnfinished(update.setAuto(body.auto)) }));
    }
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    const s = await withUnfinished(update.status());
    if (s.available && s.latest && !s.applying) s.apply = await applyOf(s.latest.tag);
    return json(200, maskDeep(s));
  });
  route("/api/update/check", {}, async ({ req }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    try { return json(200, maskDeep({ ok: true, status: await withUnfinished(await update.check()) })); } catch (e) { return failed(e); }
  });
  // (Stage 11.2a, D565) {tag, when: "idle"} under a supervisor: while work a restart would cut off goes on (src/drain.ts),
  // 202 {ok, waiting: true, drain}; the update is made once it ended — the checks below again, then as at once (an answer
  // nobody waits for: its failure is the drain's `last`). Nothing at work, not supervised, or no drain: as without it.
  const refusal = async (tag: string): Promise<Response | undefined> => {
    await update.idle(); // a check under way: judged by its result
    const s = update.status();
    if (!s.available || !s.latest) return json(...refusalReply(refuse(UpdateError, "update_none", "no newer release to update to", { status: 409 })));
    if (tag !== s.latest.tag) return json(...refusalReply(refuse(UpdateError, "update_stale", "another release is the newest now; look again", { status: 409, params: { latest: s.latest.tag } }), "all"));
    return undefined;
  };
  /** The update itself, the gate held by the caller: its answer, and whether the process restarts (the gate stays). */
  const applyNow = async (tag: string, peer: string | undefined, how: string, srv?: any, req?: Request): Promise<{ res: Response; restarting: boolean }> => {
    let lock: { release: () => void } | undefined;
    try { lock = acquireLock(join(dataDir, "update.lock")); } catch (e: any) {
      if (e instanceof LockHeld) return { res: json(...refusalReply(refuse(UpdateError, "update_busy", "another piayn process of this home is updating", { status: 409 }))), restarting: false };
      throw e;
    }
    let restarting = false;
    try {
      if (req) srv?.timeout(req, 0); // a fetch and an install can take minutes
      cached = undefined;
      log(`update: ${tag} requested from the web UI${how}${peer ? ` (peer ${peer})` : ""}`);
      const before = update.status().last;
      const done = await updater!.apply(tag, {
        step: (st) => update.setApplying(st),
        record: (r) => update.setLast(r ? { at: now(), ...r, restart: supervised ? "auto" : "manual" } : before),
      });
      const restartHow = supervised ? "auto" : "manual";
      log(`update: ${tag} applied${done.installed ? " (dependencies installed)" : ""}; ${supervised ? `restarting${service ? " (the whole service)" : ""}` : "restart the server by hand to run it"}`);
      if (supervised) { restarting = true; setTimeout(() => restart(), 100); } // after the answer has gone out
      return { restarting, res: json(200, maskDeep({ ok: true, from: done.from, to: done.to, installed: done.installed, restart: restartHow, ...(supervised && !service && done.supervisorChanged ? { supervisorChanged: true } : {}) })) };
    } catch (e) {
      return { res: failed(e), restarting: false };
    } finally {
      cached = undefined;
      update.setApplying(undefined);
      update.refreshDisk();
      lock.release();
    }
  };
  route("/api/update/apply", {}, async ({ req, srv, smallJson, peer }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    if (!isJsonObject(body) || typeof body.tag !== "string" || body.tag.length > 40 || (body.when !== undefined && body.when !== "idle" && body.when !== "now")) return json(...refusalReply(refuse(UpdateError, "update_bad_body", "send {tag: \"v<version>\", when?: \"idle\" | \"now\"}", { status: 400 })));
    if (!updater) return json(...refusalReply(refuse(UpdateError, "update_off", "this server does not update its checkout (PIAYN_UPDATE_SOURCE, PIAYN_UPDATE_ROOT)", { status: 409 })));
    const busy = gate.busy();
    if (busy) return json(...refusalReply(busy === "update" ? refuse(UpdateError, "update_busy", "an update is under way", { status: 409 }) : refuse(UpdateError, "restart_busy", "a restart is being prepared", { status: 409 })));
    const tag = body.tag;
    const no = await refusal(tag);
    if (no) return no;
    if (body.when === "idle" && drain && supervised && drainTotal(drain.view().counts) > 0) {
      const v = drain.begin("update", async () => {
        const again = await refusal(tag);
        const r = again ? { res: again, restarting: false } : await applyNow(tag, peer, " (it waited for the work to end)");
        if (r.restarting) return { ok: true };
        const j: any = await r.res.clone().json().catch(() => ({}));
        return { ok: false, code: String(j?.code ?? "update_failed"), error: String(j?.error ?? "") };
      }, tag);
      if (!v) return json(...refusalReply(refuse(UpdateError, "update_busy", "an update is under way", { status: 409 })));
      return json(202, { ok: true, waiting: true, drain: v });
    }
    if (!gate.take("update")) return json(...refusalReply(refuse(UpdateError, "update_busy", "an update is under way", { status: 409 })));
    const r = await applyNow(tag, peer, "", srv, req);
    if (!r.restarting) gate.release();
    return r.res;
  });
}
