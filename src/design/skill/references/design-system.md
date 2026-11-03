# The project's design system

A project can keep its design system in `.pi/design/` of the project folder (pi-pocket's place, so a system made
there works here). Read it before you design; designs then use its CSS variables instead of their own colors and sizes.

## Read it

`design({action: "system"})` checks the files and answers with the modes, the tokens as CSS variables with their values
per mode, and every error (a token with an error is left out of the CSS). Read `.pi/design/guidelines.md` too when it
is there.

## Use it in a design

Put `<link rel="stylesheet" href="ds/tokens.css">` in the page's `<head>` and use the variables:
`background: var(--color-bg-surface); padding: var(--space-4);`. When you save, the tool puts the compiled CSS in place
of the link, so the version stays self-contained. The check then also lists the colors the page shows that are none of the system's
("not a system color: …"): use the system's variables for them, or say why the page needs another color. A mode is `data-theme="<mode>"` on `<html>` (a mode named `dark` also
follows the device's dark setting while no `data-theme` is set). Do not copy a token's value into the page: use its
variable, so a change of the system changes the design.

## Files

- `tokens.json` — the default mode, in W3C Design Tokens (DTCG) format: nested groups; a token is an object with
  `$value`; `$type` on the token or on a group above it; `$description`; a value can be a reference to another token,
  `"{color.blue.500}"` (the whole value). The variable's name is the path joined by `-`: `color.bg.surface` is
  `--color-bg-surface`.
- `tokens.<mode>.json` — another mode (`dark`, `high-contrast`, a brand): only the tokens whose value differs, each one
  already in `tokens.json` with the same type. At most 8 modes.
- `guidelines.md` — how to use the system, in words.

Types and values:

| `$type` | `$value` |
| --- | --- |
| `color` | `#1a73e8`, `#1a73e8cc`, `rgb()`, `hsl()`, `oklch()`, `lab()`, `color()`, a color name |
| `dimension` | `16px`, `1.5rem`, `50%`, or `{ "value": 16, "unit": "px" }` |
| `number` | `1.5` |
| `fontFamily` | `"Inter"` or `["Inter", "system-ui", "sans-serif"]` |
| `fontWeight` | `400`, `"bold"` |
| `duration` | `"200ms"` or `{ "value": 200, "unit": "ms" }` |
| `cubicBezier` | `[0.2, 0, 0, 1]` or `"ease-out"` |
| `shadow` | `{ "color": "#0003", "offsetX": "0", "offsetY": "2px", "blur": "8px", "spread": "0" }` or a list of layers |
| `strokeStyle` | `"solid"`, `"dashed"`, `"dotted"`, … |
| `border` | `{ "width": "1px", "style": "solid", "color": "{color.border.subtle}" }` (style optional) |
| `transition` | `{ "duration": "200ms", "timingFunction": [0.2, 0, 0, 1], "delay": "0ms" }` (timingFunction, delay optional) |
| `gradient` | `[{ "color": "{color.blue.500}", "position": 0 }, { "color": "#7c3aed", "position": 1 }]` (2–12 stops, drawn left to right), or `"linear-gradient(135deg, #1a73e8 0%, #7c3aed 100%)"` |
| `typography` | `{ "fontFamily": "{font.body}", "fontSize": "16px", "fontWeight": 600, "lineHeight": 1.5, "letterSpacing": "0.01em" }` (weight, line height, letter spacing optional) |

A member of a composite (`border`, `transition`, `gradient`, `typography`, `shadow`) is a value of its type or a
reference to a token of that type (`"{color.border.subtle}"`). Its variable holds the CSS shorthand: `border:
var(--border-subtle)`, `transition: opacity var(--motion-fade)`, `background-image: var(--gradient-brand)`, `font:
var(--type-body)`; a typography token also has a variable per part (`--type-body-font-size`, `-line-height`,
`-letter-spacing`, …; `font` does not set the letter spacing). Other types are left out with a warning. Values that
would load anything (`url()`, `image-set()`, `var()` inside a gradient's CSS) or break the CSS are errors.

Tiers that work well: primitives (`color.blue.500`, `space.4`), roles that refer to them (`color.bg.surface`,
`color.text.default`, `color.border.subtle`), and component tokens that refer to roles (`button.bg`). A mode then
changes the roles, and everything built on them follows.

Contrast: a color token can declare the color it sits on; every mode is checked.

```json
{
  "color": {
    "$type": "color",
    "blue": { "500": { "$value": "#1a73e8" } },
    "bg": { "surface": { "$value": "#ffffff" } },
    "text": {
      "default": {
        "$value": "#1f2328",
        "$extensions": { "piayn": { "contrast": { "on": "{color.bg.surface}", "min": 4.5 } } }
      }
    }
  },
  "space": { "$type": "dimension", "2": { "$value": "8px" }, "4": { "$value": "16px" } }
}
```

`"exempt": "disabled"` (or `"decorative"`) marks a pair that may stay below its minimum.

## Make or change one

Write the files with your file tools (they belong to the project), then call `design({action: "system"})` until it
reports no errors. When the project has styles but no system, start the system from them: the colors, type sizes,
spacing and radii its CSS already uses, as primitives and roles.

`design({action: "scan"})` does the first part for you: it reads the project's `.css`, `.scss`, `.less` files and the
`<style>` blocks of `.html`, `.vue`, `.svelte` (not `node_modules`, build output or hidden folders; a
`tailwind.config.js` is only noted, Tailwind v4 `@theme` variables are read) and answers with what it found (custom
properties and their dark values, the most used literal colors, fonts and sizes with file:line) and a draft
`tokens.json` (and `tokens.dark.json`) that already passes action system. A Figma `.fig` file in the project is read
too: its variables (with their modes and aliases) and its text, effect and paint styles come first, under their Figma
names (`Colors/Brand/Primary` is `color.brand.primary`); its layers and images are not imported. It writes nothing. Then:

1. Show the user the draft in short: what it took, the modes, what was left out, and the names you would change
   (suggested tokens have neutral names such as `color.c1`, `space.1`: name them by their role).
2. Only when they agree, write the files with your file tools (keep the project's variable names: `--color-bg`
   becomes `color.bg`, so its CSS variable stays `--color-bg`).
3. Call `design({action: "system"})` and fix what it reports.

When a system already exists, scan only to compare, and change the system only when the user asks. When the code
changed, `design({action: "resync"})` compares a new scan with the system: what it would add (tokens the code defines
and the system lacks), the values that differ and the tokens the code no longer defines. It writes nothing: tell the
user, who adds the new tokens with Resync in the System view, or add them with your file tools once they agree. Never
overwrite the system's values or remove its tokens because the code differs.
