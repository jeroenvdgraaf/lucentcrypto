// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Medidor de força da frase livre do Encrypt (encrypt/zxcvbn.js): frases famosas sem mudança são fracas;
// mudanças pessoais as fortalecem; truques mecânicos valem pouco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(readFileSync(join(ROOT, "encrypt", "zxcvbn.js"), "utf8"), ctx);
const est = (s) => ctx.window.LEZX.estimate(s, [], "pt").log10;
const level = (x) => (x < 10 ? 1 : x < 14 ? 2 : x < 17 ? 3 : 4); // os mesmos limites da página

test("senhas comuns e versos famosos sem mudança: fracas", () => {
  for (const s of ["senha123", "no meio do caminho tinha uma pedra", "minha terra tem palmeiras onde canta o sabia", "correct horse battery staple"])
    assert.equal(level(est(s)), 1, s);
});
test("truques mecânicos sozinhos valem pouco", () => {
  assert.equal(level(est("no2 meio4 do2 caminho7 tinha5 uma3 pedra5")), 1);
  assert.equal(level(est("no meio do ohnimac tinha uma ardep")), 1);
});
test("mudanças pessoais fortalecem", () => {
  assert.ok(level(est("no meio do caminho tinha uma jabuticaba de ouro preto")) >= 3);
  assert.equal(level(est("no meio do caminho tinha uma jabuticaba 1957 que o ze plantou")), 4);
});
test("dicas em português e em inglês", () => {
  assert.match(ctx.window.LEZX.estimate("senha123", [], "pt").feedback.warning, /senha/i);
  assert.match(ctx.window.LEZX.estimate("password1", [], "en").feedback.warning, /password|common/i);
});
