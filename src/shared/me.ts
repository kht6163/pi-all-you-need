// GET /api/me's answer as the web UI reads it (src/features/about.ts registerAboutRoutes builds it).
// (Stage 8.1d, D415) Loose on purpose: the vanilla app (public/app.js applyMe) still reads every field and copies the
// whole answer into the `me` store; a React part names here the fields it reads, all optional (an older server).

export type MeProvider = {
  configured?: boolean;
  modelState?: string;
  default?: { provider: string; modelId: string; thinkingLevel?: string } | null;
  pinned?: boolean;
};

export type MeInfo = {
  auth?: string;
  model?: string;
  vision?: boolean;
  uploadMax?: number;
  supervised?: boolean;
  service?: boolean;
  provider?: MeProvider;
  providers?: { configured?: number; needsSignIn?: number };
  /** (Stage 10.9o, D548) A newer piayn release is out (absent: none, or no check). */
  update?: { available: true; version: string };
  [k: string]: unknown;
};
