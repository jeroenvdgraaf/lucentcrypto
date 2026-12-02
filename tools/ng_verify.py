#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Jeroen van de Graaf
"""Independent verifier for LucentVote/NG/1 election transcripts (spec/VOTACAO-NG.md).

Standard library only. ristretto255 (RFC 9496) is implemented here from the RFC, not shared with
the JavaScript code, so that the two implementations check each other.

Usage: python3 tools/ng_verify.py transcript.json [--receipt comprovante.json]
  transcript.json: the public transcript, or the "ata" downloaded from the board page (which contains it).
  --receipt: also checks a voter's receipt (individual verification).
Exit status: 0 = the transcript verifies, 1 = it does not, 2 = usage or file error.
"""
import hashlib
import json
import re
import secrets
import sys

VERSION = "LucentVote/NG/1"
MAX_N, MAX_CHOICES, MAX_WRITE_IN, MAX_VOTER_ID = 100000, 64, 256, 128
ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
CONTROL = re.compile("[\u0000-\u001f\u007f-\u009f]")

# ---------------------------------------------------------------- field and curve (RFC 9496 §4)
p = 2**255 - 19
q = 2**252 + 27742317777372353535851937790883648493
D = (-121665 * pow(121666, -1, p)) % p
D2 = (2 * D) % p


def is_neg(x):
    return x % p & 1


def ct_abs(x):
    x %= p
    return (p - x) % p if x & 1 else x


