// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Lucent Votação NG: the election board (votacao-ng/core.mjs) and the Durable Object Eleicao (worker/votacao-ng.js),
// run on a stand-in for the Durable Objects runtime (tests/do_fake.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as N from "../votacao-ng/core.mjs";
import { Eleicao } from "../worker/votacao-ng.js";
import worker from "../worker/index.js";
import { namespace } from "./do_fake.mjs";

const G = N.G;
const RACES = [
  { race: "r1", q: "Presidente", kind: "simples", options: [{ id: "o1", label: "Ana" }, { id: "o2", label: "Bruno" }], writeIn: false },
  { race: "r2", q: "Conselho fiscal (ordene)", kind: "ordenada", options: [{ id: "o1", label: "Carla" }, { id: "o2", label: "Davi" }, { id: "o3", label: "Eva" }], writeIn: true },
];
const b64u = (b) => Buffer.from(b).toString("base64url");
let n = 0;
function setup({ voters = 4, fim, display = "nomes", races = RACES } = {}) {
  const ns = namespace(Eleicao, {}), env = { ELEICAO: ns, ASSETS: { fetch: async () => new Response("asset") } };
  const eid = b64u(N.randBytes(16)), m = N.hex(N.randBytes(32)), adm = N.deriveAdmin(m);
  const call = async (action, body, method = "POST") => {
    const r = await worker.fetch(new Request("https://lucentcrypto.org/api/votacao-ng/" + eid + "/" + action, method === "POST" ? { method, body: typeof body === "string" ? body : JSON.stringify(body) } : { method }), env);
    return { status: r.status, ...(await r.json()) };
  };
  const vs = Array.from({ length: voters }, (_, k) => ({ i: k + 1, s: adm.voterSecret(k + 1), name: "Eleitor " + (k + 1) }));
  for (const v of vs) v.f = N.fingerprint(v.s);
  return { ns, env, eid, adm, call, vs, create: () => call("criar", { title: "Eleição " + ++n, by: "Ana", display, th: adm.th, races, fim, voters: vs.map((v) => ({ i: v.i, f: v.f, name: v.name, priv: "x" })) }) };
}
const events = async (S) => (await S.call("eventos", null, "GET")).events;
// A voter's paper: [[race, choices], ...] → submissions with (ballot, r, c, proof)
function paper(S, st, v, list) {
  return list.map(([race, choices]) => {
    const P = G.params(S.eid, race, st.N), ballot = G.encodeBallot(S.eid, race, choices);
    return { race, ...G.buildBallot(P, v.f, ballot) };
  });
}

