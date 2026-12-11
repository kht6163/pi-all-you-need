// Coded refusals (Stage 5.5i, src/refusal.ts): every feature's refusal class is a Refusal (instanceof both) and keeps
// its own constructor's argument order and defaults (three orders: message first, status first, code first); the
// bodies a route answers with refusalBody are the ones it spelled out before ("all", "message", "none"); the request
// checks (isJsonObject, objectRequired, looseRequestId, badRequestId) answer as the routes' own checks did.
// (Stage 11.8h, D590) refuse(Cls, code, message, o?) makes them, a moved class a marker with no constructor (the
// classes still listed in tests/lint-error-makers.todo keep theirs until their area moves); refusalReply answers them.
import { describe, expect, test } from "bun:test";
import { registerSecret } from "../src/mask.ts";
import { AgentDefError } from "../src/agent-defs.ts";
import { ContextRefused, ContinueRefused, ForkRefused, SendRefused } from "../src/agent.ts";
import { BgRefused } from "../src/background.ts";
import { BranchError } from "../src/branches.ts";
import { ChangesError } from "../src/changes.ts";
import { DesignError } from "../src/design/store.ts";
import { SystemEditError } from "../src/design/system-edit.ts";
import { LoginError } from "../src/credentials.ts";
import { EndpointError } from "../src/endpoints.ts";
import { ExtensionRefused } from "../src/features/extensions.ts";
import { ProjectError } from "../src/fs-browse.ts";
import { PushError } from "../src/git-host.ts";
import { GoalRefused } from "../src/goals.ts";
import { McpRefused } from "../src/mcp/config.ts";
import { MemoryRefused } from "../src/memory.ts";
import { PrCommentRefused } from "../src/pr-comment.ts";
import { PrWatchRefused } from "../src/pr-lookup.ts";
import { PriceError } from "../src/prices.ts";
import { ProviderError } from "../src/provider.ts";
import { badRequestId, isJsonObject, looseRequestId, objectRequired, refuse, Refusal, refusalBody, refusalReply } from "../src/refusal.ts";
import { ScheduleRefused } from "../src/schedules.ts";
import { ShellRefused } from "../src/shell.ts";
import { TreeError } from "../src/tree.ts";
import { UploadError } from "../src/upload.ts";
import { ViewError } from "../src/view.ts";
import { WebhookRefused } from "../src/webhooks.ts";
import { WorktreeError } from "../src/worktrees.ts";

const P = { n: 1 };
const fields = (e: any) => ({ code: e.code, status: e.status, message: e.message, params: e.params });

