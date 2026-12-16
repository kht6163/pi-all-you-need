#!/usr/bin/env bash
set -euo pipefail
cat > src/slug.ts <<'TS'
/** A URL slug: lower case, words joined by "-", nothing but a-z, 0-9 and "-" (none at either end). */
export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
TS
