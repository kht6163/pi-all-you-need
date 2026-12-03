// The Ask card (Stage 4.1d, D192; src/ask.ts): what a card's picks and own words make (the answer POST /ask takes, and
// whether every question has one) and a card's one-line summary (the questions, for a
// Priority row, Stage 4.1e). public/app.d/ask.js draws the card.
export function install(root: any): void {
  const api = root.PiaynLib;

  /** At most this many characters of a person's own words (the server's ASK_OTHER_MAX). */
  const ASK_OTHER_MAX = 500;
  /** A card's empty draft: per question the labels picked and the own words. */
  function askDraft(card: any) {
    const n = card && Array.isArray(card.questions) ? card.questions.length : 0;
    return { picked: Array.from({ length: n }, () => []), other: Array.from({ length: n }, () => "") };
  }
  /** One line, as the server keeps it. */
  const askFlat = (s: any) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  /**
   * A tap on an option: a single choice takes it (and drops the own words), a second tap on it takes it back; a multiple
   * one toggles it. Returns the new draft (the old one unchanged).
   */
  function askPick(card: any, draft: any, qi: any, label: any) {
    const q = card.questions[qi];
    if (!q) return draft;
    const picked = draft.picked.map((p: any) => p.slice()), other = draft.other.slice();
    const has = picked[qi].includes(label);
    if (q.multiSelect) picked[qi] = has ? picked[qi].filter((l: any) => l !== label) : [...picked[qi], label];
    else { picked[qi] = has ? [] : [label]; if (!has) other[qi] = ""; }
    return { picked, other };
  }
  /** The own words typed for a question: a single choice drops its pick once something is written. */
  function askOther(card: any, draft: any, qi: any, text: any) {
    const q = card.questions[qi];
    if (!q) return draft;
    const picked = draft.picked.map((p: any) => p.slice()), other = draft.other.slice();
    other[qi] = String(text == null ? "" : text).slice(0, ASK_OTHER_MAX);
    if (!q.multiSelect && askFlat(other[qi])) picked[qi] = [];
    return { picked, other };
  }
  /** Whether every question has an answer (a pick or own words). */
  function askReady(card: any, draft: any) {
    if (!card || !Array.isArray(card.questions) || !draft) return false;
    return card.questions.every((q: any, i: any) => (draft.picked[i] || []).length > 0 || askFlat(draft.other[i]) !== "");
  }
  /** The answers POST /ask takes: the picks in the question's order, the own words when written. */
  function askAnswers(card: any, draft: any) {
    return card.questions.map((q: any, i: any) => {
      const picked = q.options.map((o: any) => o.label).filter((l: any) => (draft.picked[i] || []).includes(l));
      const other = askFlat(draft.other[i]);
      return other ? { picked, other } : { picked };
    });
  }
  /** A card in one line: its questions (a Priority row, a tooltip). */
  function askSummary(card: any) {
    return card && Array.isArray(card.questions) ? card.questions.map((q: any) => askFlat(q.question)).filter(Boolean).join(" · ") : "";
  }

  // ---- the unsent answer kept in this browser (Stage 4.9p, D260; after pi-pocket (MIT) #282 b009fe46, e4f60668,
  // cf44ec00, f8b1fd22): localStorage `piayn.ask.<sid>` = {"v":1,"cards":{"<card id>":{callId, picked, other, at}}}, so
  // a reload, the tab opened again or a server restart (the same call has the same card id) keeps the picks and own
  // words. Cleared by a send, by the call's tool item ending (the server's state only: a page drawn from the device cache
  // runs no state hook), after ASK_KEEP_MS, with the session (sessionForget, pruneDrafts). A card no longer waiting is not
  // a reason (the gap after a restart before the call asks again), nor is 409 ask_gone. Storage is passed in; every
  // access is in try/catch (a private window or a full quota only loses the stored copy).
  /** Cards kept per session (the newest ones), and how long a kept answer lasts. */
  const ASK_KEEP_CARDS = 8, ASK_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  /** The localStorage key of a session's kept answers. */
  function askStoreKey(sid: any) { return `piayn.ask.${String(sid)}`; }
  /** A session's kept answers by card id ({} when none, unreadable, of another version, or past ASK_KEEP_MS). */
  function askStoreRead(storage: any, sid: any, now?: any) {
    try {
      const v = storage ? JSON.parse(storage.getItem(askStoreKey(sid)) || "null") : null;
      if (!v || v.v !== 1 || !v.cards || typeof v.cards !== "object" || Array.isArray(v.cards)) return {};
      const out: Record<string, any> = {}, t = typeof now === "number" ? now : Date.now();
      for (const [id, c] of Object.entries<any>(v.cards)) if (c && typeof c === "object" && typeof c.at === "number" && t - c.at < ASK_KEEP_MS) out[id] = c;
      return out;
    } catch { return {}; }
  }
  /** Store `cards` (none: the key goes); the newest ASK_KEEP_CARDS only. false: storage refused it. */
  function askStoreSet(storage: any, sid: any, cards: any) {
    try {
      if (!storage) return false;
      const ids = Object.keys(cards).sort((a, b) => cards[b].at - cards[a].at).slice(0, ASK_KEEP_CARDS);
      if (!ids.length) storage.removeItem(askStoreKey(sid));
      else storage.setItem(askStoreKey(sid), JSON.stringify({ v: 1, cards: Object.fromEntries(ids.map((id) => [id, cards[id]])) }));
      return true;
    } catch { return false; }
  }
  /** Keep a card's draft (an empty one: forgotten). */
  function askStoreWrite(storage: any, sid: any, card: any, draft: any, now: any) {
    const t = typeof now === "number" ? now : Date.now(), cards: any = askStoreRead(storage, sid, t);
    const empty = !draft || (draft.picked.every((p: any) => !p.length) && draft.other.every((o: any) => !askFlat(o)));
    if (empty) delete cards[card.id];
    else cards[card.id] = { callId: String(card.callId == null ? "" : card.callId), picked: draft.picked.map((p: any) => p.slice()), other: draft.other.slice(), at: t };
    return askStoreSet(storage, sid, cards);
  }
  /** Forget one card's kept answer, or (no `cardId`) all of the session's. */
  function askStoreDrop(storage: any, sid: any, cardId: any) {
    if (cardId == null) { try { if (storage) storage.removeItem(askStoreKey(sid)); return true; } catch { return false; } }
    const cards: any = askStoreRead(storage, sid);
    if (!(cardId in cards)) return true;
    delete cards[cardId];
    return askStoreSet(storage, sid, cards);
  }
  /**
   * Forget the kept answers whose call has ended in the server's state `items` (its tool item is there and neither running
   * nor pending), and the ones past ASK_KEEP_MS. Returns how many went.
   */
  function askStorePrune(storage: any, sid: any, items: any, now: any) {
    let raw = 0;
    try { const v = storage ? JSON.parse(storage.getItem(askStoreKey(sid)) || "null") : null; raw = v && v.cards && typeof v.cards === "object" ? Object.keys(v.cards).length : 0; } catch { raw = 0; }
    if (!raw) return 0;
    const cards: any = askStoreRead(storage, sid, now);
    const ended = new Set((Array.isArray(items) ? items : []).filter((x) => x && x.type === "tool" && x.status !== "running" && x.status !== "pending").map((x) => String(x.id)));
    for (const [id, c] of Object.entries<any>(cards)) if (ended.has(String(c.callId))) delete cards[id];
    const gone = raw - Object.keys(cards).length;
    if (gone > 0) askStoreSet(storage, sid, cards);
    return gone;
  }
  /**
   * The kept answer `saved` as a draft of `card`, or null when it does not fit the card as it is now: another call, another
   * number of questions, a label the card does not offer (or twice), two picks of a single choice, a pick and own words
   * of a single choice, own words longer than ASK_OTHER_MAX.
   */
  function askKept(card: any, saved: any) {
    if (!card || !Array.isArray(card.questions) || !saved || typeof saved !== "object") return null;
    if (card.callId != null && String(saved.callId) !== String(card.callId)) return null;
    const n = card.questions.length, { picked, other } = saved;
    if (!Array.isArray(picked) || !Array.isArray(other) || picked.length !== n || other.length !== n) return null;
    for (let i = 0; i < n; i++) {
      const q = card.questions[i], p = picked[i], o = other[i];
      if (!Array.isArray(p) || typeof o !== "string" || o.length > ASK_OTHER_MAX) return null;
      const labels = new Set((q.options || []).map((x: any) => x.label));
      if (new Set(p).size !== p.length || p.some((l) => typeof l !== "string" || !labels.has(l))) return null;
      if (!q.multiSelect && (p.length > 1 || (p.length === 1 && askFlat(o)))) return null;
    }
    return { picked: picked.map((p) => p.slice()), other: other.slice() };
  }

  Object.assign(api, { ASK_OTHER_MAX, askDraft, askPick, askOther, askReady, askAnswers, askSummary });
  Object.assign(api, { ASK_KEEP_CARDS, ASK_KEEP_MS, askStoreKey, askStoreRead, askStoreWrite, askStoreDrop, askStorePrune, askKept });
}
