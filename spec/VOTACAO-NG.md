<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (C) 2026 Jeroen van de Graaf -->
# Lucent Votação NG — spec (draft, LucentVote/NG/2)

Newton–Girard (NG) check codes, **basic mode**, for an election: a fixed list of $N$ eligible voters, a voting period, and one or more **races** (offices or questions). Each race is its own NG instance. Reference code: `votacao-ng/ng.mjs` (JavaScript, also for the Worker); independent verifier: `tools/ng_verify.py` (Python, standard library only); vectors: `tests/fixtures/ng_vectors.json`.

Where this document says MUST, the behavior affects verification. The current demo (`/votacao/`, LucentVote/1, spec/VOTACAO.md) is a different protocol and is unchanged.

## 1. Setting and trust

- **Election** `election`: an identifier, $N$ = number of eligible voters (fixed before voting opens), the list of eligible voter identifiers, and the races.
- **Race** `race`: one NG instance. A voter casts **at most one ballot per race** and may skip a race. Per race, the number of ballots is at most $N$ and equals the number of check codes.
- **Server** (the company): receives ballots over TLS, checks them, and publishes the **board**. It sees each ballot next to its voter.

What the basic mode gives, and what it gives up compared with the current demo:

| | Current demo (LucentVote/1) | NG basic mode |
|---|---|---|
| Ballot | fixed options, exponential ElGamal, homomorphic sum | any canonical string: single choice, ranked list, write-ins |
| Published result | counts only | the sorted list of all ballots of each race |
| Who can read a vote | nobody alone (split key: organizer + server) | **the server sees every vote linked to its voter** |
| Privacy toward the public | computational (ElGamal) | **everlasting**: check codes are perfectly hiding |
| Integrity | needs the proofs of decryption | **needs no trust**: one public equation per race |
| Key ceremony, secrets to keep | yes (`a`, `w`) | none |

The server can therefore read and leak votes, but it cannot change, add or drop a vote without the public equation failing. Coercion resistance and receipt-freeness are not goals: each voter keeps $(\text{ballot}, r)$, which proves their vote.

## 2. Notation and encodings

- Group $\mathbb{G}$: **NIST P-384** (FIPS 186-5, SEC 2), prime order $q$ (cofactor 1), written additively. NG/1 used ristretto255; NG/2 moved to P-384 in December 2026, after the NSA advisory of 2 December 2026 that keeps only P-384 and P-521 among elliptic curves.
- **Point**: its compressed SEC1 encoding, 49 bytes: `02` or `03` (the parity of $y$) followed by $x$ as 48 bytes big-endian. Decoding MUST reject any other prefix, $x \ge p$, an $x$ with no point on the curve, and the identity (which has no encoding). In JSON: lowercase hex, 98 characters.
- **Scalar**: an integer in $[0, q)$ as **48 bytes big-endian**. Decoding MUST reject values $\ge q$. In JSON: lowercase hex of those 48 bytes (96 characters).
- `u32(n)`: 4 bytes, big-endian. `lp(x)` = `u32(len(x)) ‖ x`, where a string is its UTF-8 bytes.
- `BE(b)`: the bytes $b$ read as a big-endian integer.
- Identifiers `election`, `race` and option ids: 1 to 64 characters from `A–Z a–z 0–9 _ -`.
- Voter identifier `voter`: a UTF-8 string of 1 to 128 bytes, no control characters (U+0000–U+001F, U+007F–U+009F), no lone surrogates. In the page it will be the voter's fingerprint (as in LucentVote/1).
- `V` = the ASCII string `LucentVote/NG/2`.
- **Proof bytes** in JSON: base64url without padding (RFC 4648 §5); decoders MUST reject non-canonical base64url.

## 3. Parameters

For a race, with $L$ one of `alpha`, `g`, `h`, `beta/0`, …, `beta/N` (decimal, no leading zeros):

$$
G(L) = \textsf{hash\_to\_curve}\big(\mathrm{lp}(\mathit{election}) \,\|\, \mathrm{lp}(\mathit{race}) \,\|\, \mathrm{lp}(L)\big)
$$

