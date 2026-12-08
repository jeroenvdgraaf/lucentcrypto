// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
//
// LucentVote/NG/2 (spec/VOTACAO-NG.md): Newton–Girard check codes, basic mode. No DOM, no network.
// One NG instance per race of an election. Group: NIST P-384 (additive notation, prime order q, cofactor 1).
//
//   params(electionId, raceId, N)                    generators alpha, g, h, beta_0..beta_N (hash to group)
//   encodeBallot(electionId, raceId, choices)        canonical ballot string for one race
//   buildBallot(P, voterId, ballot, opts)            -> { ballot, r, c, proof }   (voter's device)
//   verifyProof(P, voterId, c, proof)                public check that c is well formed
//   verifyBallot(P, voterId, submission)             server: c recomputed from (ballot, r) + proof
//   tally(P, submissions)                            -> { ballots (sorted), r_plus }
//   verifyRace(P, race) / verifyElection(transcript) universal verification
//   verifyReceipt(P, voterId, ballot, r, race)       individual verification
//
// Encodings: points = 49-byte compressed SEC1 (hex in JSON; the identity is never valid), scalars = 48-byte big-endian (hex in JSON),
// proofs = bytes (base64url without padding in JSON), lengths = 4-byte big-endian.
import { p384, p384_hasher, pippenger, sha384, sha512 } from "../votacao/vendor/p384.mjs";
const Pt = p384.Point;
const msm = (pts, sc) => pippenger(Pt, pts, sc);

export const VERSION = "LucentVote/NG/2";
export const q = Pt.Fn.ORDER;
const PB = 49, SB = 48; // bytes per point, per scalar
export const MAX_N = 100000, MAX_CHOICES = 64, MAX_WRITE_IN = 256, MAX_VOTER_ID = 128;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const te = new TextEncoder(), td = new TextDecoder("utf-8", { fatal: true });
const ZERO = Pt.ZERO;

// ---- bytes
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (h) => { if (typeof h !== "string" || !/^([0-9a-f]{2})*$/.test(h)) throw new Error("hex"); return Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16)); };
export const b64u = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64u = (s) => {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  if (b64u(out) !== s) throw new Error("base64url"); // canonical (unused trailing bits must be zero)
  return out;
};
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
export const u32 = (n) => { if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error("u32"); return new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); };
const utf8 = (s) => (typeof s === "string" ? te.encode(s) : s);
export const lp = (x) => { const b = utf8(x); return cat(u32(b.length), b); };
const beInt = (b) => { let x = 0n; for (const v of b) x = (x << 8n) | BigInt(v); return x; };
export const mod = (x) => ((x % q) + q) % q;
export const scalarBytes = (k) => { let x = mod(k); const o = new Uint8Array(SB); for (let i = SB - 1; i >= 0; i--) { o[i] = Number(x & 255n); x >>= 8n; } return o; };
export const scalarFromBytes = (b) => { if (b.length !== SB) throw new Error("scalar"); const k = beInt(b); if (k >= q) throw new Error("non-canonical scalar"); return k; };
export const sHex = (k) => hex(scalarBytes(k));
export const sOf = (h) => { if (!/^[0-9a-f]{96}$/.test(h || "")) throw new Error("scalar"); return scalarFromBytes(unhex(h)); };
export const pHex = (p) => hex(p.toBytes(true));
export const pOf = (h) => { if (!/^0[23][0-9a-f]{96}$/.test(h || "")) throw new Error("point"); return Pt.fromHex(h); };
const pBytes = (p) => p.toBytes(true);
const pFromBytes = (b) => pOf(hex(b));
export const randScalar = () => mod(beInt(crypto.getRandomValues(new Uint8Array(64))));
// Deterministic randomness for test vectors only: k-th scalar = SHA-512(lp(tag) ‖ lp(seed) ‖ u32(k)) mod q.
export function testRng(seed) { let k = 0; return () => mod(beInt(sha512(cat(lp(VERSION + "/test-rng"), lp(seed), u32(k++))))); }

// ---- identifiers
const textOk = (s, max) => typeof s === "string" && s.length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(s) && s.isWellFormed() && te.encode(s).length <= max;
export function checkId(s, what = "id") { if (typeof s !== "string" || !ID.test(s)) throw new Error("invalid " + what); return s; }
export function checkVoterId(s) { if (!textOk(s, MAX_VOTER_ID)) throw new Error("invalid voter id"); return s; }

