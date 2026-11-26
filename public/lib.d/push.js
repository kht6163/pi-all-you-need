"use strict";
// Push (Stage 3.5e, D116; src/push.ts, src/features/push.ts): what POST /api/sessions/<id>/push answers, read safely
// (a preview at its target check or ready, a push's result); the warnings grouped by kind (one acknowledgement each);
// the compare page's address only on github.com; "/push"'s argument; a refusal's params made flat for its text (paths,
// places, kinds); the request error codes (push_*, bad_push; gh_* are PR watch's, lib.d/pr-watch.js;
// project_unavailable is lib.js'). The dialog: public/app.d/push.js.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  const REPO = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
  const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
  const HEX40 = /^[0-9a-f]{40}$/;
  const SHA7 = /^[0-9a-f]{7}$/;
  const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
  /** The kinds of warning the owner acknowledges, one check each (in this order). */
  const ACK_KINDS = ["secret_like", "ci_config", "large_change"];
  /** The compare page the server builds: https://github.com/<o>/<n>/compare/<base>...<branch> (each part URI-encoded). */
  const COMPARE_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/compare\/[A-Za-z0-9._~%/-]{1,400}\.\.\.[A-Za-z0-9._~%/-]{1,400}$/;
  const s0 = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  const n0 = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
  const repo0 = (x) => (typeof x === "string" && REPO.test(x) && !x.split("/").some((p) => p === "." || p === "..") ? x : "");
  /** A compare page's address as a link may take it ("" for anything else). */
  function pushCompareUrl(u) { return typeof u === "string" && COMPARE_URL.test(u) ? u : ""; }
  /**
   * A preview of the answer ({preview}), read safely: {stage: "target" | "ready", token, repo, private, target, previousRepo,
   * needs {retype: "repo" | "branch" | "", acks}, expiresAt} and, when ready, {remote, remotes, defaultBranch, branch, sha,
   * newBranch, ahead, commits [{sha7, subject, author, authorEmail, committer, committerEmail}], more, diffstat {files,
   * added, removed}, warnings [{kind, sha7, path}]}; null when it is not one.
   */
  function pushPreview(r) {
    const p = r && typeof r === "object" ? r.preview : null;
    if (!p || typeof p !== "object" || (p.stage !== "target" && p.stage !== "ready") || typeof p.token !== "string" || !TOKEN.test(p.token)) return null;
    const repo = repo0(p.repo);
    if (!repo) return null;
    const n = p.needs && typeof p.needs === "object" ? p.needs : {};
    const out = {
      stage: p.stage, token: p.token, repo, private: p.private === true, target: ["same", "first", "changed"].includes(p.target) ? p.target : "first",
      previousRepo: repo0(p.previousRepo),
      needs: { retype: n.retype === "repo" || n.retype === "branch" ? n.retype : "", acks: Array.isArray(n.acks) ? ACK_KINDS.filter((k) => n.acks.includes(k)) : [] },
      expiresAt: Number.isFinite(p.expiresAt) ? p.expiresAt : 0,
    };
    if (p.stage === "target") return out;
    if (typeof p.branch !== "string" || !BRANCH.test(p.branch) || typeof p.sha !== "string" || !HEX40.test(p.sha) || !Number.isSafeInteger(p.ahead) || p.ahead < 1) return null;
    const commits = (Array.isArray(p.commits) ? p.commits : []).filter((c) => c && typeof c === "object" && typeof c.sha7 === "string" && SHA7.test(c.sha7)).slice(0, 20)
      .map((c) => ({ sha7: c.sha7, subject: s0(c.subject, 200), author: s0(c.author, 80), authorEmail: s0(c.authorEmail, 80), committer: s0(c.committer, 80), committerEmail: s0(c.committerEmail, 80) }));
    const ds = p.diffstat && typeof p.diffstat === "object" ? p.diffstat : {};
    const warnings = (Array.isArray(p.warnings) ? p.warnings : []).filter((w) => w && ACK_KINDS.includes(w.kind)).slice(0, 50)
      .map((w) => ({ kind: w.kind, sha7: typeof w.sha7 === "string" && SHA7.test(w.sha7) ? w.sha7 : "", path: s0(w.path, 300) }));
    const remotes = Array.isArray(p.remotes) ? ["origin", "upstream"].filter((x) => p.remotes.includes(x)) : [];
    return Object.assign(out, {
      remote: p.remote === "upstream" ? "upstream" : "origin", remotes, defaultBranch: typeof p.defaultBranch === "string" && BRANCH.test(p.defaultBranch) ? p.defaultBranch : "",
      branch: p.branch, sha: p.sha, newBranch: p.newBranch === true, ahead: p.ahead, commits, more: n0(p.more),
      diffstat: { files: n0(ds.files), added: n0(ds.added), removed: n0(ds.removed) }, warnings,
    });
  }
  /** A push's result ({ok, pushed}), read safely: {repo, branch, sha, sha7, newBranch, compareUrl}; null when it is not one. */
  function pushResult(r) {
    const p = r && typeof r === "object" && r.ok === true ? r.pushed : null;
    if (!p || typeof p !== "object" || !repo0(p.repo) || typeof p.branch !== "string" || !BRANCH.test(p.branch) || typeof p.sha !== "string" || !HEX40.test(p.sha)) return null;
    return { repo: p.repo, branch: p.branch, sha: p.sha, sha7: p.sha.slice(0, 7), newBranch: p.newBranch === true, compareUrl: pushCompareUrl(p.compareUrl) };
  }
  /**
   * The preview's warnings by kind, in ACK_KINDS' order: [{kind, places: ["a1b2c3d src/x.ts", …], more}] — one
   * acknowledgement each (review B7: one check never covers every warning). At most 10 places a kind.
   */
  function pushWarningGroups(p) {
    const out = [];
    const ws = p && Array.isArray(p.warnings) ? p.warnings : [];
    for (const kind of ACK_KINDS) {
      const mine = ws.filter((w) => w.kind === kind);
      if (!mine.length && !(p && p.needs && p.needs.acks.includes(kind))) continue;
      const places = mine.map((w) => [w.sha7, w.path].filter(Boolean).join(" ")).filter(Boolean);
      out.push({ kind, places: places.slice(0, 10), more: Math.max(0, places.length - 10) });
    }
    return out;
  }
  /** Whether the typed text confirms: the repository (any case), or the branch (exactly). */
  function pushRetypeOk(p, typed) {
    const v = typeof typed === "string" ? typed.trim() : "";
    if (!p || !v) return false;
    return p.stage === "target" ? v.toLowerCase() === p.repo.toLowerCase() : v === p.branch;
  }
  /** "/push" (nothing: the folder's origin, else upstream), "/push origin", "/push upstream": {remote?} or {usage: true}. */
  function pushArg(arg) {
    const a = String(arg ?? "").trim().toLowerCase();
    if (!a) return {};
    if (a === "origin" || a === "upstream") return { remote: a };
    return { usage: true };
  }
  /** A refusal's text: its params made flat first (paths, places and kinds are lists; push_rejected's reason a word). */
  function pushErrorText(code, message, params) {
    const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
    const flat = {};
    for (const [k, v] of Object.entries(p)) if (/^[a-z][A-Za-z0-9]{0,19}$/.test(k) && (typeof v === "string" || Number.isSafeInteger(v)) && k !== "reason") flat[k] = typeof v === "string" ? v.slice(0, 300) : v;
    if (code === "push_ci_files") flat.paths = (Array.isArray(p.paths) ? p.paths : []).filter((x) => typeof x === "string").slice(0, 10).map((x) => x.slice(0, 300)).join(", ");
    if (code === "push_secret" || code === "push_lfs") flat.places = (Array.isArray(p.where) ? p.where : []).filter((w) => w && typeof w.sha7 === "string" && SHA7.test(w.sha7)).slice(0, 10).map((w) => [w.sha7, s0(w.path, 300)].filter(Boolean).join(" ")).join(", ");
    if (code === "push_ack") flat.kinds = (Array.isArray(p.acks) ? p.acks : []).filter((k) => ACK_KINDS.includes(k)).map((k) => t(`push.warn.${k}`)).join(", ");
    if (code === "push_rejected") flat.why = t(`push.rejected.${["non-fast-forward", "stale", "protected"].includes(p.reason) ? p.reason : "other"}`);
    if (code === "project_unavailable" && typeof p.reason === "string") flat.reason = p.reason;
    if (code === "push_lfs" && flat.places) return t("err.push_lfsAt", flat); // (where the LFS pointer is; GitHub's own refusal names none)
    if (code === "push_ci_files" && p.stale === 1) return t("err.push_ci_stale", flat); // (Stage 3.7x: the branch predates the default branch's workflows, the commits do not change them)
    return api.requestErrorText(code, message, flat);
  }
  api.registerCommand({ name: "push", args: "[origin|upstream]", session: true });
  api.registerErrors({
    bad_push: "err.bad_push", push_off: "err.push_off", push_subagent: "err.push_subagent", push_busy: "err.push_busy", push_running: "err.push_running",
    push_detached: "err.push_detached", push_branch_name: "err.push_branch_name", push_no_remote: "err.push_no_remote", push_host_unsupported: "err.push_host_unsupported",
    push_moved: "err.push_moved", push_no_access: "err.push_no_access", push_archived: "err.push_archived", push_too_large: "err.push_too_large",
    push_default_branch: "err.push_default_branch", push_branch_exists: "err.push_branch_exists", push_empty_remote: "err.push_empty_remote",
    push_up_to_date: "err.push_up_to_date", push_behind: "err.push_behind", push_no_commits: "err.push_no_commits", push_not_ff: "err.push_not_ff",
    push_unrelated: "err.push_unrelated", push_ci_files: "err.push_ci_files", push_secret: "err.push_secret", push_lfs: "err.push_lfs",
    push_unscannable: "err.push_unscannable", push_bad_objects: "err.push_bad_objects", push_retype: "err.push_retype", push_ack: "err.push_ack",
    push_no_preview: "err.push_no_preview", push_expired: "err.push_expired", push_changed: "err.push_changed", push_remote_changed: "err.push_remote_changed",
    push_rejected: "err.push_rejected", push_gh_busy: "err.push_gh_busy", push_gh_missing: "err.push_gh_missing", push_gh_signed_out: "err.push_gh_signed_out",
    push_git_missing: "err.push_git_missing", push_git_changed: "err.push_git_changed", push_failed: "err.push_failed",
  });
  api.registerExtensionGroup("github", "push"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
  Object.assign(api, { pushPreview, pushResult, pushWarningGroups, pushRetypeOk, pushArg, pushErrorText, pushCompareUrl });
})(typeof window !== "undefined" ? window : globalThis);
