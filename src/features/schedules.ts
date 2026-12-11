/**
 * Scheduled messages' session routes (Stage 2.5k, src/schedules.ts and src/when.ts; moved out of src/server.ts in
 * Stage 3.0m, unchanged). POST /api/sessions/<id>/schedules and DELETE /api/sessions/<id>/schedules/<id>, registered by
 * registerScheduleRoutes with src/server.ts sessionRoute.
 */
import { addSchedule, cancelSchedule, InputRejected, pauseSchedule, SessionGone, sessionSchedules, updateSchedule, type Agent } from "../agent.ts";
import { scheduleEdit, scheduleKind, ScheduleRefused, scheduleRequest } from "../schedules.ts";
import { ID_SUB, type Json, type Log, type SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { isJsonObject, OBJECT_REQUIRED, Refusal, refusalReply, refuse } from "../refusal.ts";

export type ScheduleRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerScheduleRoutes({ sessionRoute, json, log, agent, registerState, refreshState }: ScheduleRouteDeps): void {
  // /state and the SSE state: {schedules: [...]} (soonest first; Stage 3.0w order 60). The schedule tasks (agent.ts
  // onSchedule -> src/server.ts schedulesChanged) refresh it too.
  registerState("schedules", { order: 60, hub: true, load: (conv) => sessionSchedules(agent, conv) });
  const pushSchedules = (id: string) => refreshState(id, "schedules");
  // Scheduled messages (Stage 2.5k, src/schedules.ts; pi-pocket's Schedules.add / cancel). /state and the SSE state
  // carry them (schedules: [{id, text (display-masked), next, every?, zone, createdAt, runs}], soonest first).
  // - POST /schedules {when, text?, zone?} (4 KB + the text) -> 201 {ok, schedule, schedules}: `when` starts with the
  //   time (when.ts: in 30m, 7:00, tomorrow 9am, fri 17:30, every 2h, every weekday 8:00, ...), followed by the message
  //   unless `text` is given; zone: the browser's time zone. 400 bad_schedule / bad_zone / bad_when / when_too_often
  //   {min} / when_too_far / when_passed {at} / when_ambiguous / schedule_text_required / input_unscannable, 413
  //   text_too_long {max}, 409 too_many_schedules {max}.
  //   (Stage 5.0l) Or the time as data instead of `when`: {text, next?, every?, zone?} (schedules.ts timeOfData).
  //   (Stage 6.0p, D335) compactBefore?: a repeat compacts before each sending (PUT takes it too, alone as well).
  // - DELETE /schedules/<id> -> 200 {ok, schedules}; 404 no_such_schedule.
  // - (Stage 5.0l, D268) PUT /schedules/<id> {text?, when? | next?, every?, zone?, revision?} -> 200 {ok, schedule,
  //   schedules}: edited in place (agent.ts updateSchedule; `when` is a time alone here). 404 no_such_schedule (409 for a
  //   one-time message sent just now), 409 schedule_changed {revision} (edited meanwhile), the POST's refusals.
  // - (Stage 5.0l) POST /schedules/<id> {paused: boolean} -> 200 {ok, schedule, changed, schedules} (pauseSchedule); 400
  //   bad_schedule, 404 no_such_schedule.
  // Neither the text nor the time is logged (only the schedule's id and kind).
  const refused = (e: unknown, gone: () => Response): Response => {
    if (e instanceof ScheduleRefused) return json(...refusalReply(e));
    if (e instanceof InputRejected) return json(...refusalReply(refuse(Refusal, e.code, e.message, { status: 400 }), "none"));
    if (e instanceof SessionGone) return gone();
    throw e;
  };
  sessionRoute("schedules", { sub: ID_SUB }, async ({ req, len, smallJson, conv, id, sub, gone }) => {
    if (req.method === "POST" && sub === undefined) {
      const { body, error } = await smallJson(4096 + 4 * 4000);
      if (error) return error;
      if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_schedule", OBJECT_REQUIRED, { status: 400 }), "none"));
      try {
        const s = await addSchedule(agent, conv, scheduleRequest(body, agent.now()));
        log(`session ${id} scheduled message ${s.id} set (${scheduleKind(s)})`);
        await pushSchedules(id);
        return json(201, { ok: true, schedule: s, ...await sessionSchedules(agent, conv) });
      } catch (e) { return refused(e, gone); }
    }
    if (req.method === "PUT" && sub !== undefined) {
      const { body, error } = await smallJson(4096 + 4 * 4000);
      if (error) return error;
      const sid = String(Number(sub));
      try {
        const s = await updateSchedule(agent, conv, sid, scheduleEdit(body));
        log(`session ${id} scheduled message ${sid} edited (${scheduleKind(s)})`);
        await pushSchedules(id);
        return json(200, { ok: true, schedule: s, ...await sessionSchedules(agent, conv) });
      } catch (e) { return refused(e, gone); }
    }
    if (req.method === "POST" && sub !== undefined) {
      const { body, error } = await smallJson(1024);
      if (error) return error;
      if (typeof body?.paused !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_schedule", "say paused: true or false", { status: 400 }), "none"));
      const sid = String(Number(sub));
      try {
        const r = await pauseSchedule(agent, conv, sid, body.paused);
        if (r.changed) log(`session ${id} scheduled message ${sid} ${body.paused ? "paused" : "resumed"}`);
        await pushSchedules(id);
        return json(200, { ok: true, schedule: r.schedule, changed: r.changed, ...await sessionSchedules(agent, conv) });
      } catch (e) { return refused(e, gone); }
    }
    if (req.method === "DELETE" && sub !== undefined) {
      if (len > 1024) return json(413, { error: "request too large" });
      if (!(await cancelSchedule(agent, conv, String(Number(sub))))) return json(...refusalReply(refuse(Refusal, "no_such_schedule", "no such scheduled message", { status: 404 }), "none"));
      log(`session ${id} scheduled message ${Number(sub)} cancelled`);
      await pushSchedules(id);
      return json(200, { ok: true, ...await sessionSchedules(agent, conv) });
    }
  });
}