// ---- generators (section 3 of the spec)
// G(label) = hash_to_curve(lp(election) ‖ lp(race) ‖ lp(label)), suite P384_XMD:SHA-384_SSWU_RO_ of RFC 9380,
// with DST = "LucentVote/NG/2/generator-P384_XMD:SHA-384_SSWU_RO_"
export function generator(electionId, raceId, label) {
  const P = p384_hasher.hashToCurve(cat(lp(electionId), lp(raceId), lp(label)), { DST: VERSION + "/generator-P384_XMD:SHA-384_SSWU_RO_" });
  if (P.equals(ZERO)) throw new Error("identity generator");
  return P;
}
const PARAMS = new Map();
export function params(electionId, raceId, N) {
  checkId(electionId, "election id"); checkId(raceId, "race id");
  if (!Number.isInteger(N) || N < 1 || N > MAX_N) throw new Error("invalid N");
  const key = electionId + "\n" + raceId;
  let base = PARAMS.get(key);
  if (!base) {
    base = { alpha: generator(electionId, raceId, "alpha"), g: generator(electionId, raceId, "g"), h: generator(electionId, raceId, "h"), beta: [] };
    for (const k of ["alpha", "g", "h"]) base[k].precompute(8); // fixed-base tables: about 4× faster multiplication
    PARAMS.set(key, base); if (PARAMS.size > 64) PARAMS.delete(PARAMS.keys().next().value);
  }
  while (base.beta.length <= N) base.beta.push(generator(electionId, raceId, "beta/" + base.beta.length));
  const beta = base.beta.slice(0, N + 1);
  return { electionId, raceId, N, alpha: base.alpha, g: base.g, h: base.h, beta,
    genBytes: cat(...[base.alpha, base.g, base.h, ...beta].map(pBytes)) };
}
export const generatorsHex = (P) => ({ alpha: pHex(P.alpha), g: pHex(P.g), h: pHex(P.h), beta: P.beta.map(pHex) });

// ---- ballots (section 4)
// Canonical JSON: keys sorted, no spaces; strings contain no control characters, so the only escapes are \" and \\.
function canon(x) {
  if (Array.isArray(x)) return "[" + x.map(canon).join(",") + "]";
  if (x && typeof x === "object") return "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canon(x[k])).join(",") + "}";
  return JSON.stringify(x);
}
function checkChoices(ch) {
  if (!Array.isArray(ch) || ch.length > MAX_CHOICES) throw new Error("choices");
  const seen = new Set();
  for (const c of ch) {
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("choice");
    const ks = Object.keys(c);
    if (ks.length !== 1) throw new Error("choice");
    if (ks[0] === "option") checkId(c.option, "option id");
    else if (ks[0] === "write_in") { if (!textOk(c.write_in, MAX_WRITE_IN) || c.write_in !== c.write_in.trim()) throw new Error("write-in"); }
    else throw new Error("choice");
    const k = ks[0] + ":" + c[ks[0]];
    if (seen.has(k)) throw new Error("repeated choice"); seen.add(k);
  }
}
// choices: list in order of preference; [] = blank; each { option: "<id>" } or { write_in: "<text>" }.
export function encodeBallot(electionId, raceId, choices) {
  checkId(electionId, "election id"); checkId(raceId, "race id");
  const ch = (choices || []).map((c) => (c && typeof c.write_in === "string" ? { write_in: c.write_in.normalize("NFC").trim() } : { option: c?.option }));
  checkChoices(ch);
  return canon({ choices: ch, election: electionId, race: raceId, version: VERSION });
}
export function parseBallot(electionId, raceId, s) {
  if (typeof s !== "string" || !s.isWellFormed() || te.encode(s).length > 16384) throw new Error("ballot");
  let o; try { o = JSON.parse(s); } catch { throw new Error("ballot is not JSON"); }
  if (!o || typeof o !== "object" || Array.isArray(o) || canon(Object.keys(o).sort()) !== '["choices","election","race","version"]') throw new Error("ballot fields");
  if (o.version !== VERSION || o.election !== electionId || o.race !== raceId) throw new Error("ballot for another version, election or race");
  checkChoices(o.choices);
  if (canon(o) !== s) throw new Error("ballot is not canonical");
  return o;
}
// m = SHA-256(lp(VERSION/ballot) ‖ lp(election) ‖ lp(race) ‖ lp(ballot)) as a little-endian integer, mod q.
export const ballotHash = (electionId, raceId, ballot) => mod(beInt(sha384(cat(lp(VERSION + "/ballot"), lp(electionId), lp(raceId), lp(ballot)))));
export const powers = (m, N) => { const x = [1n]; for (let j = 1; j <= N; j++) x.push(mod(x[j - 1] * m)); return x; };
// c = r·alpha + Σ_{j=0..N} m^j·beta_j
export function checkCode(P, m, r) {
  const x = powers(m, P.N);
  return msm([P.alpha, ...P.beta], [mod(r), ...x]); // public check: m and r are known to whoever calls this
}

