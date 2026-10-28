// Design mode's constants (Stage 4.0a, D189; the spec: the Notion design doc of D189 §5). No side effects and no
// imports, so any module (agent.ts, the design tool of Stage 4.0e) can read them without pulling in the routes.

/** The switch (Settings > Extensions "Design"; registered in src/features/design.ts, order 51, off by default). */
export const DESIGN_EXTENSION = "design";
/** The parent of every session's design folder, relative to $PIAYN_HOME/data. */
export const DESIGN_DATA = "design";
/** One HTML version's bytes at most (an Archify version: its HTML and its candidate together). */
export const DESIGN_VERSION_BYTES = 5 * 1024 * 1024;
/** Versions kept per design: past it the oldest version without a comment is removed (Q3: pruned, not refused). */
export const DESIGN_VERSIONS = 100;
/** Designs per session (a new one past it: 413 design_full). */
export const DESIGN_PER_SESSION = 50;
/** A session folder's stored bytes at most (a version that would go past it: 413 design_full). */
export const DESIGN_SESSION_BYTES = 300 * 1024 * 1024;
/** Comments per design, and a comment's characters. */
export const DESIGN_COMMENTS = 500;
export const DESIGN_COMMENT_CHARS = 2000;
/** Ids kept per kind in a version's `ids` (scanHtml). */
export const DESIGN_IDS = 2000;
/** A design's name (the archify tool's NAME rule; no ".." either). */
export const DESIGN_NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;
export const designNameOk = (v: unknown): v is string => typeof v === "string" && DESIGN_NAME.test(v) && !v.includes("..");
/** A design's id: h-<name> (an HTML design) or a-<name> (an Archify diagram), one name space per source. */
export type DesignSource = "html" | "archify";
export const designId = (source: DesignSource, name: string) => `${source === "html" ? "h" : "a"}-${name}`;
/** The source and name of a design id, or undefined. */
export function parseDesignId(id: unknown): { source: DesignSource; name: string } | undefined {
  if (typeof id !== "string") return undefined;
  const m = /^([ha])-(.+)$/.exec(id);
  if (!m || !designNameOk(m[2])) return undefined;
  return { source: m[1] === "h" ? "html" : "archify", name: m[2]! };
}

/** The sizes a self-check renders (Stage 4.0e, src/design/check.ts; spec §4: the canvas's device sizes). */
export const VIEWPORTS = { phone: "390x844", tablet: "820x1180", desktop: "1280x800" } as const;
export type Viewport = keyof typeof VIEWPORTS;
export const DEFAULT_VIEWPORTS: readonly Viewport[] = ["phone", "desktop"];
export const isViewport = (v: unknown): v is Viewport => typeof v === "string" && Object.hasOwn(VIEWPORTS, v);
/** A check's screenshot names (<w>x<h>.png). */
export const SHOT_NAMES: readonly string[] = Object.values(VIEWPORTS).map((s) => `${s}.png`);
