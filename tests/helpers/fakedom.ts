// A tiny fake DOM for the public/lib.js unit tests (keyed #log updates, markdown, attachment lists; no browser).
// Stage 3.0b: moved out of unit.test.ts so every unit-*.test.ts file that renders imports the same one. Stateless.
export class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  constructor(public nodeName: string, public data = "") {}
  get children() { return this.childNodes.filter((c) => c.nodeName !== "#text"); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null; }
  insertBefore(n: FakeNode, ref: FakeNode | null) {
    n.remove();
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  appendChild(n: FakeNode) { return this.insertBefore(n, null); }
  append(...ns: (FakeNode | string)[]) { for (const n of ns) this.appendChild(typeof n === "string" ? new FakeNode("#text", n) : n); }
  replaceChildren(...ns: (FakeNode | string)[]) { for (const c of [...this.childNodes]) c.remove(); this.append(...ns); }
  remove() { if (this.parentNode) { this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; } }
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { if (this.nodeName === "#text") this.data = v; else this.replaceChildren(String(v)); }
}
export class FakeEl extends FakeNode {
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = "";
  [k: string]: any;
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener() {}
}
export const fakeDoc = {
  createElement: (t: string) => new FakeEl(t.toUpperCase()),
  createElementNS: (_ns: string, t: string) => new FakeEl(t),
  createTextNode: (s: string) => new FakeNode("#text", s),
  createDocumentFragment: () => new FakeEl("#fragment"),
};
/** Serializes a fake tree to compact HTML-like text for assertions (text escaped, so markup in text stays visible). */
export const ser = (n: FakeNode): string => {
  if (n.nodeName === "#text") return n.data.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const e = n as FakeEl;
  const attrs = Object.entries(e.attrs).map(([k, v]) => ` ${k}="${v}"`).join("") + (e.className ? ` class="${e.className}"` : "");
  return `<${e.nodeName.toLowerCase()}${attrs}>${e.childNodes.map(ser).join("")}</${e.nodeName.toLowerCase()}>`;
};

/** A localStorage / sessionStorage stand-in over a Map (Stage 5.4k: four UI test files kept a copy). */
export class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
}
