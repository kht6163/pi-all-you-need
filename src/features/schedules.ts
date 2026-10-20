/**
 * Scheduled messages' session routes (Stage 2.5k, src/schedules.ts and src/when.ts; moved out of src/server.ts in
 * Stage 3.0m, unchanged). POST /api/sessions/<id>/schedules and DELETE /api/sessions/<id>/schedules/<id>, registered by
 * registerScheduleRoutes with src/server.ts sessionRoute.
 */
import { addSchedule, cancelSchedule, InputRejected, SessionGone, sessionSchedules, type Agent } from "../agent.ts";
import { scheduleKind, ScheduleRefused, scheduleRequest } from "../schedules.ts";
import { ID_SUB, type Json, type Log, type SessionRouteFn } from "./route.ts";

export type ScheduleRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** src/server.ts pushSchedules: reads the session's schedules again for its open hubs and pushes them (by the URL's id). */
  pushSchedules: (id: string) => Promise<void>;
};

export function registerScheduleRoutes({ sessionRoute, json, log, agent, pushSchedules }: ScheduleRouteDeps): void {
  // Scheduled messages (Stage 2.5k, src/schedules.ts; pi-pocket's Schedules.add / cancel). /state and the SSE state
  // carry them (schedules: [{id, text (display-masked), next, every?, zone, createdAt, runs}], soonest first).
  // - POST /schedules {when, text?, zone?} (4 KB + the text) -> 201 {ok, schedule, schedules}: `when` starts with the
  //   time (when.ts: in 30m, 7:00, tomorrow 9am, fri 17:30, every 2h, every weekday 8:00, ...), followed by the message
  //   unless `text` is given; zone: the browser's time zone. 400 bad_schedule / bad_zone / bad_when / when_too_often
  //   {min} / when_too_far / when_passed {at} / when_ambiguous / schedule_text_required / input_unscannable, 413
  //   text_too_long {max}, 409 too_many_schedules {max}.
  // - DELETE /schedules/<id> -> 200 {ok, schedules}; 404 no_such_schedule.
  // Neither the text nor the time is logged (only the schedule's id and kind).
  sessionRoute("schedules", { sub: ID_SUB }, async ({ req, len, smallJson, conv, id, sub, gone }) => {
    if (req.method === "POST" && sub === undefined) {
      const { body, error } = await smallJson(4096 + 4 * 4000);
      if (error) return error;
      if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_schedule" });
      try {
        const s = await addSchedule(agent, conv, scheduleRequest(body, agent.now()));
        log(`session ${id} scheduled message ${s.id} set (${scheduleKind(s)})`);
        await pushSchedules(id);
        return json(201, { ok: true, schedule: s, ...await sessionSchedules(agent, conv) });
      } catch (e) {
        if (e instanceof ScheduleRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
        if (e instanceof InputRejected) return json(400, { error: e.message, code: e.code });
        if (e instanceof SessionGone) return gone();
        throw e;
      }
    }
    if (req.method === "DELETE" && sub !== undefined) {
      if (len > 1024) return json(413, { error: "request too large" });
      if (!(await cancelSchedule(agent, conv, String(Number(sub))))) return json(404, { error: "no such scheduled message", code: "no_such_schedule" });
      log(`session ${id} scheduled message ${Number(sub)} cancelled`);
      await pushSchedules(id);
      return json(200, { ok: true, ...await sessionSchedules(agent, conv) });
    }
  });
}
