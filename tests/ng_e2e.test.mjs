// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Lucent Votação NG, end to end in a real browser (optional: skipped without puppeteer-core and Chrome).
// A full election with 2 races and 4 voters: setup, links, voting, close, tally, public verification
// in the page and with tools/ng_verify.py, and a tampered board that the page and the verifier reject.
//   PUPPETEER_DIR=<node_modules with puppeteer-core>  (default /opt/npm-tools/node_modules)
//   CHROME=/usr/bin/google-chrome
//   NG_BASE=http://127.0.0.1:8787   use a running server (e.g. wrangler dev) instead of tests/tools/ng_server.mjs
//   NG_SHOTS=/tmp/ngshots           save screenshots (desktop 1280 and phone 390 wide)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as N from "../votacao-ng/core.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME || "/usr/bin/google-chrome";
let puppeteer = null;
try { puppeteer = createRequire(join(process.env.PUPPETEER_DIR || "/opt/npm-tools/node_modules", "x.js"))("puppeteer-core"); } catch { /* opcional */ }
const skip = (!puppeteer || !existsSync(CHROME)) && "puppeteer-core ou Chrome ausente";
const SHOTS = process.env.NG_SHOTS || null;
const log = process.env.NG_DEBUG ? (...a) => console.error("[e2e]", ...a) : () => {};
// (no isMobile: changing it makes puppeteer reload the page, which would lose what was typed)
const DESK = { width: 1280, height: 900 }, PHONE = { width: 390, height: 844, deviceScaleFactor: 2 };

