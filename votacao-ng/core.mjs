// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
//
// Lucent Votação NG (spec/VOTACAO-NG.md, section 12): the election board, without DOM and without network.
// Used by the page (votacao-ng/index.html), the Worker (worker/votacao-ng.js) and the tests.
//
// An election: a title, races fixed at creation, a voter list that the organizer edits until voting opens,
// then one ballot paper per voter (one NG ballot per race the voter votes in), closing and tally.
// The cryptography is in ./ng.mjs; the generic helpers (canonical JSON, hash chain, codes, release
// codes) come from the current demo's module, unchanged.
import * as G from "./ng.mjs";
import { sha256, hmac } from "../votacao/vendor/noble.mjs";
import { canon, eventHash, ZERO_HASH, code40, readCode40, checkRelease, deletionTime, FREE_LIMIT, MAX_LIMIT, MAX_TEXT, hex, unhex, randBytes, sha256hex } from "../votacao/core.mjs";
export { G, canon, eventHash, ZERO_HASH, code40, readCode40, checkRelease, deletionTime, FREE_LIMIT, MAX_LIMIT, MAX_TEXT, hex, unhex, randBytes, sha256hex };

export const VERSION = G.VERSION;
export const MAX_RACES = 10, MAX_OPTIONS = 20, MAX_QUESTION = 300, KINDS = ["simples", "ordenada"];
const te = new TextEncoder();
const lab = (s) => te.encode(VERSION + "/" + s);
const textOk = (s, max) => typeof s === "string" && s.trim() === s && s.length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(s) && te.encode(s).length <= max;
export const EID = /^[A-Za-z0-9_-]{22}$/;

// ---- the organizer's secret m (32 bytes) gives everything, as in LucentVote/1 but with NG labels
export function deriveAdmin(mHex) {
  const m = unhex(mHex);
  const t = hex(hmac(sha256, m, lab("controle")));
  return {
    t, th: sha256hex(t),
    kr: hmac(sha256, m, lab("rol")),
    voterSecret: (i) => hex(hmac(sha256, m, lab("eleitor/" + i)).subarray(0, 16)),
  };
}
// Voter id on the board: f = first 16 bytes of SHA-256(VERSION + "/eleitor" ‖ s), hex.
export const fingerprint = (sHex) => hex(sha256(new Uint8Array([...lab("eleitor"), ...unhex(sHex)]))).slice(0, 32);
export const voterCode = (f) => code40(unhex(f));
// Short code of a check code, for people: the first 40 bits of its x coordinate
// (the encoding minus its 02/03 prefix byte, which would make every code start with "0").
export const checkCodeShort = (cHex) => code40(unhex(cHex).subarray(1));

// ---- races (fixed at creation)
// { race: "r1", q: "Presidente", kind: "simples" | "ordenada", options: [{ id: "o1", label: "Ana" }, ...], writeIn: bool, blank?: bool }
// blank (default true): the voter may vote blank or skip the race; false: every ballot paper must choose here.
export function checkRaces(races) {
  if (!Array.isArray(races) || races.length < 1 || races.length > MAX_RACES) return "número de disputas";
  const ids = new Set();
  for (const r of races) {
    if (!r || typeof r !== "object") return "disputa";
    if (typeof r.race !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(r.race) || ids.has(r.race)) return "identificador da disputa";
    ids.add(r.race);
    if (!textOk(r.q, MAX_QUESTION)) return "pergunta da disputa";
    if (!KINDS.includes(r.kind)) return "tipo da disputa";
    if (typeof r.writeIn !== "boolean") return "voto em outro nome";
    if ("blank" in r && typeof r.blank !== "boolean") return "voto em branco";
    if (!Array.isArray(r.options) || r.options.length < (r.writeIn ? 1 : 2) || r.options.length > MAX_OPTIONS) return "opções da disputa";
    const oi = new Set(), ol = new Set();
    for (const o of r.options) {
      if (!o || typeof o.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(o.id) || oi.has(o.id)) return "identificador da opção";
      if (!textOk(o.label, MAX_TEXT) || ol.has(o.label.toLowerCase())) return "nome da opção";
      oi.add(o.id); ol.add(o.label.toLowerCase());
      if (Object.keys(o).length !== 2) return "opção";
    }
    if (Object.keys(r).length !== ("blank" in r ? 6 : 5)) return "disputa";
  }
  return null;
}
// Does a list of choices follow the race's rules? (simples: at most one; ordenada: a ranking;
// write-ins only where allowed, at most one; options of this race only.)
export function choicesAllowed(race, choices) {
  if (!Array.isArray(choices)) return false;
  if (race.kind === "simples" && choices.length > 1) return false;
  if (!choices.length && race.blank === false) return false;
  const ids = new Set(race.options.map((o) => o.id));
  let wi = 0;
  for (const c of choices) {
    if ("option" in c) { if (!ids.has(c.option)) return false; }
    else if ("write_in" in c) { if (!race.writeIn || ++wi > 1) return false; }
    else return false;
  }
  return true;
}

