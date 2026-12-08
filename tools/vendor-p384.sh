#!/bin/sh
# Rebuilds votacao/vendor/p384.mjs (P-384, RFC 9380 hash-to-curve, pippenger, SHA-2, HMAC) with pinned versions.
set -e
D=$(mktemp -d); cd "$D"
npm init -y >/dev/null
npm i --no-audit --no-fund @noble/curves@2.4.0 @noble/hashes@2.4.0 esbuild@0.25.5 >/dev/null
cat > entry.mjs <<'X'
export { p384, p384_hasher } from "@noble/curves/nist.js";
export { pippenger } from "@noble/curves/abstract/curve.js";
export { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
export { hmac } from "@noble/hashes/hmac.js";
X
npx esbuild entry.mjs --bundle --format=esm --minify --outfile=out.mjs
OUT="$OLDPWD/votacao/vendor/p384.mjs"
{ echo "// @noble/curves 2.4.0 (P-384, hash-to-curve RFC 9380, pippenger) e @noble/hashes 2.4.0 (sha256, sha384, sha512, hmac), de Paul Miller · licença MIT"
  echo "// https://github.com/paulmillr/noble-curves · https://github.com/paulmillr/noble-hashes · empacotado com esbuild 0.25.5 (tools/vendor-p384.sh)"
  echo "// The MIT License (MIT) Copyright (c) 2022 Paul Miller (https://paulmillr.com)"
  cat out.mjs; } > "$OUT"
echo "escrito: $OUT"
