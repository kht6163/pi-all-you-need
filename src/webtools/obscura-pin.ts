// The renderer's pinned release (Stage 12.4i, D637; design .wt/notes/12.4/design-web-tools.md §4.4): Obscura
// (h4ckf0r0day/obscura, Apache-2.0) 0.2.9, the no-render, non-stealth builds. A newer version is a code commit with a
// new table (no automatic update); the canary (./renderer.ts) and tests/webtools-render.test.ts prove it again.
// Shared by the server's install (C2) and scripts/fetch-obscura.ts (a tests' and CI's one download).

export type RendererTarget = "linux-x64" | "linux-arm64" | "darwin-x64" | "darwin-arm64";
export type RendererAsset = { url: string; sha256: string; size: number };

const REL = "https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.9";
export const OBSCURA_PINNED = Object.freeze({
  version: "0.2.9",
  assets: {
    "linux-x64": { url: `${REL}/obscura-x86_64-linux-no-render.tar.gz`, size: 44_124_028, sha256: "49e252e1d030f367fd1c8cbf62a456b70cbacf4be5e848cb96f39eaec3b5aad5" },
    "linux-arm64": { url: `${REL}/obscura-aarch64-linux-no-render.tar.gz`, size: 42_466_380, sha256: "2e3257b1d6c73c5dd39d37bc5565442cb806140427b35042d479da9d8b1235d0" },
    "darwin-x64": { url: `${REL}/obscura-x86_64-macos-no-render.tar.gz`, size: 42_056_177, sha256: "5bd8b067e2fabd0989496b91c543f74a1ec00e44499e29018553b0152a69ec11" },
    "darwin-arm64": { url: `${REL}/obscura-aarch64-macos-no-render.tar.gz`, size: 39_946_987, sha256: "b3de912fbe7a890cf1e148d19f3e97133a6fe2f2df7f54e9619d9a92f482777f" },
  } as Record<RendererTarget, RendererAsset>,
});

/** This computer's target, or undefined (no build for it). */
export function rendererTarget(os: string = process.platform, arch: string = process.arch): RendererTarget | undefined {
  const o = os === "linux" ? "linux" : os === "darwin" ? "darwin" : undefined;
  const a = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : undefined;
  return o && a ? (`${o}-${a}` as RendererTarget) : undefined;
}
