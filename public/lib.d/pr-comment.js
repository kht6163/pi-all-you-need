"use strict";
// PR comment (Stage 3.5b, D115; src/pr-comment.ts, src/features/pr-comment.ts): the proposals GET /api/sessions/<id>/
// pr-comment answers, read safely; the one a pr_comment call's card shows (its id AND its nonce: a fork or a resend
// shows calls of proposals that are not this session's); what the card warns about; the confirm dialog's rows; the
// request error codes (prc_*; gh_unsafe_project / gh_unsafe_config / gh_changed are PR watch's, lib.d/pr-watch.js).
// The card: public/app.d/pr-comment.js.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  const STATUSES = ["pending", "posting", "posted", "rejected", "failed", "unknown"];
  const AUTO = ["webhook", "pr-watch", "schedule", "team", "subagent", "pip", "background"];
  const CODE = /^[a-z][a-z_]{1,40}$/;
  const REPO = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/;
  /** Only a PR's own address on github.com, and a comment's on it, become links. */
  const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,9}$/;
  const COMMENT_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,9}#issuecomment-\d{1,20}$/;
  const s0 = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  const n0 = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);
  /** A refusal's params as the server kept them (gh_unsafe_project's project): plain names and short values only. */
  const params0 = (o) => (o && typeof o === "object" && !Array.isArray(o)
    ? Object.fromEntries(Object.entries(o).filter(([k, v]) => /^[a-z][A-Za-z]{0,19}$/.test(k) && (typeof v === "string" || Number.isSafeInteger(v))).slice(0, 4).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 80) : v]))
    : {});
  const strings = (a, max) => (Array.isArray(a) ? a.filter((x) => typeof x === "string").slice(0, 10).map((x) => x.slice(0, max)) : []);
  /** A comment's lines (a final line end starts none) and characters (code points), as the server counts them. */
  function prCommentStats(body) {
    const b = typeof body === "string" ? body : "";
    return { lines: b ? (b.endsWith("\n") ? b.slice(0, -1) : b).split("\n").length : 0, chars: [...b].length };
  }
  /**
   * One proposal of the answer, read safely: {id, nonce, repo, private, number, url, title, body, hash, links, mentions,
   * nLinks, nMentions, auto, status, error, errorParams, commentUrl, masked, firstRepo, lines, chars}; null when it is not one.
   */
  function prCommentState(p) {
    if (!p || typeof p !== "object" || !Number.isSafeInteger(p.id) || p.id < 1 || typeof p.nonce !== "string" || !/^[0-9a-f]{12}$/.test(p.nonce)) return null;
    if (!Number.isSafeInteger(p.number) || p.number < 1 || typeof p.repo !== "string" || !REPO.test(p.repo) || p.repo.split("/").some((x) => x === "." || x === "..") || typeof p.body !== "string") return null;
    const body = p.body.slice(0, 20000);
    const w = p.warnings && typeof p.warnings === "object" ? p.warnings : {}, c = p.counts && typeof p.counts === "object" ? p.counts : {};
    const links = strings(w.links, 200), mentions = strings(w.mentions, 200);
    return {
      id: p.id, nonce: p.nonce, repo: p.repo, private: p.private === true, number: p.number, url: typeof p.url === "string" && PR_URL.test(p.url) ? p.url : "",
      title: s0(p.title, 300), body, hash: typeof p.hash === "string" && /^[0-9a-f]{64}$/.test(p.hash) ? p.hash : "",
      links, mentions, nLinks: Math.max(n0(c.links), links.length), nMentions: Math.max(n0(c.mentions), mentions.length),
      auto: AUTO.includes(p.auto) ? p.auto : "", status: STATUSES.includes(p.status) ? p.status : "unknown",
      error: typeof p.error === "string" && CODE.test(p.error) ? p.error : "", errorParams: params0(p.errorParams), commentUrl: typeof p.commentUrl === "string" && COMMENT_URL.test(p.commentUrl) ? p.commentUrl : "",
      masked: p.masked === true, firstRepo: p.firstRepo !== false, ...prCommentStats(body),
    };
  }
  /** The answer's proposals (prCommentState; malformed ones left out). */
  function prCommentList(r) {
    const ps = r && Array.isArray(r.proposals) ? r.proposals : [];
    return ps.slice(0, 100).map(prCommentState).filter(Boolean);
  }
  /** The proposal of a call ({id, nonce}: the tool card's `prComment`), or null (not this session's, or gone). */
  function prCommentFind(list, call) {
    if (!call || !Array.isArray(list)) return null;
    return list.find((p) => p.id === call.id && p.nonce === call.nonce) || null;
  }
  /**
   * The card's warning lines (beyond the bots line it always shows): [key, params] — the links' hosts, all counted. The
   * hosts are listed once each, 10 at most: "…" only when the list was cut (10 listed and more links than that).
   */
  function prCommentWarnings(p) {
    const out = [];
    if (p && p.nLinks > 0) out.push(["prc.links", { count: p.nLinks, hosts: p.links.join(", ") + (p.links.length >= 10 && p.nLinks > p.links.length ? ", …" : "") }]);
    if (p && p.nMentions > 0) out.push(["prc.mentions", { count: p.nMentions, names: p.mentions.join(", ") }]);
    return out;
  }
  /** Why a pending one was not posted last time, or why one failed: the error code's text (prc_*: its err.* text) with the params the server kept. */
  function prCommentReason(code, params) {
    return code ? api.requestErrorText(code, "", params0(params)) : "";
  }
  /**
   * The confirm dialog's paragraphs ([class, text]; public/app.js confirmDanger renders each as a <p>): the repository
   * and its visibility, the PR, the size, the warnings, a first-time repository, the bots line. Name / value pairs are
   * .prc-cf-k / .prc-cf-v (css.d/pr-comment.css lays them out as two columns).
   */
  function prCommentConfirmRows(p) {
    const rows = [
      ["prc-cf-k", t("prc.cfRepo")], ["prc-cf-v prc-cf-repo", `${p.repo} (${t(p.private ? "prc.private" : "prc.public")})`],
      ["prc-cf-k", t("prc.cfPr")], ["prc-cf-v", `#${p.number}${p.title ? ` ${p.title}` : ""}`],
      ["prc-cf-k", t("prc.cfSize")], ["prc-cf-v", t("prc.size", { lines: p.lines, chars: p.chars })],
    ];
    for (const [key, params] of prCommentWarnings(p)) rows.push(["prc-cf-k", t("prc.cfWarn")], ["prc-cf-v", t(key, params)]);
    if (p.firstRepo) rows.push(["cf-warn prc-cf-w", t("prc.firstRepoWarn", { repo: p.repo })]);
    rows.push(["cf-warn prc-cf-w", t("prc.botsWarn")]);
    return rows;
  }
  api.registerErrors({
    bad_pr_comment: "err.bad_pr_comment", prc_no_such: "err.prc_no_such", prc_off: "err.prc_off", prc_busy: "err.prc_busy", prc_decided: "err.prc_decided",
    prc_changed: "err.prc_changed", prc_subagent: "err.prc_subagent", prc_moved: "err.prc_moved", prc_not_open: "err.prc_not_open", prc_no_access: "err.prc_no_access",
    prc_gh_busy: "err.prc_gh_busy", prc_gh_missing: "err.prc_gh_missing", prc_gh_signed_out: "err.prc_gh_signed_out", prc_gh_failed: "err.prc_gh_failed",
    prc_gh_refused: "err.prc_gh_refused", prc_unknown: "err.prc_unknown",
    // (the body's refusals: src/github-write.ts checkCommentBody, again at the post: a secret registered since)
    prc_too_long: "err.prc_too_long", prc_empty: "err.prc_empty", prc_mention: "err.prc_mention", prc_mention_other: "err.prc_mention_other", prc_hidden: "err.prc_hidden",
    prc_secret: "err.prc_secret", prc_secret_like: "err.prc_secret_like", prc_bot_command: "err.prc_bot_command", prc_command: "err.prc_command", prc_image: "err.prc_image",
  });
  api.registerExtensionGroup("github", "pr-comment"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
  Object.assign(api, { prCommentState, prCommentList, prCommentFind, prCommentStats, prCommentWarnings, prCommentReason, prCommentConfirmRows });
})(typeof window !== "undefined" ? window : globalThis);
