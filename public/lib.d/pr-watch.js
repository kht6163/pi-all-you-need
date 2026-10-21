"use strict";
// PR watch (Stage 3.3j, Enterprise hosts 3.4j, several PRs 3.4k; adapted from pi-pocket (MIT) web/ WatchBar and /watch): the
// session state's watches read safely, what the header pill says of them, how a status and checks read, and what /watch's
// argument asks for. The chip, the dialog, the card and the command:
// public/app.d/pr-watch.js.
(function (root) {
  const api = root.PiaynLib;
  const STATUSES = ["watching", "merged", "closed", "gave-up", "expired", "failed"];
  const CHECKS = ["pending", "passed", "failed", "none"];
  /**
   * A GitHub Enterprise host as the server names one (Stage 3.4j; src/github.ts isHost): a lowercase DNS name with a
   * letters-only last label, no port, never github.com itself or a *.github.com / *.githubusercontent.com name.
   */
  const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  function isPrHost(h) { return typeof h === "string" && h.length >= 4 && h.length <= 253 && HOST.test(h) && h !== "github.com" && !/\.(?:github|githubusercontent)\.com$/.test(h); }
  /** Only a PR's own address on github.com or an Enterprise host becomes a link (anything else shows as text, or not at all). */
  const PR_URL = /^https:\/\/([a-z0-9.-]{1,253})\/[^/\s?#]+\/[^/\s?#]+\/pull\/\d{1,9}$/;
  function prWatchUrl(u) {
    if (typeof u !== "string" || u.length > 600) return "";
    const m = PR_URL.exec(u);
    return m && (m[1] === "github.com" || isPrHost(m[1])) ? u : "";
  }
  const n0 = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
  const s0 = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  /** The most a page shows (the server keeps 5 running + 5 ended per session). */
  const MAX_VIEWS = 10;
  /**
   * One watch of the state, read safely: {id, number, repo, url, title, branch, status, by, checks, sent, max, note,
   * unchecked, ignored, host, createdAt} (id: the server's watch id, a positive integer; host: an Enterprise host, "" on
   * github.com); null when it is not one.
   */
  function viewOf(w) {
    if (!w || typeof w !== "object" || !Number.isSafeInteger(w.number) || w.number < 1 || !Number.isSafeInteger(w.id) || w.id < 1) return null;
    return {
      id: w.id, number: w.number, repo: s0(w.repo, 201), url: prWatchUrl(w.url), title: s0(w.title, 300), branch: s0(w.branch, 300),
      status: STATUSES.includes(w.status) ? w.status : "watching", by: w.by === "agent" ? "agent" : "user",
      checks: CHECKS.includes(w.checks) ? w.checks : "", sent: n0(w.sent), max: n0(w.max) || 10, note: s0(w.note, 300),
      unchecked: w.unchecked === true, ignored: n0(w.ignored), host: isPrHost(w.host) ? w.host : "", createdAt: n0(w.createdAt),
    };
  }
  /**
   * The open session's watches from its state (`prWatches`, Stage 3.4k): views as viewOf, in the server's order (oldest
   * first), malformed ones and repeated ids left out, at most MAX_VIEWS; [] when it has none.
   */
  function prWatchViews(state) {
    const list = state && Array.isArray(state.prWatches) ? state.prWatches : [];
    const out = [], ids = new Set();
    for (const w of list.slice(0, 50)) {
      const v = viewOf(w);
      if (!v || ids.has(v.id)) continue;
      ids.add(v.id);
      out.push(v);
      if (out.length >= MAX_VIEWS) break;
    }
    return out;
  }
  /** Its first watch (prWatchViews), or null. */
  function prWatchView(state) { return prWatchViews(state)[0] || null; }
  const WORST = ["failed", "pending", "passed", "none"];
  /**
   * What the header pill says of several watches (Stage 3.4k): {number, more, status, checks} — the first watching one
   * by age (else the newest ended), how many more there are, and the worst checks among the watching ones (failed >
   * pending > passed > none; "" when none has been looked at); null without any.
   */
  function prWatchSummary(views) {
    const vs = Array.isArray(views) ? views.filter((v) => v && Number.isSafeInteger(v.number)) : [];
    if (!vs.length) return null;
    const age = (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id - b.id;
    const watching = vs.filter((v) => v.status === "watching").sort(age);
    const lead = watching[0] || vs.slice().sort(age)[vs.length - 1];
    const checks = WORST.find((c) => watching.some((v) => v.checks === c)) || "";
    return { number: lead.number, more: vs.length - 1, status: lead.status, checks };
  }
  /** The i18n key of a watch's status (an unknown one reads as watching). */
  function prWatchStatusKey(status) { return `prw.status.${STATUSES.includes(status) ? status : "watching"}`; }
  /** The i18n key of its checks ("" or unknown: not looked at yet). */
  function prWatchChecksKey(checks) { return `prw.checks.${CHECKS.includes(checks) ? checks : "unknown"}`; }
  /** A watched PR as `/watch stop <pr>` names it (Stage 3.4k): {number, repo?, host?}; null when it is not one. */
  function prTarget(x) {
    let m = /^#?(\d{1,9})$/.exec(x);
    if (m) return { number: Number(m[1]) };
    m = /^https:\/\/([a-z0-9.-]{1,253})\/([\w.-]{1,100}\/[\w.-]{1,100})\/pull\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(x);
    if (m) return { host: m[1].toLowerCase(), repo: m[2], number: Number(m[3]) };
    m = /^(?:([a-z0-9.-]{1,253})\/)?([\w.-]{1,100}\/[\w.-]{1,100})#(\d{1,9})$/i.exec(x);
    if (m) return { ...(m[1] ? { host: m[1].toLowerCase() } : {}), repo: m[2], number: Number(m[3]) };
    return null;
  }
  /**
   * What `/watch <arg>` asks for: {start: ""} (the branch's PR), {start: "<pr>"} (a number, o/n#12, an address),
   * {stop: ""} ("stop": the only watch), {stop: "<pr>", number, repo?, host?} ("stop 12", "stop #12", "stop o/n#12",
   * "stop host/o/n#12", "stop <address>": that one; Stage 3.4k),
   * {list: true} ("list": the dialog), or {usage: true} (anything else, or too long).
   */
  function prWatchArg(arg) {
    const a = String(arg == null ? "" : arg).trim();
    if (!a) return { start: "" };
    if (a.length > 300) return { usage: true };
    if (/^list$/i.test(a)) return { list: true };
    const stop = /^stop(?:\s+(\S+))?$/i.exec(a);
    if (stop) {
      if (!stop[1]) return { stop: "" };
      const target = prTarget(stop[1]);
      return target ? { stop: stop[1], ...target } : { usage: true };
    }
    if (/\s/.test(a)) return { usage: true };
    return { start: a };
  }
  api.registerCommand({ name: "watch", args: true, session: true }); // its runner: App.command("watch", …) in app.d/pr-watch.js
  api.registerErrors({
    prw_off: "err.prw_off", prw_subagent: "err.prw_subagent", prw_bad_pr: "err.prw_bad_pr", prw_not_session_repo: "err.prw_not_session_repo",
    prw_no_remote: "err.prw_no_remote", prw_no_pr: "err.prw_no_pr", prw_ambiguous: "err.prw_ambiguous", prw_not_open: "err.prw_not_open",
    prw_no_access: "err.prw_no_access", prw_too_many: "err.prw_too_many", prw_gh_missing: "err.prw_gh_missing",
    prw_gh_signed_out: "err.prw_gh_signed_out", prw_gh_busy: "err.prw_gh_busy", prw_gh_failed: "err.prw_gh_failed", prw_unavailable: "err.prw_unavailable",
    // (Stage 3.4z: no gh while a registered project holds what gh depends on; params.project = its name)
    gh_unsafe_project: "err.gh_unsafe_project",
    // (the review of 3.4z: gh's config sets http_unix_socket; gh's binary changed since the server started)
    gh_unsafe_config: "err.gh_unsafe_config", gh_changed: "err.gh_changed",
    // (Stage 3.4j: gh has no stored login for the Enterprise host; params.host = that host)
    prw_host_signed_out: "err.prw_host_signed_out",
    // (Stage 3.4k: a session's own cap, params.max; several watched and none named, params.numbers "#7, #8")
    prw_session_full: "err.prw_session_full", prw_which: "err.prw_which",
  });
  Object.assign(api, { prWatchView, prWatchViews, prWatchSummary, prWatchStatusKey, prWatchChecksKey, prWatchArg, prWatchUrl });
})(typeof window !== "undefined" ? window : globalThis);
