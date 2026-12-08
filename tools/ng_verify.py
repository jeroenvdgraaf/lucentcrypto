#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Copyright (C) 2026 Jeroen van de Graaf
"""Independent verifier for LucentVote/NG/2 election transcripts (spec/VOTACAO-NG.md).

Standard library only. P-384 and RFC 9380 hash-to-curve are implemented here from the standards, not
shared with the JavaScript code, so that the two implementations check each other.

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

VERSION = "LucentVote/NG/2"
PB, SB = 49, 48   # compressed point, scalar
MAX_N, MAX_CHOICES, MAX_WRITE_IN, MAX_VOTER_ID = 100000, 64, 256, 128
ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
CONTROL = re.compile("[\u0000-\u001f\u007f-\u009f]")

# ---------------------------------------------------------------- field and curve (P-384, SEC 2 / FIPS 186-5)
p = 2**384 - 2**128 - 2**96 + 2**32 - 1
q = 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973
A_ = p - 3
B_ = 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef
GX = 0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7
GY = 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f
assert (GY * GY - GX ** 3 - A_ * GX - B_) % p == 0
assert p % 4 == 3

# Points in Jacobian coordinates (X, Y, Z): x = X/Z^2, y = Y/Z^3; Z = 0 is the identity.
IDENTITY = (1, 1, 0)


def double(P):
    X1, Y1, Z1 = P
    if Z1 == 0 or Y1 == 0:
        return IDENTITY
    delta = Z1 * Z1 % p          # dbl-2001-b, a = -3
    gamma = Y1 * Y1 % p
    beta = X1 * gamma % p
    alpha = 3 * (X1 - delta) * (X1 + delta) % p
    X3 = (alpha * alpha - 8 * beta) % p
    Z3 = ((Y1 + Z1) ** 2 - gamma - delta) % p
    Y3 = (alpha * (4 * beta - X3) - 8 * gamma * gamma) % p
    return (X3, Y3, Z3)


def add(P, Q):
    X1, Y1, Z1 = P
    X2, Y2, Z2 = Q
    if Z1 == 0:
        return Q
    if Z2 == 0:
        return P
    Z1Z1, Z2Z2 = Z1 * Z1 % p, Z2 * Z2 % p
    U1, U2 = X1 * Z2Z2 % p, X2 * Z1Z1 % p
    S1, S2 = Y1 * Z2 % p * Z2Z2 % p, Y2 * Z1 % p * Z1Z1 % p
    if U1 == U2:
        return double(P) if S1 == S2 else IDENTITY
    H, R = (U2 - U1) % p, (S2 - S1) % p
    HH = H * H % p
    HHH = H * HH % p
    V = U1 * HH % p
    X3 = (R * R - HHH - 2 * V) % p
    Y3 = (R * (V - X3) - S1 * HHH) % p
    Z3 = H * Z1 % p * Z2 % p
    return (X3, Y3, Z3)


def neg(P):
    X, Y, Z = P
    return (X, (-Y) % p, Z)


def affine(P):
    X, Y, Z = P
    if Z == 0:
        raise ValueError("identity")
    zi = pow(Z, -1, p)
    zi2 = zi * zi % p
    return X * zi2 % p, Y * zi2 % p * zi % p


def equal(P, Q):
    if P[2] == 0 or Q[2] == 0:
        return P[2] == 0 and Q[2] == 0
    X1, Y1, Z1 = P
    X2, Y2, Z2 = Q
    Z1Z1, Z2Z2 = Z1 * Z1 % p, Z2 * Z2 % p
    return X1 * Z2Z2 % p == X2 * Z1Z1 % p and Y1 * Z2 * Z2Z2 % p == Y2 * Z1 * Z1Z1 % p


def sqrt(a):
    """Square root mod p (p = 3 mod 4); None if a is not a square."""
    r = pow(a, (p + 1) // 4, p)
    return r if r * r % p == a % p else None


def decode(b):
    """Compressed SEC1 (0x02/0x03 || x, 49 bytes). Raises ValueError for anything else, including the identity."""
    if len(b) != 49 or b[0] not in (2, 3):
        raise ValueError("point encoding")
    x = int.from_bytes(b[1:], "big")
    if x >= p:
        raise ValueError("non-canonical point")
    y = sqrt((x ** 3 + A_ * x + B_) % p)
    if y is None:
        raise ValueError("invalid point")
    if y & 1 != b[0] & 1:
        y = p - y
    return (x, y, 1)


def encode(P):
    x, y = affine(P)
    return bytes([2 | (y & 1)]) + x.to_bytes(48, "big")


# RFC 9380: P384_XMD:SHA-384_SSWU_RO_ (expand_message_xmd with SHA-384, L = 72, simplified SWU with Z = -12, h = 1).
def expand_message_xmd(msg, dst, n):
    if len(dst) > 255:
        raise ValueError("DST too long")
    b_in, r_in = 48, 128
    ell = -(-n // b_in)
    if ell > 255:
        raise ValueError("too long")
    dst_prime = dst + bytes([len(dst)])
    b0 = hashlib.sha384(bytes(r_in) + msg + n.to_bytes(2, "big") + b"\x00" + dst_prime).digest()
    bs = [hashlib.sha384(b0 + b"\x01" + dst_prime).digest()]
    for i in range(2, ell + 1):
        bs.append(hashlib.sha384(bytes(x ^ y for x, y in zip(b0, bs[-1])) + bytes([i]) + dst_prime).digest())
    return b"".join(bs)[:n]


def _sswu(u):
    Z = p - 12
    tv1 = (Z * Z % p * pow(u, 4, p) + Z * u * u) % p
    tv1 = pow(tv1, -1, p) if tv1 else 0
    if tv1 == 0:
        x1 = B_ * pow(Z * A_ % p, -1, p) % p
    else:
        x1 = (-B_) * pow(A_, -1, p) % p * (1 + tv1) % p
    y = sqrt((x1 ** 3 + A_ * x1 + B_) % p)
    x = x1
    if y is None:
        x = Z * u * u % p * x1 % p
        y = sqrt((x ** 3 + A_ * x + B_) % p)
        assert y is not None
    if (u & 1) != (y & 1):
        y = p - y
    return (x, y, 1)


def hash_to_curve(msg, dst):
    b = expand_message_xmd(msg, dst, 2 * 72)
    u0, u1 = int.from_bytes(b[:72], "big") % p, int.from_bytes(b[72:], "big") % p
    return add(_sswu(u0), _sswu(u1))


_rfc = affine(hash_to_curve(b"abc", b"QUUX-V01-CS02-with-P384_XMD:SHA-384_SSWU_RO_"))   # RFC 9380 J.3.1
assert _rfc[0] == int("e02fc1a5f44a7519419dd314e29863f30df55a514da2d655775a81d413003c4d"
                      "4e7fd59af0826dfaad4200ac6f60abe1", 16), "RFC 9380 hash_to_curve vector"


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
    windows = (384 + c - 1) // c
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
    if len(b) != 48:
        raise ValueError("scalar length")
    k = int.from_bytes(b, "big")
    if k >= q:
        raise ValueError("non-canonical scalar")
    return k


def scalar_from_hex(h):
    if not isinstance(h, str) or not re.fullmatch(r"[0-9a-f]{96}", h):
        raise ValueError("scalar")
    return scalar_from_bytes(bytes.fromhex(h))


def point_from_hex(h):
    if not isinstance(h, str) or not re.fullmatch(r"0[23][0-9a-f]{96}", h):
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
    P = hash_to_curve(lp(election) + lp(race) + lp(label), (VERSION + "/generator-P384_XMD:SHA-384_SSWU_RO_").encode())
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
    d = hashlib.sha384(lp(VERSION + "/ballot") + lp(election) + lp(race) + lp(ballot)).digest()
    return int.from_bytes(d, "big") % q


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
    return int.from_bytes(h.digest(), "big") % q


def proof_length(N):
    return 3 * N * (PB + SB)


def add_terms(acc, P, voter, c_hex, proof_b64):
    """Adds the randomly weighted relations of one proof to the accumulator (batch verification)."""
    N = P.N
    raw = unb64u(proof_b64)
    if len(raw) != proof_length(N):
        raise ValueError("proof length")
    enc = [raw[PB * i:PB * i + PB] for i in range(3 * N)]
    Cb, Ab, Bb, Db = enc[:N], enc[N:2 * N], enc[2 * N:3 * N - 1], enc[3 * N - 1]
    o = 3 * N * PB
    z = [scalar_from_bytes(raw[o + SB * i:o + SB * i + SB]) for i in range(3 * N)]
    C, A, B, Dp = [decode(x) for x in Cb], [decode(x) for x in Ab], [decode(x) for x in Bb], decode(Db)
    c_bytes = bytes.fromhex(c_hex) if isinstance(c_hex, str) and re.fullmatch(r"0[23][0-9a-f]{96}", c_hex) else None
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
        yield int.from_bytes(hashlib.sha512(lp(VERSION + "/test-rng") + lp(seed) + u32(k)).digest(), "big") % q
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
    raw = b"".join(Cb + Ab + Bb + [Db] + [k.to_bytes(SB, "big") for k in z])
    return {"ballot": ballot, "r": r.to_bytes(SB, "big").hex(), "c": cb.hex(),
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