where $\textsf{hash\_to\_curve}$ is the RFC 9380 suite `P384_XMD:SHA-384_SSWU_RO_` (expand\_message\_xmd with SHA-384, two field elements, simplified SWU with $Z = -12$, added) with DST = $V$`/generator-P384_XMD:SHA-384_SSWU_RO_`. Then $\alpha = G(\texttt{alpha})$, $g = G(\texttt{g})$, $h = G(\texttt{h})$, $\beta_j = G(\texttt{beta/}j)$. Nobody knows a discrete-log relation between them; anyone can recompute them. An identity element would abort (probability negligible). The $\beta_j$ do not depend on $N$; a race uses $\beta_0, \dots, \beta_N$.

## 4. Ballots

A ballot is a **canonical JSON** string (UTF-8): keys sorted, no whitespace, strings with no control characters (so the only escapes are `\"` and `\\`):

```
{"choices":[...],"election":"<election>","race":"<race>","version":"LucentVote/NG/2"}
```

- `choices`: list in order of preference, at most 64 entries, no entry twice. Each entry is `{"option":"<option id>"}` or `{"write_in":"<text>"}` (1 to 256 bytes, no control characters, no leading or trailing whitespace; the voter's software MUST normalize it to Unicode NFC). Single choice = one entry; ranked ballot = several; **blank** = `[]`.
- A verifier MUST reject a ballot that does not parse to exactly these four keys, has another version, election or race, or is not byte-identical to its canonical re-serialization. It does not check NFC.
- No salt: equal ballots are equal strings, and power sums handle repeated values.

$$
m = \mathrm{BE}\big(\mathrm{SHA\text{-}384}(\mathrm{lp}(V\|\texttt{/ballot}) \,\|\, \mathrm{lp}(\mathit{election}) \,\|\, \mathrm{lp}(\mathit{race}) \,\|\, \mathrm{lp}(\text{ballot}))\big) \bmod q .
$$

## 5. Check code and proof of well-formedness

The voter's device picks $r \in \mathbb{Z}_q$ at random and computes

$$
c = r\,\alpha + \sum_{j=0}^{N} m^j \beta_j .
$$

**Commitments.** With $x_j = m^j$ and $s_1, \dots, s_N$ random: $C_j = x_j\,g + s_j\,h$ for $j = 1..N$. Let $t_j = s_j - m\,s_{j-1}$ for $j = 2..N$.

**Relations** (one linear Sigma protocol, witnesses $m, r, x_2..x_N, s_1..s_N, t_2..t_N$; $x_1$ stands for $m$):

$$
\begin{aligned}
\text{(A}_j\text{)}\quad & C_j = x_j\,g + s_j\,h && j = 1..N\\
\text{(B}_j\text{)}\quad & C_j = m\,C_{j-1} + t_j\,h && j = 2..N\\
\text{(D)}\quad & c - \beta_0 = r\,\alpha + \textstyle\sum_{j=1}^{N} x_j\,\beta_j
\end{aligned}
$$

(A$_j$) and (B$_j$) together give $x_j = m\,x_{j-1}$ (else $g, h$ have a known relation), so $x_j = m^j$, and (D) says $c$ is well formed with coefficient exactly 1 on $\beta_0$.

**Prover.** Nonces $k_m, k_r, k_{x,2..N}, k_{s,1..N}, k_{t,2..N}$ ($k_{x,1}$ stands for $k_m$):

$$
A_j = k_{x,j}\,g + k_{s,j}\,h, \qquad B_j = k_m\,C_{j-1} + k_{t,j}\,h, \qquad D = k_r\,\alpha + \textstyle\sum_{j=1}^{N} k_{x,j}\,\beta_j ,
$$

$$
e = \mathrm{BE}\big(\mathrm{SHA\text{-}512}(\mathrm{lp}(V\|\texttt{/challenge}) \| \mathrm{lp}(\mathit{election}) \| \mathrm{lp}(\mathit{race}) \| \mathrm{lp}(\mathit{voter}) \| \mathrm{u32}(N) \| \alpha \| g \| h \| \beta_0 \| \dots \| \beta_N \| c \| C_1..C_N \| A_1..A_N \| B_2..B_N \| D)\big) \bmod q ,
$$

all points as 49-byte encodings; then $z_w = k_w + e\,w$ for every witness $w$.

**Proof bytes** (exactly $3N \cdot (49 + 48) = 291N$ bytes):

```
C_1..C_N ‖ A_1..A_N ‖ B_2..B_N ‖ D ‖ z_m ‖ z_r ‖ z_x[2..N] ‖ z_s[1..N] ‖ z_t[2..N]
   N          N         N-1      1    ---------------- 3N scalars ----------------
```

**Verifier.** Decode everything (canonical, MUST reject otherwise), recompute $e$, and check

$$
\begin{aligned}
z_{x,j}\,g + z_{s,j}\,h &= A_j + e\,C_j, \\
z_m\,C_{j-1} + z_{t,j}\,h &= B_j + e\,C_j, \\
z_r\,\alpha + \textstyle\sum_{j\ge1} z_{x,j}\,\beta_j &= D + e\,(c - \beta_0).
\end{aligned}
$$

The commitments are sent (not only $e$) so that all $2N$ equations, and those of every ballot of a race, can be checked at once: each equation is multiplied by an independent random 128-bit weight chosen by the verifier, everything is summed, and **one multi-scalar multiplication** must give the identity (error probability $\le 2^{-128}$ per check, for points already decoded into the prime-order group). Checking the equations one by one is equivalent.

The transcript binds the protocol version, election, race, voter and $N$; a proof cannot be moved to another voter, race, election or size. The prover's randomness is drawn in the order $r, s_1..s_N, k_m, k_r, k_{x,2..N}, k_{s,1..N}, k_{t,2..N}$ (this matters only for the deterministic test vectors).

## 6. Submission (server)

The voter sends, over TLS, for each race they vote in: `{ "ballot", "r", "c", "proof" }`, authenticated by their personal link. The server MUST:

1. check that the voting period is open, the voter is eligible, the race exists, and the voter has no ballot yet in that race;
2. parse the ballot (section 4), recompute $c$ from (ballot, $r$) and compare;
3. verify the proof for this voter;
4. reject a $c$ already on the board for that race;
5. append `{ voter, c, proof }` to the public board at once, and keep (ballot, $r$) privately.

## 7. Tally

At closing, for each race, the server publishes the ballots sorted by their UTF-8 bytes, and $r^+ = \sum_i r_i \bmod q$.

## 8. Universal verification (anyone)

Public transcript (JSON):

```
{ "protocol": "LucentVote/NG/2", "election": "...", "N": 300, "eligible": [voter, ...],
  "races": [ { "race": "...", "codes": [ { "voter", "c", "proof" }, ... ],
               "tally": { "ballots": [ "...", ... ], "r_plus": "<scalar hex>" } }, ... ] }
```

`eligible` is optional; if present it MUST have exactly $N$ distinct entries. Race ids MUST be distinct. For each race:

1. every voter id is valid, appears at most once, and is eligible (if `eligible` is given);
2. check codes are pairwise distinct;
3. every proof verifies (section 5);
4. number of ballots $n$ = number of check codes, and $n \le N$;
5. ballots are valid (section 4) and sorted by UTF-8 bytes;
6. with $m_i$ the hashes of the published ballots and $P_j = \sum_i m_i^{\,j} \bmod q$ ($P_0 = n$):

$$
\sum_i c_i \;=\; r^+\alpha + \sum_{j=0}^{N} P_j\,\beta_j . \tag{1}
$$

Since $n \le N < q$, the power sums $P_0..P_N$ determine the multiset $\{m_i\}$ (Newton–Girard identities), so (1) holds only if the published multiset is exactly the multiset of ballots behind the check codes, unless someone found a discrete-log relation among $\alpha, \beta_0..\beta_N$ or a SHA-256 collision. Results are then recounted from the published ballots with the published rules.

## 9. Individual verification

The voter's device keeps (ballot, $r$) for each race (the *comprovante*). With independent software the voter recomputes $c$, finds it next to their voter id on the board, and finds their ballot in the published list.

## 10. Notes

- **Everlasting privacy toward the public**: $c$ and the $C_j$ are perfectly hiding and the proof is zero-knowledge, so the board reveals nothing about who voted what beyond the published multiset, even to an unbounded adversary. This needs a private channel to the server; over the Internet, TLS (with post-quantum key exchange where available) is a practical substitute.
- **Leaks**: who voted in which race, and when. Ballot length does not leak before the tally ($m$ and $c$ have fixed size).
- **Size and cost** grow linearly in $N$ per ballot and quadratically per race. Measured in Node 22 (`tests/tools/bench_ng.mjs`), NG/2 on P-384: proof $291N$ bytes (28 KiB at $N = 100$); build 0.65 s and server check 0.3 s per ballot at $N = 100$; public verification of a full race of 100 ballots 12 s (NG/1 on ristretto255: proofs $192N$ bytes, 10 s). Equation (1) alone takes 0.1 s at $N = 100$.

## 11. Test vectors

`tests/fixtures/ng_vectors.json`, generated by `tests/tools/gen_ng_vectors.mjs` with deterministic randomness: the $k$-th scalar is $\mathrm{LE}(\mathrm{SHA\text{-}512}(\mathrm{lp}(V\|\texttt{/test-rng}) \| \mathrm{lp}(\mathit{seed}) \| \mathrm{u32}(k))) \bmod q$, with seed `election/race/voter`. They contain the generators, $m$, $r$, $c$ and proof of every ballot, valid transcripts ($N$ = 1, 2, 5, 20; repeated ballots; two races, skipped races, ranked ballots, write-ins, blank) and invalid transcripts that MUST be rejected. Production code MUST use a cryptographic random generator.

## 12. The demo: page, board and server

Page `/votacao-ng/` (`votacao-ng/index.html`, `core.mjs`, `ng.mjs`, `verifica.mjs`, importing `/votacao/vendor/noble.mjs` and the generic helpers of `/votacao/core.mjs`). Worker routes `/api/votacao-ng/<election>/…` → Durable Object class `Eleicao` (SQLite), one per election; `<election>` is 16 random bytes, base64url (22 characters), and is the election id of sections 3–5. Limits as in LucentVote/1: 20 voters, up to 100 with a release code; at most 10 races of 2 to 20 options (1 if write-ins are allowed).

| Link | Who | Can |
|---|---|---|
| `#e=<election>&a=<m>` | organizer | edit the voter list until voting opens, open, close and tally; resend voter links |
| `#e=<election>&v=<s>` | voter | cast one ballot paper (one ballot per race voted in), keep the receipt |
| `#e=<election>` | anyone | read and verify the board, download the *ata* |

From the organizer secret `m` (32 bytes), with HMAC-SHA-256 and labels `LucentVote/NG/2/…`: the control token `t` (the server stores SHA-256(`t`)), the key `kr` that encrypts the private part of the roll (AES-GCM), and the voter secrets `s_i` (16 bytes). Voter id on the board: `f = first 16 bytes of SHA-256("LucentVote/NG/1/eleitor" ‖ s)`, hex.

**Board.** An append-only list of events with the hash chain of LucentVote/1 (section 5 of spec/VOTACAO.md):

| Event | Content | When |
|---|---|---|
| `criada` | `eid`, title, organizer's name, display (`nomes` or `digitais`), limit, SHA-256(`t`), the races, optional planned closing time `fim` | first |
| `eleitor-incluido` / `eleitor-excluido` | voter number, `f`, name (in `nomes` mode), private part | before `aberta` |
| `aberta` | $N$ and the frozen roll (sorted `f`), $N$ = its size | once |
| `cedula` | `f` and, for each race voted in, `{race, c, proof}` | while open; one per voter |
| `encerrada` | `auto: true` if closed at `fim` by the server's alarm | once |
| `apurada` | for every race, in order: sorted ballots and $r^+$ | right after `encerrada` |

Every page verifies the whole board: the chain, the rules above, every proof (in a Web Worker, with progress), and at `apurada` the checks of section 8 for every race with eligible = the frozen roll. A failure shows *O quadro não confere* with the reason. *Baixar a ata* downloads `{format, election, events, transcript}`; `tools/ng_verify.py` reads it directly, and with `--receipt` also checks a voter's receipt.

**Server.** It checks each event before storing it (the same code as the pages). On a ballot paper it applies section 6 to every race and also checks that the choices follow the race's rules (single choice: at most one; write-ins only where allowed, at most one; a race with `blank: false` must appear on every ballot paper with at least one choice). It keeps (ballot, $r$) in a private SQLite table, never served; when it closes it publishes `apurada` and deletes that table in the same step. Deletion of everything as in spec/VOTACAO.md section 8, counted from the last event; an alarm closes the vote at `fim`.

**Voter's device.** It builds the ballots, stores the receipt `{election, voter, races: [{race, ballot, r, c}]}` in local storage before sending, shows the check codes (first 40 bits of the $x$ coordinate, i.e. bytes 1–5 of the encoding, in Crockford Base32), and offers it for download. After the tally it checks that every code is on the board next to the voter and every ballot is in the published list. $r$ exists only there and on the server until the tally.
