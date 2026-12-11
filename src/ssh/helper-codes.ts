/**
 * (Stage 11.8k, D590) The codes the SSH remote helper answers a refusal with — `{ok: false, error: {code, message}}` on
 * its ready frame (run / mcp / keys / browse modes) and on an fs answer line — declared here, outside the helper bundle
 * (src/ssh/remote-main.ts and what it imports): the helper's files take them by type only (`import type`, gone from the
 * bundle), so declaring them changes no byte of the helper a host runs. The server reads one as HelperError's code
 * (src/ssh/helper-client.ts; any `/^[a-z_]{1,40}$/` word is taken) and turns it into the route's refusal (remote.ts
 * toServerError, helper-mcp.ts mcpRefusal). The page never shows them as they are.
 */
export const HELPER_ERRORS = {
  // every mode
  invalid: {},
  unknown: {},
  // run and mcp modes: the project folder (rootState)
  project_missing: {},
  project_replaced: {},
  bad_cwd: {},
  // fs mode (remote-fs.ts fail, fsCode)
  already_exists: {},
  file_too_large: {},
  not_found: {},
  not_supported: {},
  permission_denied: {},
  not_directory: {},
  is_directory: {},
  // browse mode: the picker's refusals (src/fs-browse.ts ProjectError, its status in params)
  bad_path: {},
  path_exists: {},
  path_loop: {},
  path_missing: {},
  path_no_access: {},
  path_not_absolute: {},
  // keys mode (remote-keys.ts KeyError)
  admin_authorized_keys: {},
  // mcp mode (remote-mcp.ts McpOpError, runMcp)
  command_not_found: {},
  dns_failed: {},
  docker_failed: {},
  docker_unavailable: {},
  not_a_file: {},
  pin_changed: {},
  remote_unsupported: {},
  spawn_failed: {},
  too_large: {},
  unsafe_folder: {},
  // a worktree step the helper ran (remote-worktree.ts)
  ssh_helper_failed: {},
} as const;
export type HelperErrorCode = keyof typeof HELPER_ERRORS;
