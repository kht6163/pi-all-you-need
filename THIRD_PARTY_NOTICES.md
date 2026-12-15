# Third-party notices

piayn is licensed under the MIT License (see [LICENSE](LICENSE)). It includes or adapts the third-party material
below.

## pi-pocket

Portions of this software are adapted from pi-pocket (https://github.com/TannerMidd/pi-pocket). Source files that
carry such code say "adapted from pi-pocket (MIT)" or similar in their comments; this includes the secret-masking
patterns in `src/mask.ts`, which come from pi-pocket's wiki material.

```
MIT License

Copyright (c) 2026 Tanner Middleton

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## @router-for-me/pi-cliproxyapi-provider

The models.dev price parser and model matcher in `src/prices.ts`, and the stream-drop retry pattern in
`src/models.ts`, are adapted from @router-for-me/pi-cliproxyapi-provider
(https://github.com/router-for-me/pi-cliproxyapi-provider).

```
MIT License

Copyright (c) 2026 Router-For.ME

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pi-mcp

The property-name check of MCP tool input schemas in `src/mcp/declarable.ts` is adapted from
`isMcpInputSchemaDeclarable` in @earendil-works/pi-mcp 1.9.0 (https://www.npmjs.com/package/@earendil-works/pi-mcp),
by Earendil Works, under the MIT License (the same text as the pi-pocket notice above).

## Archify (vendor/archify)

`vendor/archify` is a vendored copy of Archify (MIT). Its license is in [vendor/archify/LICENSE](vendor/archify/LICENSE)
and its own third-party notices, including the individual licenses of the bundled Simple Icons brand marks (for
example the Vue.js mark under CC BY-NC-SA 4.0), the JetBrains Mono font (SIL OFL 1.1) and Pele (MIT), are in
[vendor/archify/THIRD_PARTY_NOTICES.md](vendor/archify/THIRD_PARTY_NOTICES.md). piayn's changes to it are listed in
[vendor/archify/PIAYN.md](vendor/archify/PIAYN.md).

## oh-my-openagent (ideas only)

Some workflow, progress and subagent features take ideas from oh-my-openagent. No code from it is copied; its code is
under the Sustainable Use License (SUL-1.0).

### Obscura (`web_fetch`'s renderer, Stage 12.4i)

[Obscura](https://github.com/h4ckf0r0day/obscura) 0.2.9 (Apache-2.0) is not part of piayn and not distributed with it:
it is downloaded at the owner's request (Settings > Extensions > Web fetch > Install the renderer) from its GitHub
release, checked against a pinned sha256 (`src/webtools/obscura-pin.ts`), or is a copy the owner installed. piayn runs it
as a separate program and does not modify it.

## npm dependencies

Packages installed from npm at install time (for example pi-durable and pi-ai) are not part of this repository and are
used under their own licenses.

### Web page extraction (`web_fetch`, Stage 12.4g)

The `web_fetch` tool (`src/webtools/html.ts`) uses these npm packages, installed with piayn and not modified:

| Package | Version | License |
|---|---|---|
| `@mozilla/readability` | 0.6.0 | Apache-2.0 |
| `turndown` | 7.2.5 | MIT |
| `@joplin/turndown-plugin-gfm` | 1.0.71 | MIT |
| `linkedom` | 0.18.15 | ISC |
| `@mixmark-io/domino` (turndown's) | 2.3.0 | BSD-2-Clause AND MIT |
| `htmlparser2`, `dom-serializer`, `html-escaper` (linkedom's) | 10.1.0, 3.2.0, 3.0.3 | MIT |
| `css-select`, `css-what`, `domhandler`, `domutils`, `domelementtype`, `entities`, `nth-check` (linkedom's) | 7.0.0, 8.1.0, 6.0.1, 4.1.2, 2.3.0, 7.0.1, 3.0.1 | BSD-2-Clause |
| `boolbase`, `uhyphen` (linkedom's) | 2.0.0, 0.2.0 | ISC |
| `cssomnom` (linkedom's) | 0.1.12 | Apache-2.0 |

Mozilla Readability is Copyright (c) 2010 Arc90 Inc and contributors, licensed under the Apache License, Version 2.0;
cssomnom is licensed under the Apache License, Version 2.0. You may obtain a copy of the License at
http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND,
either express or implied. Neither package ships a NOTICE file. Each package's own license file is in its folder
under `node_modules`.

### PDF text (`web_fetch`, Stage 12.4j)

`web_fetch` reads a PDF's text (`src/webtools/pdf.ts`) with this npm package, installed with piayn and not modified.
It has no dependencies of its own; it bundles Mozilla's PDF.js and its decoders:

| Package / bundled part | Version | License |
|---|---|---|
| `unpdf` (Copyright (c) 2023-present Johann Schopplich) | 3.1.0 | MIT |
| PDF.js (Mozilla Foundation), bundled in `unpdf` | 6.5.438 | Apache-2.0 |
| PDF.js's JBIG2 decoder (PDFium Authors, Mozilla Foundation) | | BSD-3-Clause, Apache-2.0 |
| PDF.js's OpenJPEG decoder (Université catholique de Louvain and others, Mozilla Foundation) | | BSD-2-Clause |
| PDF.js's qcms (Mozilla Corporation, Marti Maria), Brotli (the Brotli Authors) | | MIT |

PDF.js is licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0) and ships no
NOTICE file. The license texts of every bundled part are in `node_modules/unpdf/dist/licenses/`.
