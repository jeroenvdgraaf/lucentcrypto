// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// LucentVote/NG/2 (votacao-ng/ng.mjs, spec/VOTACAO-NG.md): Newton–Girard check codes, basic mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as G from "../votacao-ng/ng.mjs";
import { makeVectors } from "./tools/gen_ng_vectors.mjs";

const E = "eleicao-teste";
const opt = (o) => ({ option: o });
const voter = (i) => "eleitor-" + i;
// Casts one ballot per entry of `choices` (null = skips) in race `race`; returns the public race and the submissions.
function election(N, choices, race = "presidente", el = E) {
  const P = G.params(el, race, N), subs = [];
  choices.forEach((ch, i) => {
    if (ch === null) return;
    const s = G.buildBallot(P, voter(i), G.encodeBallot(el, race, ch));
    assert.ok(G.verifyBallot(P, voter(i), s), "server accepts ballot " + i);
    subs.push({ voter: voter(i), ...s });
  });
  const pub = { race, codes: subs.map(({ voter, c, proof }) => ({ voter, c, proof })), tally: G.tally(P, subs) };
  return { P, subs, pub };
}
const transcript = (N, races, el = E) => ({ protocol: G.VERSION, election: el, N, eligible: Array.from({ length: N }, (_, i) => voter(i)), races });

