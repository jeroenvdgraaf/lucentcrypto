// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Timings for LucentVote/NG/2 (P-384) in Node (not part of the test suite).
// Usage: node tests/tools/bench_ng.mjs [--full 100,300] [--sizes 20,100,300,500] [--out dir]
//   per race: generator setup, build one ballot, server check of one ballot, proof size
//   ballot paper with 3 races at N = 100
//   full election (all N voting, one race): public verification, batched and ballot by ballot
// Ballots for the full elections are built in parallel worker threads; --out writes the transcripts.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { writeFileSync } from "node:fs";
import * as G from "../../votacao-ng/ng.mjs";

const opts = ["ana", "bruno", "clara", "davi"];
const ms = (t) => (performance.now() - t);

if (!isMainThread) {
  const { election, race, N, from, to } = workerData, P = G.params(election, race, N), out = [];
  for (let i = from; i < to; i++) {
    const voter = "eleitor-" + String(i + 1).padStart(4, "0");
    out.push({ voter, ...G.buildBallot(P, voter, G.encodeBallot(election, race, [{ option: opts[i % 4] }])) });
  }
  parentPort.postMessage(out);
} else {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const sizes = arg("--sizes", "20,100,300,500").split(",").map(Number), full = arg("--full", "100,300").split(",").filter(Boolean).map(Number), outDir = arg("--out", null);
  console.log("node " + process.version + ", " + availableParallelism() + " threads\n");
  console.log("Per race (one ballot):");
  for (const N of sizes) {
    const el = "bench-" + N;
    let t = performance.now(); const P = G.params(el, "r", N); const setup = ms(t);
    const ballot = G.encodeBallot(el, "r", [{ option: "ana" }]);
    G.buildBallot(P, "warm", ballot);
    const reps = N <= 100 ? 5 : 3, b = [], v = []; let s;
    for (let k = 0; k < reps; k++) {
      t = performance.now(); s = G.buildBallot(P, "eleitor-" + k, ballot); b.push(ms(t));
      t = performance.now(); if (!G.verifyBallot(P, "eleitor-" + k, s)) throw new Error("verify"); v.push(ms(t));
    }
    const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    const bytes = G.unb64u(s.proof).length;
    console.log(`  N=${String(N).padStart(3)}: generators ${setup.toFixed(0)} ms; build ${med(b).toFixed(0)} ms; server check ${med(v).toFixed(0)} ms; proof ${bytes} B (${(bytes / 1024).toFixed(1)} KiB), base64url ${s.proof.length} chars; submission JSON ${JSON.stringify(s).length} chars`);
  }
  {
    const N = 100, el = "bench-paper", races = ["presidente", "conselho", "fiscal"];
    const Ps = races.map((r) => G.params(el, r, N)), ballots = races.map((r) => G.encodeBallot(el, r, [{ option: "ana" }]));
    Ps.forEach((P, i) => G.buildBallot(P, "warm", ballots[i]));
    let t = performance.now(); const subs = Ps.map((P, i) => G.buildBallot(P, "eleitor-1", ballots[i])); const tb = ms(t);
    t = performance.now(); Ps.forEach((P, i) => { if (!G.verifyBallot(P, "eleitor-1", subs[i])) throw new Error("verify"); }); const tv = ms(t);
    console.log(`\nBallot paper with 3 races at N=100: build ${tb.toFixed(0)} ms; server check ${tv.toFixed(0)} ms; ${3 * G.proofLength(N)} B of proofs; submission JSON ${JSON.stringify(subs).length} chars`);
  }
  for (const N of full) {
    const el = "bench-full-" + N, race = "presidente", nw = Math.min(availableParallelism(), 16);
    let t = performance.now();
    const parts = await Promise.all(Array.from({ length: nw }, (_, w) => new Promise((res, rej) => {
      const from = Math.floor(N * w / nw), to = Math.floor(N * (w + 1) / nw);
      const wk = new Worker(new URL(import.meta.url), { workerData: { election: el, race, N, from, to } });
      wk.on("message", res); wk.on("error", rej);
    })));
    const subs = parts.flat(), tBuild = ms(t), P = G.params(el, race, N);
    const pub = { race, codes: subs.map(({ voter, c, proof }) => ({ voter, c, proof })), tally: G.tally(P, subs) };
    const tr = { protocol: G.VERSION, election: el, N, eligible: subs.map((s) => s.voter), races: [pub] };
    t = performance.now(); const v = G.verifyElection(tr); const tAll = ms(t);
    if (!v.ok) throw new Error(v.problems.join("; "));
    t = performance.now(); for (const c of pub.codes) if (!G.verifyProof(P, c.voter, c.c, c.proof)) throw new Error("proof"); const tOne = ms(t);
    t = performance.now(); const sum = pub.codes.map((x) => G.pOf(x.c)).reduce((s, p) => s.add(p));
    const { p384, pippenger } = await import("../../votacao/vendor/p384.mjs");
    const rhs = pippenger(p384.Point, [P.alpha, ...P.beta], [G.sOf(pub.tally.r_plus), ...G.powerSums(N, pub.tally.ballots.map((b) => G.ballotHash(el, race, b)))]);
    if (!sum.equals(rhs)) throw new Error("eq"); const tEq = ms(t);
    const size = JSON.stringify(tr).length;
    console.log(`\nFull election, one race, N=${N}, all voting (built in ${(tBuild / 1000).toFixed(1)} s on ${nw} threads):`);
    console.log(`  public verification (verifyElection, all proofs batched in one MSM): ${(tAll / 1000).toFixed(1)} s`);
    console.log(`  proofs checked ballot by ballot instead: ${(tOne / 1000).toFixed(1)} s; power-sum equation alone: ${tEq.toFixed(0)} ms`);
    console.log(`  transcript ${(size / 1024 / 1024).toFixed(1)} MiB of JSON`);
    if (outDir) writeFileSync(outDir + "/ng-full-" + N + ".json", JSON.stringify(tr));
  }
}
