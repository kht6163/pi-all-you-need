// Antigravity's request error codes (Stage 9.5l, D451; src/features/antigravity.ts) and their texts (agy.err.*): only the
// lazy chunks import this (the settings sheet, the run card), so the first screen's dictionary and code stay as they were.
import { registerErrors } from "../../lib/core-errors.ts";

registerErrors({
  // settings, the spec's approval, a run card's answer (Stage 9.5j)
  bad_agy_setting: "agy.err.badSetting", bad_agy_approve: "agy.err.badApprove", agy_spec_changed: "agy.err.specChanged",
  bad_agy_allow: "agy.err.badAllow", agy_card_gone: "agy.err.cardGone",
  // the lookups, the worker, a steer (Stage 9.5k)
  agy_off: "agy.err.off", agy_not_found: "agy.err.notFound", agy_lookup_failed: "agy.err.lookupFailed",
  agy_worker_changed: "agy.err.workerChanged", agy_worker_foreign: "agy.err.workerForeign", agy_worker_unsafe: "agy.err.workerUnsafe",
  bad_agy_worker: "agy.err.badWorker", bad_agy_steer: "agy.err.badSteer", agy_run_gone: "agy.err.runGone", agy_steer_unavailable: "agy.err.steerUnavailable",
});
