/**
 * Tool parameter schemas (Stage 4.7j): the few `Type.*` builders piayn's tools use, as plain JSON Schema. pi-ai 1.5 no
 * longer exports TypeBox's `Type` (tool schemas are any JSON Schema, checked by @earendil-works/pi-schema); these build
 * the same JSON TypeBox 1.x built (key order included: `type`, `required`, `properties`, then the options), so what the
 * model is offered does not change. `Optional` marks a property for its object's `required` list through a WeakSet
 * (no key on the schema). Values are typed loosely (`any`): handlers read their arguments defensively.
 */
type Schema = Record<string, any>;
type Opts = Record<string, unknown>;

const optional = new WeakSet<object>();

export const Type = {
  String: (opts: Opts = {}): Schema => ({ type: "string", ...opts }),
  Number: (opts: Opts = {}): Schema => ({ type: "number", ...opts }),
  Integer: (opts: Opts = {}): Schema => ({ type: "integer", ...opts }),
  Boolean: (opts: Opts = {}): Schema => ({ type: "boolean", ...opts }),
  Literal: (value: string | number | boolean, opts: Opts = {}): Schema => ({ type: typeof value, const: value, ...opts }),
  Union: (anyOf: readonly Schema[], opts: Opts = {}): Schema => ({ anyOf: [...anyOf], ...opts }),
  Array: (items: Schema, opts: Opts = {}): Schema => ({ type: "array", items, ...opts }),
  Optional: (schema: Schema): Schema => { const s = { ...schema }; optional.add(s); return s; },
  Object: (properties: Record<string, Schema>, opts: Opts = {}): Schema => {
    const required = Object.keys(properties).filter((k) => !optional.has(properties[k]!));
    return { type: "object", ...(required.length ? { required } : {}), properties: { ...properties }, ...opts };
  },
};