test("NG worker: full election, two races, skipped race, ranked ballot with write-in; tally verifies in JS and Python", async () => {
  const S = setup();
  assert.equal((await S.create()).status, 200);
  assert.equal((await S.call("votar", { s: S.vs[0].s, papel: [] })).status, 409, "not open yet");
  // list changes before opening
  assert.equal((await S.call("admin", { t: "x".repeat(64), acao: "abrir" })).status, 403, "wrong token");
  const extra = { i: 5, s: S.adm.voterSecret(5), name: "Eleitor 5" }; extra.f = N.fingerprint(extra.s);
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "incluir", voter: { i: 5, f: extra.f, name: extra.name, priv: "x" } })).status, 200);
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "excluir", i: 4 })).status, 200);
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "abrir" })).status, 200);
  assert.match((await S.call("admin", { t: S.adm.t, acao: "incluir", voter: { i: 6, f: "ab".repeat(16), priv: "x" } })).error, /antes da abertura/);
  let st = N.verifyBoard(await events(S));
  assert.ok(st.ok, st.problems.join("; "));
  assert.equal(st.N, 4); assert.equal(st.phase, "aberta");
  const [v1, v2, v3] = S.vs;
  assert.equal((await S.call("votar", { s: v1.s, papel: paper(S, st, v1, [["r1", [{ option: "o1" }]], ["r2", [{ option: "o2" }, { option: "o1" }]]]) })).status, 200);
  assert.equal((await S.call("votar", { s: v2.s, papel: paper(S, st, v2, [["r1", [{ option: "o1" }]]]) })).status, 200, "skips race 2");
  assert.equal((await S.call("votar", { s: v3.s, papel: paper(S, st, v3, [["r1", []], ["r2", [{ write_in: "Fábio Souza" }, { option: "o3" }]]]) })).status, 200, "blank + write-in");
  // refusals
  assert.equal((await S.call("votar", { s: v1.s, papel: paper(S, st, v1, [["r1", [{ option: "o2" }]]]) })).status, 409, "second paper");
  assert.equal((await S.call("votar", { s: S.vs[3].s, papel: paper(S, st, S.vs[3], [["r1", [{ option: "o2" }]]]) })).status, 403, "removed before opening");
  const x = paper(S, st, extra, [["r1", [{ option: "o2" }]]]);
  assert.match((await S.call("votar", { s: extra.s, papel: [{ ...x[0], r: G.sHex(G.sOf(x[0].r) + 1n) }] })).error, /prova/, "r does not match c");
  assert.match((await S.call("votar", { s: extra.s, papel: paper(S, st, v1, [["r1", [{ option: "o2" }]]]) })).error, /prova/, "proof made for another voter");
  assert.match((await S.call("votar", { s: extra.s, papel: paper(S, st, extra, [["r1", [{ option: "o1" }, { option: "o2" }]]]) })).error, /regras/, "two choices in a single-choice race");
  assert.match((await S.call("votar", { s: extra.s, papel: paper(S, st, extra, [["r1", [{ write_in: "Zé" }]]]) })).error, /regras/, "write-in not allowed");
  assert.equal((await S.call("votar", { s: extra.s, papel: [...x, ...x] })).status, 400, "same race twice");
  assert.equal((await S.call("votar", "{" + " ".repeat(600 * 1024) + "}")).status, 413, "body limit");
  // nothing secret on the public board before the tally, but the server keeps (ballot, r)
  let evs = await events(S);
  assert.ok(!JSON.stringify(evs).includes("choices"), "no ballot on the public board");
  const o = S.ns.objs.get(S.eid);
  assert.equal(o.ctx.storage.sql.exec("SELECT * FROM priv").toArray().length, 5);
  // close and tally
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "encerrar" })).status, 200);
  assert.equal(o.ctx.storage.sql.exec("SELECT * FROM priv").toArray().length, 0, "private table deleted after the tally");
  evs = await events(S);
  st = N.verifyBoard(evs);
  assert.ok(st.ok, st.problems.join("; "));
  assert.equal(st.phase, "apurada");
  const r1 = st.results.get("r1"), r2 = st.results.get("r2");
  assert.deepEqual([...r1.first], [["o1", 2], ["o2", 0]]); assert.equal(r1.blank, 1); assert.equal(r1.notVoted, 1);
  assert.deepEqual([...r2.first], [["o1", 0], ["o2", 1], ["o3", 0]]); assert.deepEqual([...r2.writeIns], [["Fábio Souza", 1]]); assert.equal(r2.ballots, 2);
  assert.match((await S.call("votar", { s: extra.s, papel: x })).error, /encerrada/);
  // the public transcript verifies in JS and with the Python verifier, and a tampered one does not
  const tr = N.transcriptOf(st);
  assert.ok(G.verifyElection(tr).ok);
  const dir = mkdtempSync(join(tmpdir(), "ng-")), good = join(dir, "ata.json"), bad = join(dir, "bad.json");
  writeFileSync(good, JSON.stringify({ format: N.VERSION, election: S.eid, events: evs, transcript: tr }));
  const t2 = structuredClone(tr); t2.races[0].tally.ballots[0] = G.encodeBallot(S.eid, "r1", [{ option: "o2" }]); t2.races[0].tally.ballots.sort(G.cmpUtf8);
  writeFileSync(bad, JSON.stringify({ transcript: t2 }));
  const py = (f) => spawnSync("python3", [new URL("../tools/ng_verify.py", import.meta.url).pathname, f], { encoding: "utf8" });
  assert.equal(py(good).status, 0, py(good).stdout + py(good).stderr);
  assert.equal(py(bad).status, 1);
  // a new instance on the same storage reads back the same verified board
  const again = S.ns.reload(S.eid);
  assert.equal(again.state.phase, "apurada"); assert.equal(again.events.length, evs.length);
});

test("NG worker: receipts check against the board, before and after the tally", async () => {
  const S = setup({ voters: 2 });
  await S.create(); await S.call("admin", { t: S.adm.t, acao: "abrir" });
  let st = N.verifyBoard(await events(S));
  const v = S.vs[0], p = paper(S, st, v, [["r1", [{ option: "o2" }]], ["r2", []]]);
  await S.call("votar", { s: v.s, papel: p });
  st = N.verifyBoard(await events(S));
  const rc = N.makeReceipt(st, v.f, p);
  assert.deepEqual(N.checkReceipt(st, rc), [{ race: "r1", codeOk: true, ballotOk: null }, { race: "r2", codeOk: true, ballotOk: null }]);
  await S.call("admin", { t: S.adm.t, acao: "encerrar" });
  st = N.verifyBoard(await events(S));
  assert.deepEqual(N.checkReceipt(st, rc).map((x) => [x.codeOk, x.ballotOk]), [[true, true], [true, true]]);
  const forged = structuredClone(rc); forged.races[0].ballot = G.encodeBallot(S.eid, "r1", [{ option: "o1" }]);
  assert.equal(N.checkReceipt(st, forged)[0].codeOk, false);
});

