"use strict";
// The Ask card (Stage 4.1d, D192; src/ask.ts): what a card's picks and own words make (the answer POST /ask takes, and
// whether every question has one), the error codes of the route, and a card's one-line summary (the questions, for a
// Priority row, Stage 4.1e). public/app.d/ask.js draws the card.
(function (root) {
  const api = root.PiaynLib;
  api.registerErrors({ ask_gone: "err.ask_gone", bad_ask_answer: "err.bad_ask_answer" });

  /** At most this many characters of a person's own words (the server's ASK_OTHER_MAX). */
  const ASK_OTHER_MAX = 500;
  /** A card's empty draft: per question the labels picked and the own words. */
  function askDraft(card) {
    const n = card && Array.isArray(card.questions) ? card.questions.length : 0;
    return { picked: Array.from({ length: n }, () => []), other: Array.from({ length: n }, () => "") };
  }
  /** One line, as the server keeps it. */
  const askFlat = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  /**
   * A tap on an option: a single choice takes it (and drops the own words), a second tap on it takes it back; a multiple
   * one toggles it. Returns the new draft (the old one unchanged).
   */
  function askPick(card, draft, qi, label) {
    const q = card.questions[qi];
    if (!q) return draft;
    const picked = draft.picked.map((p) => p.slice()), other = draft.other.slice();
    const has = picked[qi].includes(label);
    if (q.multiSelect) picked[qi] = has ? picked[qi].filter((l) => l !== label) : [...picked[qi], label];
    else { picked[qi] = has ? [] : [label]; if (!has) other[qi] = ""; }
    return { picked, other };
  }
  /** The own words typed for a question: a single choice drops its pick once something is written. */
  function askOther(card, draft, qi, text) {
    const q = card.questions[qi];
    if (!q) return draft;
    const picked = draft.picked.map((p) => p.slice()), other = draft.other.slice();
    other[qi] = String(text == null ? "" : text).slice(0, ASK_OTHER_MAX);
    if (!q.multiSelect && askFlat(other[qi])) picked[qi] = [];
    return { picked, other };
  }
  /** Whether every question has an answer (a pick or own words). */
  function askReady(card, draft) {
    if (!card || !Array.isArray(card.questions) || !draft) return false;
    return card.questions.every((q, i) => (draft.picked[i] || []).length > 0 || askFlat(draft.other[i]) !== "");
  }
  /** The answers POST /ask takes: the picks in the question's order, the own words when written. */
  function askAnswers(card, draft) {
    return card.questions.map((q, i) => {
      const picked = q.options.map((o) => o.label).filter((l) => (draft.picked[i] || []).includes(l));
      const other = askFlat(draft.other[i]);
      return other ? { picked, other } : { picked };
    });
  }
  /** A card in one line: its questions (a Priority row, a tooltip). */
  function askSummary(card) {
    return card && Array.isArray(card.questions) ? card.questions.map((q) => askFlat(q.question)).filter(Boolean).join(" · ") : "";
  }

  Object.assign(api, { ASK_OTHER_MAX, askDraft, askPick, askOther, askReady, askAnswers, askSummary });
})(typeof window !== "undefined" ? window : globalThis);