describe("refusals", () => {
  test("every class: a Refusal, its own argument order and defaults", () => {
    const made: [string, Error, object][] = [
      // message, code, status, params
      ["ScheduleRefused", refuse(ScheduleRefused, "c", "m", { status: 400, params: P }), { code: "c", status: 400, message: "m", params: P }],
      ["WebhookRefused", refuse(WebhookRefused, "c", "m", { status: 400, params: P }), { code: "c", status: 400, message: "m", params: P }],
      ["PrWatchRefused", refuse(PrWatchRefused, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["MemoryRefused", refuse(MemoryRefused, "c", "m", { status: 404, params: P }), { code: "c", status: 404, message: "m", params: P }],
      ["PrCommentRefused", refuse(PrCommentRefused, "c", "m", { status: 502, params: P }), { code: "c", status: 502, message: "m", params: P }],
      ["ShellRefused", refuse(ShellRefused, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["GoalRefused", refuse(GoalRefused, "c", "m", { status: 400, params: P }), { code: "c", status: 400, message: "m", params: P }],
      ["ContextRefused", refuse(ContextRefused, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["McpRefused", refuse(McpRefused, "mcp_busy", "m", { params: P }), { code: "mcp_busy", status: 409, message: "m", params: P }],
      ["BgRefused", refuse(BgRefused, "c", "m"), { code: "c", status: 409, message: "m", params: undefined }],
      ["AgentDefError", refuse(AgentDefError, "bad_agent_def", "m"), { code: "bad_agent_def", status: 400, message: "m", params: undefined }],
      ["SendRefused", refuse(SendRefused, "c", "m"), { code: "c", status: 409, message: "m", params: undefined }],
      ["ForkRefused", refuse(ForkRefused, "c", "m", { status: 404 }), { code: "c", status: 404, message: "m", params: undefined }],
      ["ExtensionRefused", refuse(ExtensionRefused, "c", "m", { status: 400 }), { code: "c", status: 400, message: "m", params: undefined }],
      ["ContinueRefused", refuse(ContinueRefused, "c", "m"), { code: "c", status: 409, message: "m", params: undefined }],
      // status, code, message, params
      ["PushError", refuse(PushError, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["WorktreeError", refuse(WorktreeError, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["BranchError", refuse(BranchError, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["ChangesError", refuse(ChangesError, "c", "m", { status: 409, params: P }), { code: "c", status: 409, message: "m", params: P }],
      ["DesignError", refuse(DesignError, "c", "m", { status: 400, params: P }), { code: "c", status: 400, message: "m", params: P }],
      ["SystemEditError", refuse(SystemEditError, "c", "m", { status: 400, params: P }), { code: "c", status: 400, message: "m", params: P }],
      ["ProjectError", refuse(ProjectError, "c", "m", { status: 404, params: P }), { code: "c", status: 404, message: "m", params: P }],
      ["ViewError", refuse(ViewError, "c", "m", { status: 404 }), { code: "c", status: 404, message: "m", params: undefined }],
      ["UploadError", refuse(UploadError, "c", "m", { status: 413 }), { code: "c", status: 413, message: "m", params: undefined }],
      ["TreeError", refuse(TreeError, "c", "m", { status: 403 }), { code: "c", status: 403, message: "m", params: undefined }],
      ["ProviderError", refuse(ProviderError, "c", "m", { status: 502, params: P }), { code: "c", status: 502, message: "m", params: P }],
      ["EndpointError", refuse(EndpointError, "c", "m", { status: 502, params: P }), { code: "c", status: 502, message: "m", params: P }],
      ["PriceError", refuse(PriceError, "c", "m", { status: 503 }), { code: "c", status: 503, message: "m", params: undefined }],
      // (Stage 11.8o) LOGIN_ERRORS' status, else 400 (src/server.ts LOGIN_STATUS's)
      ["LoginError", refuse(LoginError, "flow_gone", "m"), { code: "flow_gone", status: 404, message: "m", params: undefined }],
      ["LoginError", refuse(LoginError, "login_timeout", "login_timeout"), { code: "login_timeout", status: 400, message: "login_timeout", params: undefined }],
    ];
    for (const [name, e, want] of made) {
      expect([name, fields(e)]).toEqual([name, want]);
      expect([name, e instanceof Error, e instanceof Refusal, e.constructor.name]).toEqual([name, true, true, name]);
    }
    // SendRefused keeps its own field
    const until = Promise.resolve();
    expect(refuse(SendRefused, "c", "m", { status: 409, extra: { until } }).until).toBe(until);
    // (Stage 11.8l) the git / files / project markers answer with the mask their routes used
    expect([BranchError, ChangesError, PrWatchRefused, TreeError, UploadError, ViewError, PushError, ProjectError, WorktreeError, PrCommentRefused].map((C) => C.mask))
      .toEqual(["message", "message", "message", "none", "none", "none", "all", "all", "all", "all"]);
  });

  test("the bodies: all, message, none", () => {
    const secret = `piayn-refusal-secret-${"x".repeat(24)}`;
    registerSecret(secret);
    const e = refuse(ChangesError, "c", `a ${secret}`, { status: 409, params: { why: secret } });
    expect(refusalBody(e, "all")).toEqual({ error: "a [REDACTED]", code: "c", params: { why: "[REDACTED]" } });
    expect(refusalBody(e, "message")).toEqual({ error: "a [REDACTED]", code: "c", params: { why: secret } });
    expect(refusalBody(e, "none")).toEqual({ error: `a ${secret}`, code: "c", params: { why: secret } });
    expect(JSON.stringify(refusalBody(refuse(ViewError, "no_such_file", "gone", { status: 404 }), "none"))).toBe('{"error":"gone","code":"no_such_file"}');
    expect(JSON.stringify(refusalBody(refuse(GoalRefused, "c", "m", { status: 400, params: { a: 1 } }), "all"))).toBe('{"error":"m","code":"c","params":{"a":1}}');
  });

  test("(Stage 11.8h, D590) refuse: the code second; the status the site's, else the table's, else the class's; extra fields; refusalReply", () => {
    class Tabled extends Refusal { static override statuses = { t_one: { status: 404 }, t_none: {} }; static override status = 409; static override mask = "none" as const; until?: Promise<void>; }
    class Bare extends Refusal {}
    const until = Promise.resolve();
    const e = refuse(Tabled, "t_one", "m", { params: P, extra: { until } });
    expect([e instanceof Tabled, e instanceof Refusal, e.constructor.name, fields(e), e.until]).toEqual([true, true, "Tabled", { code: "t_one", status: 404, message: "m", params: P }, until]);
    expect([refuse(Tabled, "t_one", "m", { status: 400 }).status, refuse(Tabled, "t_none", "m").status, refuse(Tabled, "other_code", "m").status]).toEqual([400, 409, 409]);
    expect(refuse(Bare, "b_x", "m", { status: 413 }).status).toBe(413);
    expect(() => refuse(Bare, "b_x", "m")).toThrow("refuse: Bare has no status for b_x");
    // the reply: the class's mask unless the route gives one; extra keys beside the body (limit_soon's retryAt)
    const secret = `piayn-refusal-secret-${"y".repeat(24)}`;
    registerSecret(secret);
    expect(refusalReply(refuse(Tabled, "t_one", `a ${secret}`, { params: { s: secret } }))).toEqual([404, { error: `a ${secret}`, code: "t_one", params: { s: secret } }]);
    expect(refusalReply(refuse(Bare, "b_x", `a ${secret}`, { status: 409, params: { s: secret } }))).toEqual([409, { error: "a [REDACTED]", code: "b_x", params: { s: "[REDACTED]" } }]);
    expect(refusalReply(refuse(Bare, "b_x", `a ${secret}`, { status: 409, params: { s: secret } }), "message")).toEqual([409, { error: "a [REDACTED]", code: "b_x", params: { s: secret } }]);
    expect(JSON.stringify(refusalReply(refuse(Refusal, "limit_x", "m", { status: 429 }), "none", { retryAt: 5 }))).toBe('[429,{"error":"m","code":"limit_x","retryAt":5}]');
    // a moved class: its answer is the body it answered before (ExtensionRefused, "none")
    expect(JSON.stringify(refusalReply(refuse(ExtensionRefused, "bad_extension", "send {id, on: true | false | null}", { status: 400 })))).toBe('[400,{"error":"send {id, on: true | false | null}","code":"bad_extension"}]');
  });

  test("the request checks", () => {
    expect([{}, { a: 1 }, null, undefined, [], "x", 0, false, true].map(isJsonObject)).toEqual([true, true, false, false, false, false, false, false, false]);
    expect(objectRequired("bad_goal")).toEqual({ error: "a JSON object is required", code: "bad_goal" });
    // (Stage 9.6b, D452) NUL and a lone surrogate (pi-durable 1.8.0 refuses such a request id); a surrogate pair is fine
    const ids: unknown[] = [undefined, "", "a", "x".repeat(100), "x".repeat(101), 7, null, "a\u0000", "\ud800", "a\udfffb", "\ud83d\ude00"];
    expect(ids.map(looseRequestId)).toEqual([undefined, "", "a", "x".repeat(100), undefined, undefined, undefined, undefined, undefined, undefined, "\ud83d\ude00"]);
    expect(ids.map(badRequestId)).toEqual([false, true, false, false, true, true, true, true, true, true, false]);
  });
});
