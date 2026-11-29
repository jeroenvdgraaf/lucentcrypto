#!/bin/sh
# Refaz encrypt/zxcvbn.js (o medidor de força da frase livre do Encrypt). Precisa de rede para o npm.
set -e
D=$(mktemp -d); cp "$(dirname "$0")/entry.mjs" "$D/"; cd "$D"
npm init -y >/dev/null
npm install --silent @zxcvbn-ts/core@4.3.0 @zxcvbn-ts/language-common@4.2.0 @zxcvbn-ts/language-pt-br@4.1.2 @zxcvbn-ts/language-en@4.1.2 esbuild@0.28.2
npx esbuild entry.mjs --bundle --minify --format=iife --target=es2020 --legal-comments=none --outfile=zxcvbn.js
cd - >/dev/null
{ echo "/* Medidor de força de frase do Lucent Encrypt. Gerado por tools/zxcvbn/build.sh a partir de tools/zxcvbn/entry.mjs."
  echo " * Inclui @zxcvbn-ts/core 4.3.0, language-common 4.2.0, language-pt-br 4.1.2, language-en 4.1.2 (licença MIT, zxcvbn-ts). */"
  cat "$D/zxcvbn.js"; } > encrypt/zxcvbn.js
echo "escrito encrypt/zxcvbn.js"