// ---- results of a race, from the published (sorted) ballots
export function raceResult(eid, race, ballots, N) {
  const first = new Map(race.options.map((o) => [o.id, 0])), writeIns = new Map(), rankings = [];
  let blank = 0, invalid = 0;
  for (const b of ballots) {
    let ch;
    try { ch = G.parseBallot(eid, race.race, b).choices; } catch { invalid++; continue; }
    if (!choicesAllowed(race, ch)) { invalid++; continue; }
    if (!ch.length) { blank++; rankings.push([]); continue; }
    const top = ch[0];
    if (top.option) first.set(top.option, first.get(top.option) + 1);
    else writeIns.set(top.write_in, (writeIns.get(top.write_in) || 0) + 1);
    rankings.push(ch);
  }
  return { ballots: ballots.length, eligible: N, notVoted: N - ballots.length, first, writeIns, blank, invalid, rankings };
}
export const choiceLabel = (race, c) => (c.option ? race.options.find((o) => o.id === c.option)?.label ?? c.option : "«" + c.write_in + "»");

// ---- board state (spec section 12)
export function newBoardState() {
  return { ok: true, problems: [], election: null, roll: new Map(), nums: new Set(), phase: null, N: 0, frozen: null,
    papers: new Map(), codes: new Map(), cset: new Map(), results: new Map(), tallies: new Map(), head: ZERO_HASH, count: 0, last: 0 };
}
// strict (Worker): an invalid event throws and the state does not change.
// not strict (pages): an invalid event is noted in st.problems and verification goes on.
export function applyEvent(st, ev, cache = new Map(), strict = true) {
  if (ev.n !== st.count + 1) throw new Error("Evento fora de ordem (nº " + ev.n + ").");
  const h = eventHash(st.head, ev);
  if (ev.h !== h) throw new Error("A cadeia de hashes não confere no evento " + ev.n + ".");
  try { apply(st, ev, cache); }
  catch (e) { if (strict) throw e; st.ok = false; st.problems.push("Evento " + ev.n + " (" + ev.type + "): " + e.message); }
  st.count++; st.head = h; st.last = ev.t;
}
export function verifyBoard(events, cache = new Map()) {
  const st = newBoardState();
  for (const ev of events) {
    try { applyEvent(st, ev, cache, false); } catch (e) { st.ok = false; st.problems.push(e.message); break; }
  }
  return st;
}
// Proof checks of a ballot-paper event: the key in the cache and the arguments of checkPaper.
export const paperKey = (ev) => "c:" + ev.h;
export function checkPaper(eid, N, f, codes) {
  try { return codes.every((x) => G.verifyProof(G.params(eid, x.race, N), f, x.c, x.proof)); } catch { return false; }
}
// Paper events in `events` whose proofs are not yet in the cache: [{ key, args }] (for a Web Worker).
export function pendingChecks(events, cache, st) {
  let N = st.N; const eid = st.election?.eid, out = [];
  for (const ev of events) {
    if (ev.type === "aberta") N = ev.N;
    if (ev.type === "cedula" && N && eid && !cache.has(paperKey(ev)) && Array.isArray(ev.codes)) out.push({ key: paperKey(ev), args: [eid, N, ev.f, ev.codes] });
  }
  return out;
}

