// A feature's lazy stylesheet (Stage 8.8w, D432). The build (src/web-build.ts cssSplit) puts the rules only a feature's
// lazy chunks draw in a file of its own (css-<f>-<hash>.css) when that feature's code calls loadCss("<f>") /
// withCss("<f>", …); the first stylesheet names it (`--piayn-css-<f>: "<place> <file>"` on :root). The loader links
// it (a <link>: no inline style, no Bun CSS runtime — CSP style-src 'self') and waits for its load before what it
// loads draws, so nothing shows without its rules:
//   settingsPane("ssh", () => withCss("ssh", import("./SshPane.tsx")));
//   const Body = lazy(() => chunk(withCss("push", import("./Body.tsx"))));
// The links go in the order of their place (the cascade order of the sources), after the first stylesheet. A file
// that fails to load (an old tab whose bundle the cache pruned) rejects: chunk() says "a new version" (D435).
// No build (unit tests) or rules all in the first file: nothing to wait for.

const loading = new Map<string, Promise<void>>();

/** Feature `f`'s lazy stylesheet: [its place, its file name], or undefined (its rules are in the first one). */
export function cssEntry(f: string): [number, string] | undefined {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return undefined;
  const m = /(\d+)\s+(css-[\w-]+\.css)/.exec(getComputedStyle(document.documentElement).getPropertyValue(`--piayn-css-${f}`));
  return m ? [Number(m[1]), m[2]!] : undefined;
}

/** Links feature `f`'s lazy stylesheet once; resolves when it has loaded (at once when there is none). */
export function loadCss(f: string): Promise<void> {
  const had = loading.get(f);
  if (had) return had;
  const e = cssEntry(f);
  if (!e) return Promise.resolve();
  const [place, name] = e;
  const p = new Promise<void>((done, fail) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `/assets/web/${name}`;
    link.setAttribute("data-css-place", String(place));
    link.onload = () => done();
    link.onerror = () => { loading.delete(f); link.remove(); fail(new Error(`a stylesheet did not load: ${name}`)); };
    const next = [...document.querySelectorAll<HTMLLinkElement>("link[data-css-place]")].find((l) => Number(l.getAttribute("data-css-place")) > place);
    if (next) next.before(link); else document.head.append(link);
  });
  loading.set(f, p);
  return p;
}

/** `p` (a lazy import) once feature `f`'s lazy stylesheet has loaded too. */
export function withCss<T>(f: string, p: Promise<T>): Promise<T> {
  return Promise.all([p, loadCss(f)]).then(([m]) => m);
}

/** Test only: forget the links made. */
export function resetCss(): void { loading.clear(); }
