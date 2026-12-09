// The session list's and the project list's rows as the web side reads them (Stage 8.5a, D421): GET /api/sessions
// (?archived=1, ?project=<id>) and GET /api/projects. Only the fields the list code names; a row keeps every other
// field the server sends (src/agent.ts listSessions, src/projects.ts) as it is.

export type ListRow = {
  id: string;
  title?: string;
  updatedAt?: number;
  projectId?: string;
  archived?: boolean;
  /** src/activity.ts: working now, the newest run's end, waiting on a limit or an Ask card, linked sessions working. */
  busy?: boolean;
  endedAt?: number;
  /** (Stage 10.9j, D546) the run end another device of the person looked at (src/features/seen.ts). */
  seenAt?: number;
  limited?: boolean;
  asking?: boolean;
  linkedBusy?: boolean;
  worktree?: { branch?: string; [k: string]: unknown };
  worktreePending?: boolean;
  forkedFrom?: { sessionId?: string; entryId?: string };
  [k: string]: unknown;
};

export type ListAnswer = { sessions?: ListRow[]; more?: boolean; now?: number };

export type ListProject = {
  id: string;
  path?: string;
  name?: string;
  host?: string;
  available?: boolean;
  [k: string]: unknown;
};

export type ProjectsAnswer = { projects?: ListProject[]; unreadable?: boolean };

/** A project's own list in the Projects view (rows null until loaded; gen: the list refresh it was asked for). */
export type ProjectListEntry = { gen: number; rows: ListRow[] | null; loading: boolean; failed: boolean; error: string };