function apply(st, ev, cache) {
  const E = st.election;
  if (ev.n === 1) {
    if (ev.type !== "criada") throw new Error("o primeiro evento deve ser a criação");
    if (!EID.test(ev.eid || "")) throw new Error("identificador da eleição");
    if (!textOk(ev.title, MAX_TEXT) || !textOk(ev.by, MAX_TEXT)) throw new Error("título ou nome");
    if (!["nomes", "digitais"].includes(ev.display)) throw new Error("modo de exibição");
    const limit = ev.limit ?? FREE_LIMIT;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Error("limite de eleitores");
    if (!/^[0-9a-f]{64}$/.test(ev.th || "")) throw new Error("hash do token");
    const err = checkRaces(ev.races); if (err) throw new Error("disputas inválidas (" + err + ")");
    if (ev.fim !== undefined && !Number.isInteger(ev.fim)) throw new Error("encerramento previsto");
    st.election = { eid: ev.eid, title: ev.title, by: ev.by, display: ev.display, limit, th: ev.th, races: ev.races, fim: ev.fim ?? null, created: ev.t };
    st.phase = "preparo";
    for (const r of ev.races) { st.codes.set(r.race, []); st.cset.set(r.race, new Set()); }
    return;
  }
  if (!E) throw new Error("sem criação");
  switch (ev.type) {
    case "eleitor-incluido": {
      if (st.phase !== "preparo") throw new Error("a lista de eleitores só muda antes da abertura");
      if (!Number.isInteger(ev.i) || ev.i < 1 || st.nums.has(ev.i)) throw new Error("número de eleitor");
      if (!/^[0-9a-f]{32}$/.test(ev.f || "") || st.roll.has(ev.f)) throw new Error("impressão digital");
      if (ev.name !== undefined && (E.display !== "nomes" || !textOk(ev.name, MAX_TEXT))) throw new Error("nome");
      if (typeof ev.priv !== "string" || ev.priv.length > 2048) throw new Error("dados privados");
      if (st.roll.size >= E.limit) throw new Error("mais de " + E.limit + " eleitores (o limite desta eleição)");
      st.nums.add(ev.i);
      st.roll.set(ev.f, { i: ev.i, f: ev.f, name: ev.name || null, priv: ev.priv, added: ev.t });
      return;
    }
    case "eleitor-excluido": {
      if (st.phase !== "preparo") throw new Error("a lista de eleitores só muda antes da abertura");
      const e = [...st.roll.values()].find((v) => v.i === ev.i);
      if (!e) throw new Error("eleitor inexistente");
      st.roll.delete(e.f); return;
    }
    case "aberta": {
      if (st.phase !== "preparo") throw new Error("a votação já foi aberta");
      const roll = [...st.roll.keys()].sort();
      if (!roll.length) throw new Error("não há eleitores");
      if (canon(roll) !== canon(ev.roll) || ev.N !== roll.length) throw new Error("a lista congelada não é a lista atual");
      st.N = ev.N; st.frozen = new Set(roll); st.phase = "aberta"; st.opened = ev.t; return;
    }
    case "cedula": {
      if (st.phase !== "aberta") throw new Error("a votação não está aberta");
      if (!st.frozen.has(ev.f)) throw new Error("eleitor fora da lista");
      if (st.papers.has(ev.f)) throw new Error("segunda cédula do mesmo eleitor");
      if (!Array.isArray(ev.codes) || !ev.codes.length || ev.codes.length > E.races.length) throw new Error("cédula vazia");
      for (const r of E.races) if (r.blank === false && !ev.codes.some((x) => x && x.race === r.race)) throw new Error("falta a disputa obrigatória " + r.race);
      const seen = new Set();
      for (const x of ev.codes) {
        if (!x || !st.codes.has(x.race) || seen.has(x.race)) throw new Error("disputa inexistente ou repetida");
        seen.add(x.race);
        if (typeof x.c !== "string" || st.cset.get(x.race).has(x.c)) throw new Error("código de rastreamento repetido");
      }
      const key = paperKey(ev), ok = cache.get(key) ?? checkPaper(E.eid, st.N, ev.f, ev.codes);
      cache.set(key, ok);
      if (!ok) throw new Error("prova da cédula não confere");
      for (const x of ev.codes) { st.codes.get(x.race).push({ voter: ev.f, c: x.c, proof: x.proof }); st.cset.get(x.race).add(x.c); }
      st.papers.set(ev.f, { t: ev.t, races: ev.codes.map((x) => x.race), codes: ev.codes });
      return;
    }
    case "encerrada": {
      if (st.phase !== "aberta") throw new Error("a votação não está aberta");
      st.phase = "encerrada"; st.closed = ev.t; st.autoClosed = !!ev.auto; return;
    }
    case "apurada": {
      if (st.phase !== "encerrada") throw new Error("a votação não está encerrada");
      if (!Array.isArray(ev.races) || canon(ev.races.map((r) => r.race)) !== canon(E.races.map((r) => r.race))) throw new Error("apuração sem todas as disputas, ou fora de ordem");
      const eligible = st.frozen;
      for (const [k, x] of ev.races.entries()) {
        const race = E.races[k], P = G.params(E.eid, race.race, st.N);
        const v = G.verifyRace(P, { race: race.race, codes: st.codes.get(race.race), tally: { ballots: x.ballots, r_plus: x.r_plus } }, eligible, { checkProofs: false });
        if (!v.ok) throw new Error("disputa «" + race.q + "»: " + v.problems.join("; "));
      }
      for (const [k, x] of ev.races.entries()) {
        const race = E.races[k];
        st.tallies.set(race.race, { ballots: x.ballots, r_plus: x.r_plus });
        st.results.set(race.race, raceResult(E.eid, race, x.ballots, st.N));
      }
      st.phase = "apurada"; st.tallied = ev.t; return;
    }
    default: throw new Error("tipo desconhecido");
  }
}