// ---- proof (section 5)
function challenge(P, voterId, c, C, A, B, D) {
  const bytes = cat(lp(VERSION + "/challenge"), lp(P.electionId), lp(P.raceId), lp(voterId), u32(P.N), P.genBytes,
    pBytes(c), ...C.map(pBytes), ...A.map(pBytes), ...B.map(pBytes), pBytes(D));
  return mod(beInt(sha512(bytes)));
}
export const proofLength = (N) => 3 * N * (PB + SB);
export function encodeProof(pr) { return cat(...pr.C.map(pBytes), ...pr.A.map(pBytes), ...pr.B.map(pBytes), pBytes(pr.D), ...pr.z.map(scalarBytes)); }
export function decodeProof(N, b) {
  if (!(b instanceof Uint8Array) || b.length !== proofLength(N)) throw new Error("proof length");
  let o = 0; const pt = () => { const p = pFromBytes(b.subarray(o, o + PB)); o += PB; return p; };
  const sc = () => { const k = scalarFromBytes(b.subarray(o, o + SB)); o += SB; return k; };
  const C = Array.from({ length: N }, pt), A = Array.from({ length: N }, pt), B = Array.from({ length: N - 1 }, pt), D = pt();
  const z = Array.from({ length: 3 * N }, sc);
  return { C, A, B, D, z };
}
// Fixed bases g, h, alpha: noble's constant-time multiply with precomputed tables (0 maps to the identity).
// The sums over beta_j and the products m·C_{j−1} use msm / multiplyUnsafe, whose timing depends on the
// scalars. This runs on the voter's own device, where JavaScript BigInt arithmetic is not constant-time
// anyway, and in the basic mode the server learns m and r in any case.
const mulS = (p, k) => (mod(k) === 0n ? ZERO : p.multiply(mod(k)));
const mulU = (p, k) => p.multiplyUnsafe(mod(k));

export function buildBallot(P, voterId, ballot, { rng = randScalar } = {}) {
  checkVoterId(voterId); parseBallot(P.electionId, P.raceId, ballot);
  const m = ballotHash(P.electionId, P.raceId, ballot);
  return { ballot, ...proveWitness(P, voterId, m, powers(m, P.N), rng) };
}
// The prover on explicit witnesses. buildBallot passes x = (1, m, m^2, ..., m^N); the tests pass other
// vectors to check that a check code that is not well formed cannot get a valid proof.
export function proveWitness(P, voterId, m, x, rng = randScalar) {
  const N = P.N, r = rng();
  const s = [null]; for (let j = 1; j <= N; j++) s.push(rng());
  const t = [null, null]; for (let j = 2; j <= N; j++) t.push(mod(s[j] - m * s[j - 1]));
  const C = []; for (let j = 1; j <= N; j++) C.push(mulS(P.g, x[j]).add(mulS(P.h, s[j])));
  const c = mulS(P.alpha, r).add(msm(P.beta, x.map(mod)));
  // nonces, drawn in this order: k_m, k_r, k_x[2..N], k_s[1..N], k_t[2..N]
  const km = rng(), kr = rng(), kx = [null, km]; for (let j = 2; j <= N; j++) kx.push(rng());
  const ks = [null]; for (let j = 1; j <= N; j++) ks.push(rng());
  const kt = [null, null]; for (let j = 2; j <= N; j++) kt.push(rng());
  const A = [], B = [];
  for (let j = 1; j <= N; j++) A.push(mulS(P.g, kx[j]).add(mulS(P.h, ks[j])));
  for (let j = 2; j <= N; j++) B.push(mulU(C[j - 2], km).add(mulS(P.h, kt[j])));
  const D = mulS(P.alpha, kr).add(msm(P.beta.slice(1), kx.slice(1)));
  const e = challenge(P, voterId, c, C, A, B, D);
  const z = [mod(km + e * m), mod(kr + e * r)];
  for (let j = 2; j <= N; j++) z.push(mod(kx[j] + e * x[j]));
  for (let j = 1; j <= N; j++) z.push(mod(ks[j] + e * s[j]));
  for (let j = 2; j <= N; j++) z.push(mod(kt[j] + e * t[j]));
  return { r: sHex(r), c: pHex(c), proof: b64u(encodeProof({ C, A, B, D, z })) };
}

