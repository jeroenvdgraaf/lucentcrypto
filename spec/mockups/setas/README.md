# Mockup of the arrow ballot by mail (LucentSetas/1)

Mockup for `spec/SETAS.md`, made on 23 November 2026 as a Claude Design artifact
("Postal ballot mockup", https://claude.ai/artifact/2eTWx52xk9qq8vR2r8246C, private to its owner).
Saved here on 18 December 2026 so the work can be continued without the artifact.

| File | What |
|---|---|
| `Main.dc.html` | The ballot, A4 (candidates, arrows, perforations, boxes, code) |
| `Instructions.dc.html` | Instructions for the voter, A4 |
| `Envelopes.dc.html` | Return envelopes |
| `canvas.json` | Board layout and sizes of the Design project |
| `render.mjs` | Renders the pages without the Design runtime |
| `static/` | Rendered HTML and PNG of each page |
| `setas-mockup.pdf` | All three pages in one PDF |

**The source files** (`*.dc.html`) are the editable originals, in Claude Design's format: plain HTML with
`{{…}}` placeholders, `<sc-for>` loops, and a small script whose `renderVals()` computes the arrows
(the permutation `perm` and the column assignment of the arrows are at the top of the script in `Main.dc.html`).

**To continue:**
- in Claude Design: start a new Design and upload these four files (or ask Claude to rebuild the project from them);
- by hand: edit the `.dc.html` files and run `node render.mjs` to regenerate `static/` and the PDF
  (needs `puppeteer-core` and Chrome; the Inter font is used when installed locally).
