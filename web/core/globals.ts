// The classic scripts' globals the web code reads (Stage 8.1d, D415): PiaynI18n (web/core/i18n.ts, made by lib.js since Stage 8.8n) and the vanilla
// PiaynBridge (web/core/bridge.ts install). Read through these functions, never copied at import time (a test
// installs them after the module loaded; the e2e wraps window functions).

export type I18nApi = {
  t(key: string, params?: Record<string, unknown>): string;
  locale(): string;
  onChange(f: (locale: string) => void): void;
  /** (Stage 8.2e) A date in the page's language (Intl.DateTimeFormat options). */
  dateTime?(d: Date, opts?: Intl.DateTimeFormatOptions): string;
  /** (Stage 8.8n) The rest of the active language's dictionary: true once it is here. */
  rest?(): Promise<boolean>;
};

/** window.PiaynBridge: web/core/bridge.ts install() makes it ({ islands, provided, ... }). */
export type BridgeShell = {
  [k: string]: unknown;
};

const w = () => globalThis as unknown as { PiaynI18n?: I18nApi; PiaynBridge?: BridgeShell };

export const i18nApi = (): I18nApi | undefined => w().PiaynI18n;
// (Stage 8.8v, D433) pageLib, which read the page's whole web/lib object, is gone: a part imports the names it reads from their
// web/lib module (tests/web-lib-imports.test.ts).
/** A request that met a sign-out (app.js loggedOut): api's 401, with no code (the login form shows; nothing else is said). */
export const loggedOut = (err: unknown): boolean => err instanceof Error && err.message === "unauthorized" && !(err as { code?: string }).code;
/** A failed request's code and params (app.js's api puts them on the Error). */
export type ApiError = Error & { code?: string; params?: Record<string, unknown> };