// Batch verification: every relation of every proof, weighted by a random 128-bit scalar, in one
// multi-scalar multiplication that must give the identity. A Map collects the coefficient of each point.
const rand128 = () => beInt(crypto.getRandomValues(new Uint8Array(16))) | 1n;
function addTerms(acc, P, voterId, cHex, proofStr) {
  const N = P.N, c = pOf(cHex), { C, A, B, D, z } = decodeProof(N, unb64u(proofStr));
  const e = challenge(P, voterId, c, C, A, B, D);
  const zm = z[0], zr = z[1], zx = [null, zm, ...z.slice(2, N + 1)], zs = [null, ...z.slice(N + 1, 2 * N + 1)], zt = [null, null, ...z.slice(2 * N + 1)];
  const { gen, pts, sc } = acc;
  const add = (i, k) => { gen[i] = (gen[i] + k) % q; }; // gen: 0 alpha, 1 g, 2 h, 3+j beta_j
  const put = (p, k) => { pts.push(p); sc.push(mod(k)); };
  const cC = new Array(N + 1).fill(0n);
  // A_j: zx_j·g + zs_j·h − e·C_j − A_j = 0
  for (let j = 1; j <= N; j++) { const w = rand128(); add(1, w * zx[j]); add(2, w * zs[j]); cC[j] -= w * e; put(A[j - 1], -w); }
  // B_j: z_m·C_{j−1} + zt_j·h − e·C_j − B_j = 0
  for (let j = 2; j <= N; j++) { const w = rand128(); cC[j - 1] += w * zm; add(2, w * zt[j]); cC[j] -= w * e; put(B[j - 2], -w); }
  // D: z_r·alpha + Σ_{j≥1} zx_j·beta_j − e·(c − beta_0) − D = 0
  { const w = rand128(); add(0, w * zr); for (let j = 1; j <= N; j++) add(3 + j, w * zx[j]); add(3, w * e); put(c, -w * e); put(D, -w); }
  for (let j = 1; j <= N; j++) put(C[j - 1], cC[j]);
}
const newAcc = (N) => ({ gen: new Array(N + 4).fill(0n), pts: [], sc: [] });
function accIsZero(P, acc) {
  const pts = [P.alpha, P.g, P.h, ...P.beta, ...acc.pts], sc = [...acc.gen.map(mod), ...acc.sc];
  const keep = sc.map((k, i) => (k === 0n ? -1 : i)).filter((i) => i >= 0);
  if (!keep.length) return true;
  return msm(keep.map((i) => pts[i]), keep.map((i) => sc[i])).equals(ZERO);
}
export function verifyProofs(P, items) { // items: [{ voter, c, proof }]
  try {
    const acc = newAcc(P.N);
    for (const it of items) { checkVoterId(it.voter); addTerms(acc, P, it.voter, it.c, it.proof); }
    return accIsZero(P, acc);
  } catch { return false; }
}
export const verifyProof = (P, voterId, c, proof) => verifyProofs(P, [{ voter: voterId, c, proof }]);

// Server-side check of a submission { ballot, r, c, proof } (section 6).
export function verifyBallot(P, voterId, sub) {
  try {
    if (!sub || typeof sub !== "object") return false;
    parseBallot(P.electionId, P.raceId, sub.ballot);
    const c = checkCode(P, ballotHash(P.electionId, P.raceId, sub.ballot), sOf(sub.r));
    if (pHex(c) !== sub.c) return false;
    return verifyProof(P, voterId, sub.c, sub.proof);
  } catch { return false; }
}

// ---- tally (section 7)
export const cmpUtf8 = (a, b) => { const x = te.encode(a), y = te.encode(b); const n = Math.min(x.length, y.length); for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };
export function tally(P, subs) {
  return { ballots: subs.map((s) => s.ballot).sort(cmpUtf8), r_plus: sHex(subs.reduce((a, s) => a + sOf(s.r), 0n)) };
}
// Power sums P_j = Σ_i m_i^j mod q, j = 0..N.
export function powerSums(N, ms) { const Ps = new Array(N + 1).fill(0n); for (const m of ms) { let x = 1n; for (let j = 0; j <= N; j++) { Ps[j] = (Ps[j] + x) % q; x = (x * m) % q; } } return Ps; }