SQRT_M1 = pow(2, (p - 1) // 4, p)
assert SQRT_M1 * SQRT_M1 % p == p - 1


def sqrt_ratio_m1(u, v):
    u %= p
    v %= p
    v3 = v * v % p * v % p
    v7 = v3 * v3 % p * v % p
    r = u * v3 % p * pow(u * v7 % p, (p - 5) // 8, p) % p
    check = v * r % p * r % p
    correct = check == u
    flipped = check == (-u) % p
    flipped_i = check == (-u * SQRT_M1) % p
    if flipped or flipped_i:
        r = r * SQRT_M1 % p
    return (correct or flipped), ct_abs(r)


# Constants exactly as listed in RFC 9496 §4.1 (a = -1); the asserts check their definitions.
SQRT_AD_MINUS_ONE = 25063068953384623474111414158702152701244531502492656460079210482610430750235
INVSQRT_A_MINUS_D = 54469307008909316920995813868745141605393597292927456921205312896311721017578
ONE_MINUS_D_SQ = 1159843021668779879193775521855586647937357759715417654439879720876111806838
D_MINUS_ONE_SQ = 40440834346308536858101042469323190826248399146238708352240133220865137265952
assert SQRT_M1 == 19681161376707505956807079304988542015446066515923890162744021073123829784752
assert SQRT_AD_MINUS_ONE ** 2 % p == (-D - 1) % p
assert INVSQRT_A_MINUS_D ** 2 * (-1 - D) % p == 1
assert ONE_MINUS_D_SQ == (1 - D * D) % p and D_MINUS_ONE_SQ == (D - 1) ** 2 % p

# Points in extended coordinates (X, Y, Z, T), x = X/Z, y = Y/Z, xy = T/Z.
IDENTITY = (0, 1, 1, 0)


def add(P, Q):
    X1, Y1, Z1, T1 = P
    X2, Y2, Z2, T2 = Q
    A = (Y1 - X1) * (Y2 - X2) % p
    B = (Y1 + X1) * (Y2 + X2) % p
    C = T1 * D2 % p * T2 % p
    Dd = 2 * Z1 * Z2 % p
    E, F, G, H = B - A, Dd - C, Dd + C, B + A
    return (E * F % p, G * H % p, F * G % p, E * H % p)


def double(P):
    X1, Y1, Z1, _ = P
    A = X1 * X1 % p
    B = Y1 * Y1 % p
    C = 2 * Z1 * Z1 % p
    H = A + B
    E = (H - (X1 + Y1) * (X1 + Y1)) % p
    G = A - B
    F = C + G
    return (E * F % p, G * H % p, F * G % p, E * H % p)


def neg(P):
    X, Y, Z, T = P
    return ((-X) % p, Y, Z, (-T) % p)


def equal(P, Q):
    X1, Y1, _, _ = P
    X2, Y2, _, _ = Q
    return (X1 * Y2 - Y1 * X2) % p == 0 or (Y1 * Y2 - X1 * X2) % p == 0


def decode(b):
    """RFC 9496 §4.3.1. Raises ValueError for anything that is not a canonical encoding."""
    if len(b) != 32:
        raise ValueError("point length")
    s = int.from_bytes(b, "little")
    if s >= p or s & 1:
        raise ValueError("non-canonical point")
    ss = s * s % p
    u1 = (1 - ss) % p
    u2 = (1 + ss) % p
    u2_sqr = u2 * u2 % p
    v = (-(D * u1 % p * u1) - u2_sqr) % p
    was_square, invsqrt = sqrt_ratio_m1(1, v * u2_sqr)
    den_x = invsqrt * u2 % p
    den_y = invsqrt * den_x % p * v % p
    x = ct_abs(2 * s * den_x)
    y = u1 * den_y % p
    t = x * y % p
    if not was_square or is_neg(t) or y == 0:
        raise ValueError("invalid point")
    return (x, y, 1, t)


def encode(P):
    """RFC 9496 §4.3.2."""
    x0, y0, z0, t0 = P
    u1 = (z0 + y0) * (z0 - y0) % p
    u2 = x0 * y0 % p
    _, invsqrt = sqrt_ratio_m1(1, u1 * u2 % p * u2)
    den1 = invsqrt * u1 % p
    den2 = invsqrt * u2 % p
    z_inv = den1 * den2 % p * t0 % p
    ix0 = x0 * SQRT_M1 % p
    iy0 = y0 * SQRT_M1 % p
    enchanted = den1 * INVSQRT_A_MINUS_D % p
    rotate = is_neg(t0 * z_inv)
    x, y, den_inv = (iy0, ix0, enchanted) if rotate else (x0, y0, den2)
    if is_neg(x * z_inv):
        y = (-y) % p
    s = ct_abs(den_inv * (z0 - y))
    return s.to_bytes(32, "little")


def _map(t):
    """RFC 9496 §4.3.4, MAP."""
    r = SQRT_M1 * t % p * t % p
    u = (r + 1) * ONE_MINUS_D_SQ % p
    v = (-1 - r * D) * (r + D) % p
    was_square, s = sqrt_ratio_m1(u, v)
    s_prime = (-ct_abs(s * t)) % p
    if not was_square:
        s = s_prime
    c = (p - 1) if was_square else r
    n = (c * (r - 1) % p * D_MINUS_ONE_SQ - v) % p
    w0 = 2 * s * v % p
    w1 = n * SQRT_AD_MINUS_ONE % p
    w2 = (1 - s * s) % p
    w3 = (1 + s * s) % p
    return (w0 * w3 % p, w2 * w1 % p, w1 * w3 % p, w0 * w2 % p)


def from_uniform_bytes(b):
    """RFC 9496 §4.3.4: 64 uniform bytes to a group element."""
    assert len(b) == 64
    mask = (1 << 255) - 1
    t1 = (int.from_bytes(b[:32], "little") & mask) % p
    t2 = (int.from_bytes(b[32:], "little") & mask) % p
    return add(_map(t1), _map(t2))


def mul(P, k):
    k %= q
    R = IDENTITY
    for bit in bin(k)[2:] if k else "":
        R = double(R)
        if bit == "1":
            R = add(R, P)
    return R


def msm(points, scalars):
    """Pippenger (bucket) multi-scalar multiplication. Public data only."""
    pairs = [(P, k % q) for P, k in zip(points, scalars) if k % q]
    if not pairs:
        return IDENTITY
    n = len(pairs)
    c = 1 if n < 4 else 3 if n < 32 else 5 if n < 512 else 7
    windows = (253 + c - 1) // c
    acc = IDENTITY
    for w in reversed(range(windows)):
        for _ in range(c):
            acc = double(acc)
        buckets = [None] * (1 << c)
        for P, k in pairs:
            d = (k >> (w * c)) & ((1 << c) - 1)
            if d:
                buckets[d] = P if buckets[d] is None else add(buckets[d], P)
        running, total = IDENTITY, IDENTITY
        for d in range((1 << c) - 1, 0, -1):
            if buckets[d] is not None:
                running = add(running, buckets[d])
            total = add(total, running)
        acc = add(acc, total)
    return acc


# ---------------------------------------------------------------- encodings
def u32(n):
    return n.to_bytes(4, "big")


def lp(x):
    b = x.encode("utf-8") if isinstance(x, str) else x
    return u32(len(b)) + b


def scalar_from_bytes(b):
    if len(b) != 32:
        raise ValueError("scalar length")
    k = int.from_bytes(b, "little")
    if k >= q:
        raise ValueError("non-canonical scalar")
    return k


def scalar_from_hex(h):
    if not isinstance(h, str) or not re.fullmatch(r"[0-9a-f]{64}", h):
        raise ValueError("scalar")
    return scalar_from_bytes(bytes.fromhex(h))


def point_from_hex(h):
    if not isinstance(h, str) or not re.fullmatch(r"[0-9a-f]{64}", h):
        raise ValueError("point")
    return decode(bytes.fromhex(h))


def unb64u(s):
    import base64
    if not isinstance(s, str) or not re.fullmatch(r"[A-Za-z0-9_-]*", s) or len(s) % 4 == 1:
        raise ValueError("base64url")
    b = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    if base64.urlsafe_b64encode(b).decode().rstrip("=") != s:
        raise ValueError("base64url")
    return b


def text_ok(s, maximum):
    if not isinstance(s, str) or not s or CONTROL.search(s):
        return False
    try:
        return len(s.encode("utf-8")) <= maximum
    except UnicodeEncodeError:  # lone surrogates
        return False


def check_id(s, what):
    if not isinstance(s, str) or not ID.match(s):
        raise ValueError("invalid " + what)


def check_voter_id(s):
    if not text_ok(s, MAX_VOTER_ID):
        raise ValueError("invalid voter id")


# ---------------------------------------------------------------- parameters, ballots
def generator(election, race, label):
    P = from_uniform_bytes(hashlib.sha512(lp(VERSION + "/generator") + lp(election) + lp(race) + lp(label)).digest())
    if equal(P, IDENTITY):
        raise ValueError("identity generator")
    return P


class Params:
    def __init__(self, election, race, N):
        check_id(election, "election id")
        check_id(race, "race id")
        if not isinstance(N, int) or isinstance(N, bool) or not 1 <= N <= MAX_N:
            raise ValueError("invalid N")
        self.election, self.race, self.N = election, race, N
        self.alpha = generator(election, race, "alpha")
        self.g = generator(election, race, "g")
        self.h = generator(election, race, "h")
        self.beta = [generator(election, race, "beta/%d" % j) for j in range(N + 1)]
        self.gen_bytes = b"".join(encode(P) for P in [self.alpha, self.g, self.h] + self.beta)


def canon(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def check_choices(ch):
    if not isinstance(ch, list) or len(ch) > MAX_CHOICES:
        raise ValueError("choices")
    seen = set()
    for c in ch:
        if not isinstance(c, dict) or len(c) != 1:
            raise ValueError("choice")
        (k, v), = c.items()
        if k == "option":
            check_id(v, "option id")
        elif k == "write_in":
            if not text_ok(v, MAX_WRITE_IN) or v != v.strip():
                raise ValueError("write-in")
        else:
            raise ValueError("choice")
        if (k, v) in seen:
            raise ValueError("repeated choice")
        seen.add((k, v))


def parse_ballot(election, race, s):
    if not isinstance(s, str):
        raise ValueError("ballot")
    try:
        if len(s.encode("utf-8")) > 16384:
            raise ValueError("ballot")
        o = json.loads(s)
    except (UnicodeEncodeError, json.JSONDecodeError):
        raise ValueError("ballot is not JSON")
    if not isinstance(o, dict) or sorted(o) != ["choices", "election", "race", "version"]:
        raise ValueError("ballot fields")
    if o["version"] != VERSION or o["election"] != election or o["race"] != race:
        raise ValueError("ballot for another version, election or race")
    check_choices(o["choices"])
    if canon(o) != s:
        raise ValueError("ballot is not canonical")
    return o


def encode_ballot(election, race, choices):
    """Same output as encodeBallot in votacao-ng/ng.mjs (write-ins must already be NFC and trimmed)."""
    check_choices(choices)
    return canon({"choices": choices, "election": election, "race": race, "version": VERSION})


def ballot_hash(election, race, ballot):
    d = hashlib.sha256(lp(VERSION + "/ballot") + lp(election) + lp(race) + lp(ballot)).digest()
    return int.from_bytes(d, "little") % q


def check_code(P, m, r):
    xs = [pow(m, j, q) for j in range(P.N + 1)]
    return msm([P.alpha] + P.beta, [r] + xs)


# ---------------------------------------------------------------- proofs
def challenge(P, voter, c, C, A, B, Dp):
    h = hashlib.sha512()
    for part in [lp(VERSION + "/challenge"), lp(P.election), lp(P.race), lp(voter), u32(P.N), P.gen_bytes, c]:
        h.update(part)
    for X in C + A + B + [Dp]:
        h.update(X)
    return int.from_bytes(h.digest(), "little") % q


def proof_length(N):
    return 192 * N


def add_terms(acc, P, voter, c_hex, proof_b64):
    """Adds the randomly weighted relations of one proof to the accumulator (batch verification)."""
    N = P.N
    raw = unb64u(proof_b64)
    if len(raw) != proof_length(N):
        raise ValueError("proof length")
    enc = [raw[32 * i:32 * i + 32] for i in range(6 * N)]
    Cb, Ab, Bb, Db = enc[:N], enc[N:2 * N], enc[2 * N:3 * N - 1], enc[3 * N - 1]
    z = [scalar_from_bytes(x) for x in enc[3 * N:]]
    C, A, B, Dp = [decode(x) for x in Cb], [decode(x) for x in Ab], [decode(x) for x in Bb], decode(Db)
    c_bytes = bytes.fromhex(c_hex) if isinstance(c_hex, str) and re.fullmatch(r"[0-9a-f]{64}", c_hex) else None
    if c_bytes is None:
        raise ValueError("check code")
    c = decode(c_bytes)
    e = challenge(P, voter, c_bytes, Cb, Ab, Bb, Db)
    zm, zr = z[0], z[1]
    zx = [None, zm] + z[2:N + 1]
    zs = [None] + z[N + 1:2 * N + 1]
    zt = [None, None] + z[2 * N + 1:]
    gen, pts, sc = acc["gen"], acc["pts"], acc["sc"]   # gen: 0 alpha, 1 g, 2 h, 3+j beta_j
    rnd = lambda: secrets.randbits(128) | 1
    cC = [0] * (N + 1)
    for j in range(1, N + 1):          # zx_j g + zs_j h - e C_j - A_j = 0
        w = rnd()
        gen[1] += w * zx[j]
        gen[2] += w * zs[j]
        cC[j] -= w * e
        pts.append(A[j - 1]); sc.append(-w)
    for j in range(2, N + 1):          # z_m C_{j-1} + zt_j h - e C_j - B_j = 0
        w = rnd()
        cC[j - 1] += w * zm
        gen[2] += w * zt[j]
        cC[j] -= w * e
        pts.append(B[j - 2]); sc.append(-w)
    w = rnd()                          # z_r alpha + sum zx_j beta_j - e (c - beta_0) - D = 0
    gen[0] += w * zr
    for j in range(1, N + 1):
        gen[3 + j] += w * zx[j]
    gen[3] += w * e
    pts.append(c); sc.append(-w * e)
    pts.append(Dp); sc.append(-w)
    for j in range(1, N + 1):
        pts.append(C[j - 1]); sc.append(cC[j])


def verify_proofs(P, items):
    try:
        acc = {"gen": [0] * (P.N + 4), "pts": [], "sc": []}
        for it in items:
            check_voter_id(it["voter"])
            add_terms(acc, P, it["voter"], it["c"], it["proof"])
        total = msm([P.alpha, P.g, P.h] + P.beta + acc["pts"], acc["gen"] + acc["sc"])
        return equal(total, IDENTITY)
    except (ValueError, KeyError, TypeError):
        return False


def utf8_key(s):
    return s.encode("utf-8")


def power_sums(N, ms):
    P = [0] * (N + 1)
    for m in ms:
        x = 1
        for j in range(N + 1):
            P[j] = (P[j] + x) % q
            x = x * m % q
    return P


def verify_race(P, race, eligible=None):
    problems = []
    try:
        codes, T = race["codes"], race["tally"]   # tally null: not tallied yet (proofs and codes only)
        if not isinstance(codes, list) or not (T is None or isinstance(T, dict) and isinstance(T.get("ballots"), list)):
            raise ValueError("malformed race")
        ids, cs = set(), set()
        for x in codes:
            try:
                check_voter_id(x["voter"])
            except (ValueError, KeyError, TypeError):
                problems.append("invalid voter id")
                continue
            if x["voter"] in ids:
                problems.append("voter %s has two check codes" % x["voter"])
            ids.add(x["voter"])
            if eligible is not None and x["voter"] not in eligible:
                problems.append("voter %s is not eligible" % x["voter"])
            if x.get("c") in cs:
                problems.append("repeated check code %s" % x.get("c"))
            cs.add(x.get("c"))
        if not verify_proofs(P, codes):
            problems.append("a proof of well-formedness does not verify")
        if T is None:
            if len(codes) > P.N:
                problems.append("more check codes (%d) than eligible voters (%d)" % (len(codes), P.N))
            return problems
        ballots = T["ballots"]
        n = len(ballots)
        if n != len(codes):
            problems.append("number of ballots (%d) differs from number of check codes (%d)" % (n, len(codes)))
        if n > P.N:
            problems.append("more ballots (%d) than eligible voters (%d)" % (n, P.N))
        try:
            if [utf8_key(b) for b in ballots] != sorted(utf8_key(b) for b in ballots):
                problems.append("ballots are not sorted")
        except (UnicodeEncodeError, AttributeError):
            pass
        ms = []
        for b in ballots:
            try:
                parse_ballot(P.election, P.race, b)
                ms.append(ballot_hash(P.election, P.race, b))
            except ValueError as e:
                problems.append("invalid ballot: %s" % e)
        r_plus = scalar_from_hex(T["r_plus"])
        if len(ms) == n:
            lhs = IDENTITY
            for x in codes:
                lhs = add(lhs, point_from_hex(x["c"]))
            rhs = msm([P.alpha] + P.beta, [r_plus] + power_sums(P.N, ms))
            if not equal(lhs, rhs):
                problems.append("the power-sum equation does not hold: the ballots do not match the check codes")
    except (ValueError, KeyError, TypeError) as e:
        problems.append(str(e))
    return problems


def verify_election(tr):
    """Returns the list of problems; empty means the transcript verifies."""
    problems = []
    try:
        if tr.get("protocol") != VERSION:
            raise ValueError("protocol version")
        check_id(tr.get("election"), "election id")
        N = tr.get("N")
        if not isinstance(N, int) or isinstance(N, bool) or not 1 <= N <= MAX_N:
            raise ValueError("invalid N")
        eligible = None
        if "eligible" in tr:
            el = tr["eligible"]
            if not isinstance(el, list) or len(el) != N:
                raise ValueError("the eligible list must have N entries")
            for v in el:
                check_voter_id(v)
            eligible = set(el)
            if len(eligible) != N:
                raise ValueError("repeated voter id in the eligible list")
        races = tr.get("races")
        if not isinstance(races, list) or not races:
            raise ValueError("no races")
        seen = set()
        for race in races:
            check_id(race.get("race"), "race id")
            if race["race"] in seen:
                raise ValueError("repeated race id")
            seen.add(race["race"])
            for pr in verify_race(Params(tr["election"], race["race"], N), race, eligible):
                problems.append("%s: %s" % (race["race"], pr))
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        problems.append(str(e))
    return problems


# ---------------------------------------------------------------- prover (used only to cross-check test vectors)
def test_rng(seed):
    k = 0
    while True:
        yield int.from_bytes(hashlib.sha512(lp(VERSION + "/test-rng") + lp(seed) + u32(k)).digest(), "little") % q
        k += 1


def build_ballot(P, voter, ballot, rng):
    """Deterministic ballot builder, same draw order as buildBallot in votacao-ng/ng.mjs."""
    parse_ballot(P.election, P.race, ballot)
    N = P.N
    m = ballot_hash(P.election, P.race, ballot)
    x = [pow(m, j, q) for j in range(N + 1)]
    r = next(rng)
    s = [None] + [next(rng) for _ in range(N)]
    t = [None, None] + [(s[j] - m * s[j - 1]) % q for j in range(2, N + 1)]
    C = [add(mul(P.g, x[j]), mul(P.h, s[j])) for j in range(1, N + 1)]
    c = msm([P.alpha] + P.beta, [r] + x)
    km, kr = next(rng), next(rng)
    kx = [None, km] + [next(rng) for _ in range(N - 1)]
    ks = [None] + [next(rng) for _ in range(N)]
    kt = [None, None] + [next(rng) for _ in range(N - 1)]
    A = [add(mul(P.g, kx[j]), mul(P.h, ks[j])) for j in range(1, N + 1)]
    B = [add(mul(C[j - 2], km), mul(P.h, kt[j])) for j in range(2, N + 1)]
    Dp = msm([P.alpha] + P.beta[1:], [kr] + kx[1:])
    Cb, Ab, Bb, Db, cb = [encode(X) for X in C], [encode(X) for X in A], [encode(X) for X in B], encode(Dp), encode(c)
    e = challenge(P, voter, cb, Cb, Ab, Bb, Db)
    z = [(km + e * m) % q, (kr + e * r) % q]
    z += [(kx[j] + e * x[j]) % q for j in range(2, N + 1)]
    z += [(ks[j] + e * s[j]) % q for j in range(1, N + 1)]
    z += [(kt[j] + e * t[j]) % q for j in range(2, N + 1)]
    import base64
    raw = b"".join(Cb + Ab + Bb + [Db] + [k.to_bytes(32, "little") for k in z])
    return {"ballot": ballot, "r": r.to_bytes(32, "little").hex(), "c": cb.hex(),
            "proof": base64.urlsafe_b64encode(raw).decode().rstrip("=")}


def check_receipt(tr, rc):
    """Individual verification: each check code of the receipt is recomputed from (ballot, r), found next to
    the voter, and (if tallied) the ballot is in the published list. Returns the list of problems."""
    problems = []
    if rc.get("election") != tr.get("election"):
        return ["the receipt is for another election"]
    races = {r["race"]: r for r in tr["races"]}
    for x in rc.get("races", []):
        race = races.get(x.get("race"))
        if race is None:
            problems.append("race %s is not in the transcript" % x.get("race"))
            continue
        P = Params(tr["election"], x["race"], tr["N"])
        try:
            c = encode(check_code(P, ballot_hash(tr["election"], x["race"], x["ballot"]), scalar_from_hex(x["r"]))).hex()
        except (ValueError, KeyError, TypeError):
            problems.append("race %s: malformed receipt" % x.get("race"))
            continue
        if c != x.get("c") or not any(y["voter"] == rc.get("voter") and y["c"] == c for y in race["codes"]):
            problems.append("race %s: the check code is not on the board next to this voter" % x["race"])
        if race.get("tally") and x["ballot"] not in race["tally"]["ballots"]:
            problems.append("race %s: the ballot is not in the published list" % x["race"])
    return problems


def load(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    # the page's download ("ata") wraps the transcript together with the event list
    return data["transcript"] if isinstance(data, dict) and isinstance(data.get("transcript"), dict) else data


def main(argv):
    args = argv[1:]
    receipt = None
    if len(args) == 3 and args[1] == "--receipt":
        receipt = args[2]
        args = args[:1]
    if len(args) != 1:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    try:
        tr = load(args[0])
        rc = load(receipt) if receipt else None
    except (OSError, ValueError) as e:
        print("cannot read: %s" % e, file=sys.stderr)
        return 2
    problems = verify_election(tr)
    if not problems and rc is not None:
        problems = check_receipt(tr, rc)
    if problems:
        print("DOES NOT VERIFY")
        for pr in problems:
            print("  - " + pr)
        return 1
    print("OK: election %s, N = %d" % (tr["election"], tr["N"]))
    for race in tr["races"]:
        if not race.get("tally"):
            print("  race %s: %d check codes, not tallied yet" % (race["race"], len(race["codes"])))
            continue
        counts = {}
        for b in race["tally"]["ballots"]:
            first = json.loads(b)["choices"][:1]
            key = "blank" if not first else first[0].get("option") or "write-in: " + first[0]["write_in"]
            counts[key] = counts.get(key, 0) + 1
        print("  race %s: %d ballots; first choices %s" % (race["race"], len(race["tally"]["ballots"]),
                                                          ", ".join("%s %d" % kv for kv in sorted(counts.items()))))
    if rc is not None:
        print("  receipt of voter %s: every check code found%s" % (rc.get("voter"), ", every ballot in the list" if all(r.get("tally") for r in tr["races"]) else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
