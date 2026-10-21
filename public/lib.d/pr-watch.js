"use strict";
// PR watch (Stage 3.3j, Enterprise hosts 3.4j; adapted from pi-pocket (MIT) web/ WatchBar and /watch): the session state's watch read safely,
// how its status and checks read, and what /watch's argument asks for. The chip, the dialog, the card and the command:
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
  /**
   * The open session's watch from its state (`prWatch`): {number, repo, url, title, branch, status, by, checks, sent,
   * max, note, unchecked, ignored, host} (host: an Enterprise host, "" on github.com); null when it has none.
   */
  function prWatchView(state) {
    const w = state && state.prWatch;
    if (!w || typeof w !== "object" || !Number.isSafeInteger(w.number) || w.number < 1) return null;
    return {
      number: w.number, repo: s0(w.repo, 201), url: prWatchUrl(w.url), title: s0(w.title, 300), branch: s0(w.branch, 300),
      status: STATUSES.includes(w.status) ? w.status : "watching", by: w.by === "agent" ? "agent" : "user",
      checks: CHECKS.includes(w.checks) ? w.checks : "", sent: n0(w.sent), max: n0(w.max) || 10, note: s0(w.note, 300),
      unchecked: w.unchecked === true, ignored: n0(w.ignored), host: isPrHost(w.host) ? w.host : "",
    };
  }
  /** The i18n key of a watch's status (an unknown one reads as watching). */
  function prWatchStatusKey(status) { return `prw.status.${STATUSES.includes(status) ? status : "watching"}`; }
  /** The i18n key of its checks ("" or unknown: not looked at yet). */
  function prWatchChecksKey(checks) { return `prw.checks.${CHECKS.includes(checks) ? checks : "unknown"}`; }
  /**
   * What `/watch <arg>` asks for: {start: ""} (the branch's PR), {start: "<pr>"} (a number, o/n#12, an address),
   * {stop: true} ("stop"), or {usage: true} (more than one word, or too long).
   */
  function prWatchArg(arg) {
    const a = String(arg == null ? "" : arg).trim();
    if (!a) return { start: "" };
    if (/^stop$/i.test(a)) return { stop: true };
    if (a.length > 300 || /\s/.test(a)) return { usage: true };
    return { start: a };
  }
  api.registerCommand({ name: "watch", args: true, session: true }); // its runner: App.command("watch", …) in app.d/pr-watch.js
  api.registerErrors({
    prw_off: "err.prw_off", prw_subagent: "err.prw_subagent", prw_bad_pr: "err.prw_bad_pr", prw_not_session_repo: "err.prw_not_session_repo",
    prw_no_remote: "err.prw_no_remote", prw_no_pr: "err.prw_no_pr", prw_ambiguous: "err.prw_ambiguous", prw_not_open: "err.prw_not_open",
    prw_already: "err.prw_already", prw_no_access: "err.prw_no_access", prw_too_many: "err.prw_too_many", prw_gh_missing: "err.prw_gh_missing",
    prw_gh_signed_out: "err.prw_gh_signed_out", prw_gh_busy: "err.prw_gh_busy", prw_gh_failed: "err.prw_gh_failed", prw_unavailable: "err.prw_unavailable",
    // (Stage 3.4z: no gh while a registered project holds what gh depends on; params.project = its name)
    gh_unsafe_project: "err.gh_unsafe_project",
    // (the review of 3.4z: gh's config sets http_unix_socket; gh's binary changed since the server started)
    gh_unsafe_config: "err.gh_unsafe_config", gh_changed: "err.gh_changed",
    // (Stage 3.4j: gh has no stored login for the Enterprise host; params.host = that host)
    prw_host_signed_out: "err.prw_host_signed_out",
  });
  Object.assign(api, { prWatchView, prWatchStatusKey, prWatchChecksKey, prWatchArg, prWatchUrl });
})(typeof window !== "undefined" ? window : globalThis);
