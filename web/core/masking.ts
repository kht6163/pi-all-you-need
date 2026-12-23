// The "secret-masking" switch as the page follows it (Stage 13.0k, D669): `rev`, one more each time the server says it
// changed (`event: masking`, web/features/transcript/earlier.ts maskingChanged). A text a part asked for by itself and
// keeps is as it was masked then: kept with its rev it is dropped once another is current.
import { createStore } from "zustand/vanilla";

export const masking = createStore<{ rev: number }>(() => ({ rev: 0 }));
export const maskRev = (): number => masking.getState().rev;

/** `ask`'s answer; asked again when the switch changed while it was on its way (that answer may be masked as before). */
export async function askMasked<T>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    const rev = maskRev(), r = await ask();
    if (rev === maskRev()) return r;
  }
}