let server = null, base = process.env.NG_BASE || null, browser = null;
before(async () => {
  if (skip) return;
  if (!base) {
    const dist = mkdtempSync(join(tmpdir(), "ngdist-"));
    execFileSync(join(ROOT, "build.sh"), [dist], { stdio: "ignore" });
    server = await (await import("./tools/ng_server.mjs")).start({ dist });
    base = server.url;
  }
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--lang=pt-BR"], protocolTimeout: 30000 });
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
after(async () => { await browser?.close(); await server?.close(); });

async function page(view = DESK, ctx = browser) {
  const p = await ctx.newPage();
  await p.setViewport(view);
  p.errors = []; p.on("pageerror", (e) => p.errors.push(e.message));
  if (process.env.NG_DEBUG) p.on("console", (m) => console.error("[console]", m.text()));
  return p;
}
const visible = (p, sel, timeout = 20000) => p.waitForSelector(sel, { visible: true, timeout });
const textOf = (p, sel) => p.$eval(sel, (e) => e.textContent);
const waitText = async (p, sel, re, timeout = 20000) => {
  try { await p.waitForFunction((s, src) => new RegExp(src).test(document.querySelector(s)?.textContent || ""), { timeout, polling: 200 }, sel, re.source); }
  catch (e) { throw new Error(sel + " never matched " + re + "; it shows: " + (await p.$eval(sel, (x) => x.textContent).catch(() => "(nothing)")).slice(0, 300) + " / fatal: " + (await p.$eval("#fatal", (x) => x.textContent).catch(() => "")) + " / errors: " + p.errors.join("; ")); }
};
// Clicks wait for animation frames, which background tabs do not get: bring the page to front first.
const clickText = async (p, sel, re) => {
  await p.bringToFront();
  const hs = await p.$$(sel);
  for (const h of hs) if (re.test(await h.evaluate((e) => e.textContent)) && await h.evaluate((e) => !!e.offsetParent)) { await h.click(); return; }
  throw new Error("nada clicável: " + sel + " " + re);
};
async function shot(p, name) {
  if (!SHOTS) return;
  await p.bringToFront();
  await p.evaluate(() => window.scrollTo(0, 0)); // the phone preview is sticky: capture from the top
  const vp = p.viewport();
  for (const [tag, v] of [["desktop", DESK], ["phone", PHONE]]) {
    await p.setViewport(v); await new Promise((r) => setTimeout(r, 250));
    await p.screenshot({ path: join(SHOTS, name + "-" + tag + ".png"), fullPage: true });
  }
  await p.setViewport(vp);
}
async function vote(link, picks, shotName) {
  const p = await page(PHONE);
  await p.goto(link); await visible(p, "#vReview");
  for (const [race, what] of picks) {
    const scope = `#vCurrent .race[data-r="${race}"]`;
    for (const w of what) {
      if (w === "branco") await p.click(`${scope} [data-blank]`);
      else if (w === "pular") await p.click(`${scope} [data-skip]`);
      else if (w.startsWith("+")) { await p.type(`${scope} [data-wiin]`, w.slice(1)); await p.click(`${scope} [data-wiadd]`); }
      else await clickText(p, `${scope} [data-opt]`, new RegExp(w));
    }
  }
  if (shotName) await shot(p, shotName + "-ballot");
  await p.click("#vReview"); await visible(p, "#vSend");
  await p.click("#vSend");
  await visible(p, "#vReceipt", 30000);
  if (shotName) await shot(p, shotName + "-receipt");
  assert.deepEqual(p.errors, []);
  return p;
}

test("NG e2e: election with 2 races and 4 voters, from setup to verified tally; a tampered board fails", { skip, timeout: 240000 }, async () => {
  // ---- organizer: setup, step by step (Gabriel's admin flow), with the live phone preview
  const org = await page(DESK);
  await org.goto(base + "/votacao-ng/"); await visible(org, "#cStart");
  await shot(org, "b0-inicio");
  await org.click("#cStart"); await visible(org, "#cWizard");
  const phone = () => textOf(org, "#ngPhone");
  // step 1: election and organizer; validation stops an empty organizer name
  await org.$eval("#cTitle", (e) => { e.value = ""; }); await org.type("#cTitle", "Eleição da diretoria 2027");
  await org.$eval("#cBy", (e) => { e.value = ""; });
  await org.click("#cNext"); await waitText(org, "#cErr", /Digite o seu nome/);
  assert.match(await textOf(org, "#cStepTitle"), /Configuração da eleição/);
  await org.type("#cBy", "Marta Diniz");
  assert.match(await phone(), /Eleição da diretoria 2027/);
  await shot(org, "b1-passo1-eleicao");
  await org.click("#cNext"); await waitText(org, "#cStepTitle", /Disputas/);
  // step 2: races; an empty option is refused
  const race = (k) => `#cRaces .wz-race:nth-child(${k})`;
  await org.type(race(1) + " input[data-k=q]", "Presidente");
  await org.type(race(1) + ' [data-opt="0"]', "Ana Lima");
  await org.click("#cNext"); await waitText(org, "#cErr", /disputa 1/);
  await org.type(race(1) + ' [data-opt="1"]', "Bruno Reis");
  await org.click("#cRaceAdd");
  await org.type(race(2) + " input[data-k=q]", "Conselho fiscal");
  await org.type(race(2) + ' [data-opt="0"]', "Carla Souza");
  await org.type(race(2) + ' [data-opt="1"]', "Davi Rocha");
  await org.click(race(2) + " .wz-addopt");
  await org.type(race(2) + ' [data-opt="2"]', "Eva Pires");
  await org.click(race(2) + " input[data-k=ranked]");
  await org.click(race(2) + " input[data-k=writeIn]");
  assert.match(await phone(), /Presidente.*Ana Lima.*Bruno Reis.*Conselho fiscal.*Toque nos nomes na ordem/s);
  assert.equal((await org.$$("#ngPhone [data-wiin]")).length, 1, "write-in field in the preview");
  await shot(org, "b2-passo2-disputas");
  await org.click("#cNext"); await waitText(org, "#cStepTitle", /Eleitores/);
  // step 3: voters
  const names = ["Joana Prado", "Lucas Melo", "Rita Alves", "Tiago Nunes"];
  await org.click("#cAdd");
  const rows = await org.$$("#cRows tr");
  for (const [k, r] of rows.entries()) { const [n, c] = await r.$$("input"); await n.type(names[k]); await c.type(k % 2 ? "nome" + k + "@exemplo.org" : "(31) 9888" + k + "-000" + k); }
  assert.match(await phone(), /Olá, Joana Prado/); assert.match(await phone(), /0 de 4 votaram/);
  await shot(org, "b3-passo3-eleitores");
  await org.click("#cNext"); await waitText(org, "#cStepTitle", /Opções avançadas/);
  // step 4: settings (closing time left off; switching it on without a time is refused)
  await org.click("#cFimOn"); await org.click("#cNext"); await waitText(org, "#cErr", /encerramento no futuro/);
  await org.click("#cFimOn");
  await shot(org, "b4-passo4-ajustes");
  await org.click("#cNext"); await waitText(org, "#cStepTitle", /Revisão/);
  const rev = await textOf(org, "#cReview");
  assert.match(rev, /Eleição da diretoria 2027/); assert.match(rev, /Marta Diniz/); assert.match(rev, /4 eleitores/);
  assert.match(rev, /Conselho fiscal: Carla Souza, Davi Rocha, Eva Pires, ou outro nome \(por ordem de preferência\)/);
  await shot(org, "b5-passo5-revisao");
  // the preview of each race is exactly the voter's ballot (checked again on the voter's page below)
  const previewRaces = await org.$$eval("#ngPhone .race", (l) => l.map((x) => x.outerHTML));
  // creating sets the hash, and the page reloads into the organizer view
  await Promise.all([org.waitForNavigation({ timeout: 20000 }).catch(() => {}), org.click("#cGo")]);
  await org.waitForFunction(() => !document.getElementById("aBackup").hidden || !document.getElementById("cErr").hidden, { timeout: 20000 });
  assert.equal(await org.$eval("#cErr", (e) => e.hidden ? "" : e.textContent), "", "creation error"); log("created");
  await visible(org, "#aBackup");
  await clickText(org, "#aBackupBtns button", /Copiar link/);
  log("copied"); await visible(org, "#aMain"); log("main");
  const H = new URLSearchParams(new URL(org.url()).hash.slice(1)), eid = H.get("e"), adm = N.deriveAdmin(H.get("a"));
  assert.match(eid, N.EID);
  await waitText(org, "#aCheck", /conferido/); log("checked");
  assert.equal((await org.$$("#aVoters .voter")).length, 4);
  // the links on the page are the derived ones
  const links = names.map((_, k) => base + "/votacao-ng/#e=" + eid + "&v=" + adm.voterSecret(k + 1));
  // ---- a voter before opening
  const early = await page(PHONE); await early.goto(links[0]);
  await waitText(early, "#vCurrent", /ainda não abriu/); log("early");
  // ---- open
  await clickText(org, "#aPhase button", /Abrir a votação/);
  await clickText(org, "#aPhase button", /Confirmar/);
  await waitText(org, "#aPhase", /Votação aberta/); log("opened");
  await shot(org, "2-organizer-open");
  await waitText(early, "#vCurrent", /Sua cédula/, 20000); await early.close();
  // ---- voting (voter 4 does not vote)
  const fresh = await page(PHONE); await fresh.goto(links[3]); await visible(fresh, "#vReview");
  assert.deepEqual(await fresh.$$eval("#vCurrent .race", (l) => l.map((x) => x.outerHTML)), previewRaces, "the organizer's preview is the voter's ballot");
  await fresh.close();
  const v1 = await vote(links[0], [["r1", ["Ana Lima"]], ["r2", ["Davi", "Carla"]]], "3-voter");
  await vote(links[1], [["r1", ["Bruno"]], ["r2", ["pular"]]]);
  await vote(links[2], [["r1", ["branco"]], ["r2", ["+Fábio Gomes", "Eva"]]]);
  assert.match(await textOf(v1, "#vReceipt"), /✓ código no quadro/);
  // ---- close and tally
  await org.bringToFront(); await org.reload(); await waitText(org, "#aPhase", /3 de 4 votaram/);
  await clickText(org, "#aPhase button", /Encerrar e apurar/);
  await clickText(org, "#aPhase button", /Confirmar/);
  await waitText(org, "#aPhase", /Eleição apurada/);
  await visible(org, "#aResults");
  // ---- public board: verified in the page (Web Worker), results
  const bd = await page(DESK);
  const dl = mkdtempSync(join(tmpdir(), "ngata-"));
  await (await bd.createCDPSession()).send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl });
  await bd.goto(base + "/votacao-ng/#e=" + eid);
  await waitText(bd, "#bCheck", /exatamente as cédulas recebidas/);
  assert.match(await bd.$eval("#bCheck", (e) => e.className), /ok/);
  const res = await textOf(bd, "#bResults");
  assert.match(res, /Ana Lima1/); assert.match(res, /Bruno Reis1/); assert.match(res, /Em branco1/);
  assert.match(res, /Davi Rocha1/); assert.match(res, /«Fábio Gomes» \(outro nome\)1/);
  await bd.$$eval("#bResults details", (ds) => ds.forEach((d) => { d.open = true; }));
  assert.match(await textOf(bd, "#bResults"), /Davi Rocha › Carla Souza/);
  await shot(bd, "4-board-after-tally");
  // download the ata and check it with the Python verifier
  await bd.click("#bAta");
  for (let i = 0; i < 50 && !readdirSync(dl).some((f) => f.endsWith(".json")); i++) await new Promise((r) => setTimeout(r, 100));
  const ata = join(dl, readdirSync(dl).find((f) => f.endsWith(".json")));
  const py = (...a) => spawnSync("python3", [join(ROOT, "tools/ng_verify.py"), ...a], { encoding: "utf8" });
  let r = py(ata); assert.equal(r.status, 0, r.stdout + r.stderr);
  // ---- the voter's receipt: the page shows both checks, and the downloaded receipt verifies in Python
  await v1.bringToFront(); await v1.reload(); await waitText(v1, "#vReceipt", /✓ cédula na lista apurada/);
  const rcFile = join(dl, "rc.json");
  writeFileSync(rcFile, JSON.stringify(await v1.evaluate((e) => Object.entries(JSON.parse(localStorage.getItem("lucent-votacao-ng"))).find(([k]) => k.startsWith("rc:" + e))[1], eid)));
  r = py(ata, "--receipt", rcFile); assert.equal(r.status, 0, r.stdout + r.stderr);
  // ---- tampered board: one published ballot changed, chain re-hashed; the page and the verifier reject it
  const evs = JSON.parse(readFileSync(ata, "utf8")).events;
  const t = structuredClone(evs), ap = t.find((e) => e.type === "apurada");
  const i = ap.races[0].ballots.findIndex((b) => b.includes('"o2"'));
  ap.races[0].ballots[i] = N.G.encodeBallot(eid, "r1", [{ option: "o1" }]); ap.races[0].ballots.sort(N.G.cmpUtf8);
  let h = N.ZERO_HASH; for (const e of t) { e.h = N.eventHash(h, e); h = e.h; }
  // a fresh profile: this device has not seen the honest board (otherwise the page reports that the history changed)
  const bad = await page(DESK, await browser.createBrowserContext());
  // the page's fetch of the event list returns the tampered list (request interception would also hold the Web Worker's scripts)
  await bad.evaluateOnNewDocument((body) => {
    const orig = window.fetch;
    window.fetch = (u, o) => String(u).includes("/eventos") ? Promise.resolve(new Response(String(u).includes("desde=0") ? body : JSON.stringify({ events: [] }), { headers: { "content-type": "application/json" } })) : orig(u, o);
  }, JSON.stringify({ events: t, deleteAt: Date.now() + 864e5 }));
  await bad.goto(base + "/votacao-ng/#e=" + eid);
  await waitText(bad, "#bCheck", /não confere/);
  await waitText(bad, "#bNow", /Não confere/);  // the headline must say the result fails, not "Apurando…"
  assert.match(await textOf(bad, "#bCheck"), /power-sum|potência/);
  await shot(bad, "5-board-tampered");
  const tr = N.verifyBoard(evs); const badTr = structuredClone(N.transcriptOf(tr));
  badTr.races[0].tally.ballots = ap.races[0].ballots;
  writeFileSync(join(dl, "bad.json"), JSON.stringify(badTr));
  r = py(join(dl, "bad.json")); assert.equal(r.status, 1, r.stdout);
  for (const p of [org, bd, v1]) assert.deepEqual(p.errors, [], "page errors");
});
