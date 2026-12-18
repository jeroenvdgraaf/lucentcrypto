// Renders the Claude Design source files (*.dc.html) of the postal-ballot mockup as plain HTML and PDF,
// without the Design runtime: runs each file's Component.renderVals(), expands <sc-for> and {{...}}.
// Usage: node render.mjs   (needs puppeteer-core and Chrome; writes static/*.html and setas-mockup.pdf)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const here = new URL(".", import.meta.url).pathname;
const get = (o, path) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
function render(file) {
  const src = readFileSync(here + file, "utf8");
  const m = src.match(/<script type="text\/x-dc" data-dc-script data-props='([^']*)'>([\s\S]*?)<\/script>/);
  const props = {};
  for (const [k, v] of Object.entries(JSON.parse(m[1]))) if (!k.startsWith("$")) props[k] = v.default;
  class DCLogic { constructor() { this.props = props; } }
  const Component = new Function("DCLogic", m[2] + "\nreturn Component;")(DCLogic);
  const c = new Component(); const vals = c.renderVals ? c.renderVals() : { ...props };
  let body = src.slice(src.indexOf("<x-dc>") + 6, src.indexOf("</x-dc>"));
  const head = (body.match(/<helmet>([\s\S]*?)<\/helmet>/) || [, ""])[1];
  body = body.replace(/<helmet>[\s\S]*?<\/helmet>/, "");
  body = body.replace(/<sc-for list="\{\{(\w+)\}\}" as="(\w+)"[^>]*>([\s\S]*?)<\/sc-for>/g, (_, list, as, inner) =>
    vals[list].map((item) => inner.replace(/\{\{([\w.]+)\}\}/g, (__, p) => (p.startsWith(as + ".") ? get({ [as]: item }, p) : `{{${p}}}`))).join(""));
  body = body.replace(/\{\{([\w.]+)\}\}/g, (_, p) => get(vals, p));
  const title = (src.match(/<title>([^<]*)<\/title>/) || [, file])[1];
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
}
const canvas = JSON.parse(readFileSync(here + "canvas.json", "utf8"));
mkdirSync(here + "static", { recursive: true });
const puppeteer = createRequire("/opt/npm-tools/node_modules/x.js")("puppeteer-core");
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const p = await b.newPage();
const pdfs = [];
for (const f of canvas.order) {
  const html = render(f); const out = f.replace(".dc.html", ".html");
  writeFileSync(here + "static/" + out, html);
  const { w, h } = canvas.boards[f];
  await p.setViewport({ width: w, height: h });
  await p.goto("file://" + here + "static/" + out, { waitUntil: "load" });
  await p.screenshot({ path: here + "static/" + out.replace(".html", ".png") });
  pdfs.push(await p.pdf({ width: w + "px", height: h + "px", printBackground: true, pageRanges: "1" }));
}
await b.close();
const { PDFDocument } = await import("/opt/npm-tools/node_modules/pdf-lib/cjs/index.js").catch(() => ({}));
if (PDFDocument) {
  const doc = await PDFDocument.create();
  for (const bytes of pdfs) { const src = await PDFDocument.load(bytes); (await doc.copyPages(src, [0])).forEach((pg) => doc.addPage(pg)); }
  writeFileSync(here + "setas-mockup.pdf", await doc.save());
} else pdfs.forEach((bytes, i) => writeFileSync(here + `static/page${i + 1}.pdf`, bytes));
console.log("done", canvas.order.length, PDFDocument ? "setas-mockup.pdf" : "static/page*.pdf");