test("roundtrip with every eligible voter voting: N = 1, 2, 5, 20", () => {
  for (const N of [1, 2, 5, 20]) {
    const { pub } = election(N, Array.from({ length: N }, (_, i) => [opt(["a", "b", "c"][i % 3])]));
    const v = G.verifyElection(transcript(N, [pub]));
    assert.ok(v.ok, "N=" + N + ": " + v.problems.join("; "));
  }
});
test("roundtrip at N = 100 (a few voters; full turnout is in tests/tools/bench_ng.mjs)", () => {
  const { pub } = election(100, [[opt("a")], null, [opt("b")], [opt("a")]]);
  assert.equal(G.unb64u(pub.codes[0].proof).length, G.proofLength(100)); assert.equal(G.proofLength(100), 3 * 100 * (49 + 48));
  const v = G.verifyElection(transcript(100, [pub]));
  assert.ok(v.ok, v.problems.join("; "));
});
test("identical ballots: all voters vote the same, and the tally still verifies", () => {
  const { pub } = election(5, Array(5).fill([opt("a")]));
  assert.equal(new Set(pub.codes.map((x) => x.c)).size, 5, "check codes differ (random r)");
  assert.equal(new Set(pub.tally.ballots).size, 1);
  assert.ok(G.verifyElection(transcript(5, [pub])).ok);
});
test("several races: a voter may skip a race; each race verifies on its own", () => {
  const a = election(4, [[opt("a")], [opt("b")], null, [opt("a")]], "presidente");
  const b = election(4, [null, [opt("x"), opt("z"), { write_in: "Maria Lúcia" }], [], null], "conselho");
  const v = G.verifyElection(transcript(4, [a.pub, b.pub]));
  assert.ok(v.ok, v.problems.join("; "));
  assert.deepEqual(v.races.map((r) => r.race), ["presidente", "conselho"]);
});
test("ballot encoding: canonical, versioned, ranked lists, write-ins, blank; NFC on build", () => {
  const s = G.encodeBallot(E, "r1", [opt("b"), { write_in: " José " }, opt("a")]);
  assert.equal(s, '{"choices":[{"option":"b"},{"write_in":"José"},{"option":"a"}],"election":"eleicao-teste","race":"r1","version":"LucentVote/NG/2"}');
  assert.deepEqual(G.parseBallot(E, "r1", s).choices.length, 3);
  assert.equal(G.encodeBallot(E, "r1", []), '{"choices":[],"election":"eleicao-teste","race":"r1","version":"LucentVote/NG/2"}');
  assert.throws(() => G.encodeBallot(E, "r1", [opt("a"), opt("a")]), /repeated/);
  assert.throws(() => G.encodeBallot(E, "r1", [opt("a b")]));
  assert.throws(() => G.encodeBallot(E, "r1", [{ write_in: "a\nb" }]));
  assert.throws(() => G.parseBallot(E, "r2", s), /another/);
  assert.throws(() => G.parseBallot("outra", "r1", s), /another/);
  assert.throws(() => G.parseBallot(E, "r1", s.replace(":", ": ")), /canonical/);
  assert.throws(() => G.parseBallot(E, "r1", s.replace("LucentVote/NG/2", "LucentVote/NG/3")), /another/);
});
test("server rejects a tampered ballot, a tampered r, a tampered proof, and a copy by another voter", () => {
  const P = G.params(E, "presidente", 5), b = G.encodeBallot(E, "presidente", [opt("a")]);
  const s = G.buildBallot(P, voter(0), b);
  assert.ok(G.verifyBallot(P, voter(0), s));
  assert.ok(!G.verifyBallot(P, voter(0), { ...s, ballot: G.encodeBallot(E, "presidente", [opt("b")]) }), "other ballot, same c");
  assert.ok(!G.verifyBallot(P, voter(0), { ...s, r: G.sHex(G.sOf(s.r) + 1n) }), "other r");
  for (const at of [0, 49 * 5 + 3, 49 * 10, 49 * 14 + 1, G.proofLength(5) - 1]) {
    const pr = G.unb64u(s.proof); pr[at] ^= 1;
    assert.ok(!G.verifyBallot(P, voter(0), { ...s, proof: G.b64u(pr) }), "proof byte " + at);
  }
  assert.ok(!G.verifyBallot(P, voter(0), { ...s, proof: s.proof.slice(0, -4) }), "short proof");
  assert.ok(!G.verifyBallot(P, voter(1), s), "copied by another voter");
});
test("the transcript binds election, race, voter and N", () => {
  const P = G.params(E, "presidente", 5), s = G.buildBallot(P, voter(0), G.encodeBallot(E, "presidente", [opt("a")]));
  assert.ok(G.verifyProof(P, voter(0), s.c, s.proof));
  assert.ok(!G.verifyProof(P, voter(1), s.c, s.proof), "voter id");
  assert.ok(!G.verifyProof(G.params(E, "conselho", 5), voter(0), s.c, s.proof), "race id");
  assert.ok(!G.verifyProof(G.params("outra-eleicao", "presidente", 5), voter(0), s.c, s.proof), "election id");
  assert.ok(!G.verifyProof(G.params(E, "presidente", 6), voter(0), s.c, s.proof), "N");
});
test("a check code that is not well formed gets no valid proof", () => {
  const N = 4, P = G.params(E, "presidente", N), m = G.ballotHash(E, "presidente", G.encodeBallot(E, "presidente", [opt("a")]));
  const good = G.proveWitness(P, voter(0), m, G.powers(m, N));
  assert.ok(G.verifyProof(P, voter(0), good.c, good.proof));
  const bad = [
    ["x_2 ≠ m^2", (x) => { x[2] = G.mod(x[2] + 1n); }],
    ["x_N ≠ m^N", (x) => { x[N] = G.mod(x[N] * 2n); }],
    ["x_0 = 2 (counts as two ballots)", (x) => { x[0] = 2n; }],
    ["x_0 = 0 (counts as no ballot)", (x) => { x[0] = 0n; }],
    ["sum of two ballots", (x) => { const y = G.powers(G.mod(m + 1n), N); x.forEach((_, j) => { x[j] = G.mod(x[j] + y[j]); }); }],
  ];
  for (const [what, f] of bad) {
    const x = G.powers(m, N); f(x);
    const w = G.proveWitness(P, voter(0), m, x);
    assert.ok(!G.verifyProof(P, voter(0), w.c, w.proof), what);
  }
  // a valid proof does not carry over to a shifted check code
  const shifted = G.pHex(G.pOf(good.c).add(P.beta[0]));
  assert.ok(!G.verifyProof(P, voter(0), shifted, good.proof));
});
test("universal verification rejects: duplicate code, duplicate voter, ineligible voter, count above N", () => {
  const N = 3, { P, subs, pub } = election(N, [[opt("a")], [opt("b")], [opt("a")]]);
  const T = transcript(N, [pub]);
  assert.ok(G.verifyElection(T).ok);
  const dupC = structuredClone(T); dupC.races[0].codes[1] = { ...dupC.races[0].codes[0], voter: voter(1) };
  assert.ok(!G.verifyElection(dupC).ok, "duplicate check code");
  const dupV = structuredClone(T); dupV.races[0].codes[1].voter = voter(0);
  assert.ok(!G.verifyElection(dupV).ok, "duplicate voter");
  const out = structuredClone(T); out.eligible[0] = "outro";
  assert.ok(!G.verifyElection(out).ok, "not eligible");
  // N + 1 valid ballots from distinct voters: everything else holds, only the count gives it away
  const extra = G.buildBallot(P, "eleitor-extra", G.encodeBallot(E, "presidente", [opt("b")]));
  const all = [...subs, { voter: "eleitor-extra", ...extra }];
  const race = { race: "presidente", codes: all.map(({ voter, c, proof }) => ({ voter, c, proof })), tally: G.tally(P, all) };
  const v = G.verifyRace(P, race);
  assert.ok(!v.ok && v.problems.some((p) => /more ballots/.test(p)), v.problems.join("; "));
  assert.equal(v.problems.length, 1, "only the count fails");
});
test("universal verification rejects a tally whose multiset differs from the cast ballots", () => {
  const N = 5, { P, subs, pub } = election(N, [[opt("a")], [opt("b")], [opt("a")], [opt("c")], []]);
  const T = transcript(N, [pub]);
  const swap = (from, to) => { const t = structuredClone(T), b = t.races[0].tally.ballots; b[b.indexOf(G.encodeBallot(E, "presidente", from))] = G.encodeBallot(E, "presidente", to); b.sort(G.cmpUtf8); return t; };
  assert.ok(!G.verifyElection(swap([opt("b")], [opt("a")])).ok, "b → a");
  assert.ok(!G.verifyElection(swap([], [opt("a")])).ok, "blank → a");
  // same multiset in another order is the same tally (if sorted)
  const re = structuredClone(T); re.races[0].tally.ballots.reverse();
  assert.ok(!G.verifyElection(re).ok, "unsorted list is rejected");
  // r_plus cannot fix a changed multiset without a discrete-log relation; a wrong r_plus fails too
  const rp = structuredClone(T); rp.races[0].tally.r_plus = G.sHex(G.sOf(rp.races[0].tally.r_plus) + 1n);
  assert.ok(!G.verifyElection(rp).ok, "r_plus");
  // a ballot of the same voters in another race does not fit this race
  const other = election(N, [[opt("a")]], "conselho");
  const mix = structuredClone(T); mix.races[0].codes[0] = other.pub.codes[0];
  assert.ok(!G.verifyElection(mix).ok, "check code from another race");
});
test("individual verification: the voter recomputes c and finds it, and finds the ballot", () => {
  const { P, subs, pub } = election(3, [[opt("a")], [opt("b")], null]);
  const me = subs[1], rc = G.verifyReceipt(P, me.voter, me.ballot, me.r, pub);
  assert.deepEqual(rc, { codeFound: true, ballotFound: true, c: me.c });
  assert.equal(G.verifyReceipt(P, voter(0), me.ballot, me.r, pub).codeFound, false);
});
test("encodings: canonical scalars, points and base64url only", () => {
  const be = (k) => { const o = new Uint8Array(48); for (let i = 47; i >= 0; i--) { o[i] = Number(k & 255n); k >>= 8n; } return o; };
  assert.equal(G.scalarFromBytes(be(G.q - 1n)), G.q - 1n);
  assert.throws(() => G.scalarFromBytes(be(G.q)), /non-canonical/);
  assert.throws(() => G.sOf(G.hex(be(G.q + 5n))), /non-canonical/);
  assert.equal(G.sHex(1n), "00".repeat(47) + "01", "big-endian");
  assert.throws(() => G.pOf("04" + "00".repeat(48)), /point/, "uncompressed or other prefixes are not accepted");
  assert.throws(() => G.pOf("02" + "ff".repeat(48)), "not on the curve");
  assert.throws(() => G.unb64u("AB"), /base64url/); // non-zero unused bits
  assert.deepEqual(G.unb64u(G.b64u(new Uint8Array([1, 2, 3, 4]))), new Uint8Array([1, 2, 3, 4]));
  assert.deepEqual(G.lp("ab"), new Uint8Array([0, 0, 0, 2, 97, 98]));
});
test("published test vectors are reproducible and verify; the invalid ones are rejected", () => {
  const file = JSON.parse(readFileSync(new URL("./fixtures/ng_vectors.json", import.meta.url), "utf8"));
  assert.deepEqual(JSON.parse(JSON.stringify(makeVectors())), file, "tests/fixtures/ng_vectors.json is stale: node tests/tools/gen_ng_vectors.mjs");
  for (const c of file.cases) { const v = G.verifyElection(c.transcript); assert.ok(v.ok, c.name + ": " + v.problems.join("; ")); }
  for (const c of file.invalid) assert.ok(!G.verifyElection(c.transcript).ok, c.name);
});
