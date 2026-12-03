// Translations for the React parts (Stage 8.1d, D415; design 8.0 §3.7): public/i18n.js stays the dictionary and
// t(); a component calls useT() and re-renders when the language changes (no relocalize handler, no data-i18n).
import { useSyncExternalStore } from "react";
import { i18nApi } from "./globals.ts";

const subs = new Set<() => void>();
let hooked: object | null = null; // the PiaynI18n we registered with (a test may install a new one)

function hook(): void {
  const I = i18nApi();
  if (!I || hooked === I) return;
  hooked = I;
  // PiaynI18n keeps its listeners for the page's life: one listener here, fanned out to the components
  I.onChange(() => { for (const f of [...subs]) f(); });
}

function subscribe(f: () => void): () => void {
  hook();
  subs.add(f);
  return () => { subs.delete(f); };
}

const locale = (): string => i18nApi()?.locale() ?? "";

/** t(key, params) in the current language (the key itself when PiaynI18n is missing). */
export function t(key: string, params?: Record<string, unknown>): string {
  const I = i18nApi();
  return I ? I.t(key, params) : key;
}

/** t, re-rendering the component on a language switch. */
export function useT(): typeof t {
  useSyncExternalStore(subscribe, locale, locale);
  return t;
}

/** The current locale, re-rendering on a switch. */
export function useLocale(): string {
  return useSyncExternalStore(subscribe, locale, locale);
}
