// (Stage 8.9c, D439) The stylesheet as the browser parses it (happy-dom's CSSOM, in a test that has webEnv's document):
// which values a selector's property takes, at the top level or inside an @media block. For the checks that read the
// stylesheet's text between two marks before: a rule moved, reformatted or minified still reads the same.
import { cssSource } from "./source.ts";

let rules: any[] | undefined;
/** The stylesheet's top-level rules (parsed once per test file). */
function sheet(): any[] {
  if (!rules) {
    const s = document.createElement("style");
    s.textContent = cssSource();
    document.head.append(s);
    rules = [...(s.sheet as any).cssRules];
    s.remove();
  }
  return rules;
}
/**
 * The values `prop` takes in the rules whose selector is exactly `selector`: top-level ones when `media` is null, else
 * the ones inside an @media block whose condition is `media` ("(max-width: 599px)"), in stylesheet order.
 */
export function cssValues(media: string | null, selector: string, prop: string): string[] {
  const top = sheet();
  const pool = media === null ? top.filter((r) => r.selectorText !== undefined) : top.filter((r) => r.conditionText === media).flatMap((m) => [...m.cssRules]);
  return pool.filter((r) => r.selectorText === selector).map((r) => r.style.getPropertyValue(prop)).filter(Boolean);
}
