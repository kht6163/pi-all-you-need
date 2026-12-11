// related: whole-tree src/ web/ public/i18n/
// Stage 11.7t (D587): every error code the server sends has a text on the page. Read with the TypeScript parser:
// - the codes: under src/, the keys of a `*_ERRORS` table (MCP_ERRORS, SSH_ERRORS), a `code: "x"` property (the routes'
//   json(…, {error, code})), a class's `code = "x"` field, and the literal arguments (both sides of a ternary) of
//   `new <X>Error | <X>Refused | <X>Refusal | <X>Invalid(…)`, `refuse(…)`, `refusal(…)`, `fail(…)` and `objectRequired(…)` (src/refusal.ts's
//   400 for a body that is no object) — those that look like a code (`a_b`); of src/refusal.ts's refuse(Cls, "code",
//   message, o?) (Stage 11.8h, D590) only the second argument;
// - its text, as web/lib/core-errors.ts requestErrorText finds it: a `REQUEST_ERRORS` / `registerErrors({…})` entry under
//   web/ (a lazy chunk's too) naming a key of public/i18n/ko.js, else an UPLOAD_ERRORS code's `upload.err.<code>`, else
//   `err.<code>` in ko. Every language has ko's keys: tests/unit-ui-lib.test.ts "parity".
// A code with no such text is in lint-error-texts.known.json, {code: why} (Stage 11.7y):
// - a feature that says it with a function of its own (commitErrorText's commit.err.*, prErrorText, a log note's note.*,
//   an SSH host's reason …): "text: <key> (<the function>)" — the key must be in ko;
// - a code the page never shows (a tool result's for the model, a helper's, one the server sends as another code, a
//   request the page never builds): why, in words.
// That list only goes down: a new code the page can show gets its text (err.<code>, or registerErrors next to the
// feature's code); a listed code that got a text leaves it.
// The feature tests listed their codes by hand ("the server's codes have texts", TA2a); this one replaced them.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDict } from "../src/web-build.ts";
import { ROOT } from "./helpers/env.ts";
import { codesOf, hasText, read, textsOf } from "./helpers/error-codes.ts";

const KNOWN_FILE = join(ROOT, "tests/lint-error-texts.known.json");

describe("Stage 11.7t: every error code the server sends has a text on the page (D587)", () => {
  test("the check: the codes' forms, the texts' forms", () => {
    const src = `
      export const X_ERRORS = { x_one: c400(), "x_two": c400() } as const satisfies Record<string, unknown>;
      json(409, { error: "the words", code: on ? "a_on" : "a_off" });
      class E extends Error { readonly code = "e_field"; }
      throw new PushError(409, "push_x", "a message with words");
      refuse("words", "r_x", 409); fail("f_x", 400, "m"); this.refusal = new BgRefused("m", "bg_x"); throw new TagsInvalid("m", "t_x"); json(400, objectRequired("o_x"));
      throw refuse(McpRefused, "rf_x", "not_the_code", { status: 409 });
      other("not_a_code"); const code = "plain"; x.code = "busy"; new Error("one_word_is_no_code yet");`;
    expect(codesOf("src/a.ts", src).map(([c]) => c)).toEqual(["x_one", "x_two", "a_on", "a_off", "e_field", "push_x", "r_x", "f_x", "bg_x", "t_x", "o_x", "rf_x"]);
    const t = textsOf([["web/a.ts", `export const REQUEST_ERRORS = { a_on: "send.x" };\nregisterErrors({ a_off: "y.err", f_x: "nope" });\nexport const UPLOAD_ERRORS = new Set(["too_large", "up_x"]);`]]);
    const dict = { "send.x": "", "y.err": "", "err.x_one": "", "upload.err.up_x": "", "err.f_x": "" };
    expect(["a_on", "a_off", "x_one", "up_x", "f_x", "x_two"].filter((c) => hasText(c, dict, t))).toEqual(["a_on", "a_off", "x_one", "up_x"]); // (f_x: its entry names no key)
  });

  test("src/: every code has its text, or is listed in lint-error-texts.known.json (which only goes down)", () => {
    const codes = new Map<string, string>();
    for (const [f, src] of read("src")) for (const [c, at] of codesOf(f, src)) if (!codes.has(c)) codes.set(c, at);
    expect(codes.size).toBeGreaterThan(500); // (the tree is read: 708 at Stage 11.7t)
    for (const c of ["mcp_bad_name", "ssh_dns", "held_gone", "background_limit", "prw_which", "ep_bad_url", "push_off", "when_passed"]) expect([c, codes.has(c)]).toEqual([c, true]);
    const t = textsOf(read("web"));
    expect([t.mapped.get("queue_changing"), t.mapped.get("update_off"), t.upload.has("not_plain")]).toEqual(["queue.moveChanging", "update.err.off", true]); // (core-errors, a lazy chunk's)
    const KO = readDict(ROOT, "ko");
    const why: Record<string, string> = JSON.parse(readFileSync(KNOWN_FILE, "utf8")), known = Object.keys(why);
    const missing = [...codes].filter(([c]) => !hasText(c, KO, t) && !known.includes(c)).map(([c, at]) => `${at}: ${c}`);
    if (missing.length) throw new Error(`An error code the server sends has no text on the page: give it err.<code> in public/i18n/*.js (or registerErrors next to the feature's code), or — a feature's own text, or a code the page never shows — list it in tests/lint-error-texts.known.json with why.\n${missing.join("\n")}`);
    const stale = known.filter((c) => !codes.has(c) || hasText(c, KO, t));
    expect(stale).toEqual([]); // (gone from src/, or has a text now: take its line out)
    expect(known).toEqual([...known].sort());
    // every line says why; a feature's own text names a key the dictionary has
    expect(known.filter((c) => typeof why[c] !== "string" || why[c].length < 12)).toEqual([]);
    expect(known.filter((c) => /^text: /.test(why[c]) && typeof KO[/^text: (\S+)/.exec(why[c])![1]] !== "string").map((c) => `${c}: ${why[c]}`)).toEqual([]);
  }, 30_000); // (src/ and web/ parsed once each, 0.75 s alone; a whole-tree lint under load, JR2)
});
