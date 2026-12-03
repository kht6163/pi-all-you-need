// The classic scripts' globals the web code reads (Stage 8.1d, D415): public/i18n.js's PiaynI18n and the vanilla
// app's PiaynBridge shell (public/app.d/bridge.js). Read through these functions, never copied at import time (a test
// installs them after the module loaded; the e2e wraps window functions).

export type I18nApi = {
  t(key: string, params?: Record<string, unknown>): string;
  locale(): string;
  onChange(f: (locale: string) => void): void;
};

/** What app.js lends the React parts while both live (design 8.0 §4.3); the list shrinks wave by wave. */
export type Legacy = {
  /** app.js api(): JSON or a thrown Error ("unauthorized" after showing the login on a 401). */
  api?: (path: string, init?: RequestInit) => Promise<unknown>;
  /** app.js's back stack (lib layerStack). */
  backStack?: { open(key: string, close: () => void): void; close(key: string): Promise<void>; has(key: string): boolean };
  /** App.on of the vanilla hub (a hook's handler at an order). */
  on?: (hook: string, fn: (...a: any[]) => unknown, order: number) => void;
  [k: string]: unknown;
};

/** The object public/app.d/bridge.js makes before this bundle runs; web/core/bridge.ts fills the rest. */
export type BridgeShell = {
  ready: Promise<void>;
  resolve(): void;
  legacy: Legacy;
  [k: string]: unknown;
};

const w = () => globalThis as unknown as { PiaynI18n?: I18nApi; PiaynBridge?: BridgeShell };

export const i18nApi = (): I18nApi | undefined => w().PiaynI18n;
export const bridgeShell = (): BridgeShell | undefined => w().PiaynBridge;
export const legacy = (): Legacy => bridgeShell()?.legacy ?? {};
