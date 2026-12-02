# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Jeroen van de Graaf
"""tools/ng_verify.py: independent Python verifier for LucentVote/NG/1, against the JS test vectors."""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import ng_verify as V  # noqa: E402

with open(os.path.join(ROOT, "tests", "fixtures", "ng_vectors.json"), encoding="utf-8") as f:
    VEC = json.load(f)


class Ristretto(unittest.TestCase):
    def test_rfc9496_generator_multiples(self):
        # RFC 9496 Appendix A.1: encodings of 0·B, 1·B, 2·B
        B = V.decode(bytes.fromhex("e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"))
        self.assertEqual(V.encode(V.IDENTITY).hex(), "00" * 32)
        self.assertEqual(V.encode(V.mul(B, 2)).hex(), "6a493210f7499cd17fecb510ae0cea23a110e8d5b901f8acadd3095c73a3b919")
        self.assertEqual(V.encode(V.add(B, B)), V.encode(V.double(B)))
        self.assertTrue(V.equal(V.mul(B, V.q), V.IDENTITY))
        self.assertTrue(V.equal(V.msm([B, V.double(B)], [3, 5]), V.mul(B, 13)))

    def test_bad_encodings(self):
        for b in [
            (V.p).to_bytes(32, "little"),            # s = p, not canonical
            (V.p + 2).to_bytes(32, "little"),        # s >= p
            (1).to_bytes(32, "little"),              # s negative (odd)
            b"\xff" * 32,
            b"\x00" * 31,                            # wrong length
        ]:
            with self.assertRaises(ValueError):
                V.decode(b)

    def test_generators_and_hashes_match_js(self):
        for case in VEC["cases"]:
            tr = case["transcript"]
            for d in case["detail"]:
                P = V.Params(tr["election"], d["race"], tr["N"])
                g = d["generators"]
                self.assertEqual(V.encode(P.alpha).hex(), g["alpha"])
                self.assertEqual(V.encode(P.g).hex(), g["g"])
                self.assertEqual(V.encode(P.h).hex(), g["h"])
                self.assertEqual([V.encode(x).hex() for x in P.beta], g["beta"])
                for s in d["submissions"]:
                    m = V.ballot_hash(tr["election"], d["race"], s["ballot"])
                    self.assertEqual(m.to_bytes(32, "little").hex(), s["m"])
                    self.assertEqual(V.encode(V.check_code(P, m, V.scalar_from_hex(s["r"]))).hex(), s["c"])

    def test_python_prover_reproduces_js_bytes(self):
        for case in VEC["cases"][:3]:  # N = 1, 2, 5 (N = 20 is slow in pure Python)
            tr = case["transcript"]
            for d in case["detail"]:
                P = V.Params(tr["election"], d["race"], tr["N"])
                for s in d["submissions"]:
                    choices = json.loads(s["ballot"])["choices"]
                    self.assertEqual(V.encode_ballot(tr["election"], d["race"], choices), s["ballot"])
                    rng = V.test_rng(tr["election"] + "/" + d["race"] + "/" + s["voter"])
                    got = V.build_ballot(P, s["voter"], s["ballot"], rng)
                    self.assertEqual(got, {k: s[k] for k in ("ballot", "r", "c", "proof")})


class Election(unittest.TestCase):
    def test_vectors_verify(self):
        for case in VEC["cases"]:
            self.assertEqual(V.verify_election(case["transcript"]), [], case["name"])

    def test_invalid_vectors_rejected(self):
        for case in VEC["invalid"]:
            self.assertNotEqual(V.verify_election(case["transcript"]), [], case["name"])

    def test_more_tampering(self):
        base = VEC["cases"][2]["transcript"]  # N5-mixed
        cons = 1                               # race "conselho"

        def rejects(f):
            t = copy.deepcopy(base)
            f(t)
            self.assertNotEqual(V.verify_election(t), [])

        def flip(t, at):
            raw = bytearray(V.unb64u(t["races"][cons]["codes"][0]["proof"]))
            raw[at] ^= 1
            import base64
            t["races"][cons]["codes"][0]["proof"] = base64.urlsafe_b64encode(bytes(raw)).decode().rstrip("=")
        for at in (0, 32 * 5, 32 * 15 + 7, 192 * 5 - 1):
            rejects(lambda t: flip(t, at))
        rejects(lambda t: t["races"][cons]["codes"][0].update(voter="eleitor-005"))
        rejects(lambda t: t["races"][cons]["tally"]["ballots"].pop(0))
        rejects(lambda t: t.update(election="outra"))
        rejects(lambda t: t["races"][cons].update(race="presidente2"))
        rejects(lambda t: t.update(protocol="LucentVote/NG/2"))
        # count above N: N lowered to the number of codes minus one (eligible list removed)
        rejects(lambda t: (t.pop("eligible"), t.update(N=2)))

    def test_receipt_and_untallied(self):
        case = VEC["cases"][2]
        tr = case["transcript"]
        sub = case["detail"][0]["submissions"][1]
        rc = {"election": tr["election"], "voter": sub["voter"],
              "races": [{"race": case["detail"][0]["race"], "ballot": sub["ballot"], "r": sub["r"], "c": sub["c"]}]}
        self.assertEqual(V.check_receipt(tr, rc), [])
        bad = copy.deepcopy(rc)
        bad["voter"] = "eleitor-001" if sub["voter"] != "eleitor-001" else "eleitor-002"
        self.assertNotEqual(V.check_receipt(tr, bad), [])
        bad = copy.deepcopy(rc)
        bad["races"][0]["ballot"] = V.encode_ballot(tr["election"], rc["races"][0]["race"], [{"option": "clara"}])
        self.assertNotEqual(V.check_receipt(tr, bad), [])
        # before the tally: proofs and codes only
        open_tr = copy.deepcopy(tr)
        for race in open_tr["races"]:
            race["tally"] = None
        self.assertEqual(V.verify_election(open_tr), [])
        self.assertEqual(V.check_receipt(open_tr, rc), [])

    def test_cli(self):
        tool = os.path.join(ROOT, "tools", "ng_verify.py")
        with tempfile.TemporaryDirectory() as d:
            good, bad = os.path.join(d, "good.json"), os.path.join(d, "bad.json")
            with open(good, "w", encoding="utf-8") as f:
                json.dump(VEC["cases"][2]["transcript"], f)
            with open(bad, "w", encoding="utf-8") as f:
                json.dump(VEC["invalid"][0]["transcript"], f)
            r = subprocess.run([sys.executable, tool, good], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("OK", r.stdout)
            r = subprocess.run([sys.executable, tool, bad], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1)
            r = subprocess.run([sys.executable, tool, os.path.join(d, "missing.json")], capture_output=True, text=True)
            self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()