test("NG worker: planned closing time closes and tallies by alarm", async () => {
  const S = setup({ voters: 2, fim: Date.now() + 200 });
  await S.create(); await S.call("admin", { t: S.adm.t, acao: "abrir" });
  const o = S.ns.objs.get(S.eid);
  assert.ok(Math.abs(o.ctx.alarm - (Date.now() + 200)) < 1000, "alarm at the planned close");
  await new Promise((r) => setTimeout(r, 300));
  await o.obj.alarm();
  const st = N.verifyBoard(await events(S));
  assert.equal(st.phase, "apurada"); assert.ok(st.autoClosed); assert.ok(st.ok);
  assert.ok(o.ctx.alarm > Date.now() + 3600e3, "next alarm: deletion");
});

test("NG board: tampered events are caught (hash chain, a changed tally, a moved code)", async () => {
  const S = setup({ voters: 3 });
  await S.create(); await S.call("admin", { t: S.adm.t, acao: "abrir" });
  let st = N.verifyBoard(await events(S));
  for (const v of S.vs) await S.call("votar", { s: v.s, papel: paper(S, st, v, [["r1", [{ option: v.i === 1 ? "o2" : "o1" }]]]) });
  await S.call("admin", { t: S.adm.t, acao: "encerrar" });
  const evs = await events(S);
  assert.ok(N.verifyBoard(evs).ok);
  const rehash = (list) => { let h = N.ZERO_HASH; for (const e of list) { e.h = N.eventHash(h, e); h = e.h; } return list; };
  const edit = (f) => { const l = structuredClone(evs); f(l); return l; };
  assert.ok(!N.verifyBoard(edit((l) => { l[1].name = "Outro"; })).ok, "hash chain");
  const swapped = rehash(edit((l) => { const a = l.find((e) => e.type === "apurada"); a.races[0].ballots = a.races[0].ballots.map(() => G.encodeBallot(S.eid, "r1", [{ option: "o1" }])); }));
  const v = N.verifyBoard(swapped);
  assert.ok(!v.ok && /potência|power-sum/.test(v.problems.join(" ")), v.problems.join("; "));
  const moved = rehash(edit((l) => { const c = l.filter((e) => e.type === "cedula"); [c[0].f, c[1].f] = [c[1].f, c[0].f]; }));
  assert.ok(!N.verifyBoard(moved).ok, "codes moved between voters");
  const dropped = rehash(edit((l) => { const i = l.findIndex((e) => e.type === "cedula"); l.splice(i, 1); l.forEach((e, k) => { e.n = k + 1; }); }));
  assert.ok(!N.verifyBoard(dropped).ok, "a paper dropped from the board");
});

test("NG worker: creation rules (races, voters, limit) and the routes", async () => {
  const S = setup();
  const base = { title: "E", by: "Ana", th: S.adm.th, races: RACES, voters: [] };
  assert.match((await S.call("criar", { ...base, races: [] })).error, /Disputas/);
  assert.match((await S.call("criar", { ...base, races: [{ ...RACES[0], options: [{ id: "o1", label: "Ana" }] }] })).error, /Disputas/);
  assert.match((await S.call("criar", { ...base, races: [RACES[0], RACES[0]] })).error, /Disputas/);
  const many = Array.from({ length: 21 }, (_, k) => ({ i: k + 1, f: N.fingerprint(S.adm.voterSecret(k + 1)), priv: "x" }));
  assert.match((await S.call("criar", { ...base, voters: many })).error, /até 20 eleitores/);
  assert.match((await S.call("criar", { ...base, voters: many, liberacao: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AA" })).error, /liberação/);
  assert.equal((await S.call("criar", base)).status, 200);
  assert.equal((await S.call("criar", base)).status, 409, "exists");
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "abrir" })).status, 400, "no voters");
  const r = await worker.fetch(new Request("https://lucentcrypto.org/api/votacao-ng/curto/eventos"), S.env);
  assert.equal(r.status, 404);
  const r2 = await worker.fetch(new Request("https://lucentcrypto.org/api/votacao-ng/" + S.eid + "/eventos"), { ...S.env, ELEICAO: undefined });
  assert.equal(r2.status, 503);
});

test("NG worker: a race without blank votes needs a choice on every ballot paper", async () => {
  const races = [{ ...RACES[0], blank: false }, RACES[1]];
  const S = setup({ races });
  assert.equal((await S.create()).status, 200);
  assert.equal((await S.call("admin", { t: S.adm.t, acao: "abrir" })).status, 200);
  const st = N.verifyBoard(await events(S));
  const [v1, v2, v3] = S.vs;
  assert.match((await S.call("votar", { s: v1.s, papel: paper(S, st, v1, [["r2", [{ option: "o1" }]]]) })).error, /exige uma escolha/, "skipping r1 refused");
  assert.match((await S.call("votar", { s: v2.s, papel: paper(S, st, v2, [["r1", []]]) })).error, /regras/, "blank in r1 refused");
  assert.equal((await S.call("votar", { s: v3.s, papel: paper(S, st, v3, [["r1", [{ option: "o2" }]]]) })).status, 200, "a choice in r1, r2 skipped (blank allowed there)");
  assert.ok(N.verifyBoard(await events(S)).ok);
  assert.equal(N.checkRaces([{ ...RACES[0], blank: "no" }]), "voto em branco");
});