// ---- public transcript for tools/ng_verify.py (spec section 8)
export function transcriptOf(st) {
  const E = st.election;
  return { protocol: VERSION, election: E.eid, N: st.N, eligible: [...st.frozen].sort(),
    races: E.races.map((r) => ({ race: r.race, codes: st.codes.get(r.race), tally: st.tallies.get(r.race) || null })) };
}
// The tally the server publishes when it closes: per race, the sorted ballots and r_plus (spec section 7).
// priv: [{ f, race, ballot, r }] kept privately by the server.
export function tallyOf(st, priv) {
  return st.election.races.map((race) => {
    const P = G.params(st.election.eid, race.race, st.N);
    const subs = priv.filter((x) => x.race === race.race).map((x) => ({ ballot: x.ballot, r: x.r }));
    return { race: race.race, ...G.tally(P, subs) };
  });
}

// ---- voter's receipt (spec section 9): kept on the device and downloadable
export function makeReceipt(st, f, papel) {
  return { format: VERSION + "/comprovante", election: st.election.eid, title: st.election.title, voter: f, races: papel.map((x) => ({ race: x.race, ballot: x.ballot, r: x.r, c: x.c })) };
}
// Checks a receipt against a verified board: code next to the voter, and (after the tally) ballot in the list.
export function checkReceipt(st, rc) {
  return rc.races.map((x) => {
    const P = G.params(st.election.eid, x.race, st.N);
    let c = null; try { c = G.pHex(G.checkCode(P, G.ballotHash(st.election.eid, x.race, x.ballot), G.sOf(x.r))); } catch {}
    const codeOk = c === x.c && (st.codes.get(x.race) || []).some((y) => y.voter === rc.voter && y.c === c);
    const t = st.tallies.get(x.race);
    return { race: x.race, codeOk, ballotOk: t ? t.ballots.includes(x.ballot) : null };
  });
}