// ---- universal verification (section 8)
// race: { race, codes: [{ voter, c, proof }], tally: { ballots, r_plus } }; eligible: Set of voter ids or null.
// checkProofs = false: the caller has already verified every proof (the board does it ballot by ballot).
export function verifyRace(P, race, eligible = null, { checkProofs = true } = {}) {
  const problems = [], fail = (s) => { problems.push(s); };
  try {
    const codes = race.codes, T = race.tally; // tally null: not tallied yet (proofs and codes only)
    if (!Array.isArray(codes) || !(T === null || T && Array.isArray(T.ballots))) throw new Error("malformed race");
    const ids = new Set(), cs = new Set();
    for (const x of codes) {
      try { checkVoterId(x.voter); } catch { fail("invalid voter id"); continue; }
      if (ids.has(x.voter)) fail("voter " + x.voter + " has two check codes"); ids.add(x.voter);
      if (eligible && !eligible.has(x.voter)) fail("voter " + x.voter + " is not eligible");
      if (cs.has(x.c)) fail("repeated check code " + x.c); cs.add(x.c);
    }
    if (checkProofs && !verifyProofs(P, codes)) fail("a proof of well-formedness does not verify");
    if (T === null) { if (codes.length > P.N) fail("more check codes (" + codes.length + ") than eligible voters (" + P.N + ")"); return { ok: problems.length === 0, problems }; }
    const n = T.ballots.length;
    if (n !== codes.length) fail("number of ballots (" + n + ") differs from number of check codes (" + codes.length + ")");
    if (n > P.N) fail("more ballots (" + n + ") than eligible voters (" + P.N + ")");
    for (let i = 1; i < n; i++) if (cmpUtf8(T.ballots[i - 1], T.ballots[i]) > 0) { fail("ballots are not sorted"); break; }
    const ms = [];
    for (const b of T.ballots) { try { parseBallot(P.electionId, P.raceId, b); ms.push(ballotHash(P.electionId, P.raceId, b)); } catch (e) { fail("invalid ballot: " + e.message); } }
    const rp = sOf(T.r_plus);
    if (ms.length === n) {
      const Ps = powerSums(P.N, ms);
      const lhs = codes.reduce((s, x) => s.add(pOf(x.c)), ZERO);
      const rhs = msm([P.alpha, ...P.beta], [rp, ...Ps]);
      if (!lhs.equals(rhs)) fail("the power-sum equation does not hold: the ballots do not match the check codes");
    }
  } catch (e) { fail(e.message); }
  return { ok: problems.length === 0, problems };
}
export function verifyElection(tr) {
  const problems = [], races = [];
  try {
    if (tr.protocol !== VERSION) throw new Error("protocol version");
    checkId(tr.election, "election id");
    if (!Number.isInteger(tr.N) || tr.N < 1 || tr.N > MAX_N) throw new Error("invalid N");
    let eligible = null;
    if (tr.eligible !== undefined) {
      if (!Array.isArray(tr.eligible) || tr.eligible.length !== tr.N) throw new Error("the eligible list must have N entries");
      tr.eligible.forEach(checkVoterId);
      eligible = new Set(tr.eligible);
      if (eligible.size !== tr.N) throw new Error("repeated voter id in the eligible list");
    }
    if (!Array.isArray(tr.races) || !tr.races.length) throw new Error("no races");
    const rids = new Set();
    for (const race of tr.races) {
      checkId(race.race, "race id");
      if (rids.has(race.race)) throw new Error("repeated race id"); rids.add(race.race);
      const v = verifyRace(params(tr.election, race.race, tr.N), race, eligible);
      races.push({ race: race.race, ...v });
      for (const p of v.problems) problems.push(race.race + ": " + p);
    }
  } catch (e) { problems.push(e.message); }
  return { ok: problems.length === 0, problems, races };
}

// ---- individual verification (section 9)
export function verifyReceipt(P, voterId, ballot, r, race) {
  const c = pHex(checkCode(P, ballotHash(P.electionId, P.raceId, ballot), sOf(r)));
  return { codeFound: race.codes.some((x) => x.voter === voterId && x.c === c), ballotFound: race.tally ? race.tally.ballots.includes(ballot) : null, c };
}
