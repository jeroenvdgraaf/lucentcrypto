// Medidor de força de frase do Lucent Encrypt (spec/ENCRYPT.md, seção 2): zxcvbn-ts com dicionários em português
// e inglês, mais um modelo de frase por palavras: quem ataca uma frase de várias palavras tenta palavras comuns
// em sequência, e o zxcvbn sozinho superestima frases assim. Fica o menor dos dois.
import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import * as common from "@zxcvbn-ts/language-common";
import * as pt from "@zxcvbn-ts/language-pt-br";
import * as en from "@zxcvbn-ts/language-en";
const dictionary = { ...common.dictionary, ...pt.dictionary, ...en.dictionary };
const make = (translations) => new ZxcvbnFactory({ translations, graphs: common.adjacencyGraphs, dictionary });
const fold = (s) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
let rank = null; // palavra (sem acento) → a melhor posição nas listas de frequência
const ranks = () => {
  if (rank) return rank;
  rank = new Map();
  for (const name of ["commonWords-pt-br", "wikipedia-pt-br", "commonWords-en", "wikipedia-en", "firstnames-pt-br", "lastnames-pt-br", "diceware-common"])
    dictionary[name].forEach((w, i) => { const k = fold(w); if (!rank.has(k) || rank.get(k) > i + 1) rank.set(k, i + 1); });
  return rank;
};
let zPt = null, zEn = null;
window.LEZX = {
  // text: a frase já normalizada. Devolve log10 do número estimado de tentativas e as dicas do zxcvbn.
  estimate(text, userInputs = [], lang = "pt") {
    const z = lang === "en" ? (zEn ||= make(en.translations)) : (zPt ||= make(pt.translations));
    const full = z.check(text, userInputs);
    let log10 = full.guessesLog10, byWords = null;
    const tokens = text.split(" ").filter(Boolean);
    if (tokens.length >= 2) {
      const r = ranks();
      // Palavras do dicionário contam metade: numa frase em língua natural, a gramática torna cada palavra
      // bem mais previsível do que se fosse sorteada. Palavras fora do dicionário (inventadas, trocadas) contam inteiras.
      // Truques mecânicos que quem ataca conhece valem pouco: a palavra seguida do seu número de letras
      // ("caminho7") ou escrita de trás para frente ("ohnimac") conta quase como a própria palavra.
      const word = (w) => (r.has(w) ? 0.5 * Math.log10(r.get(w) + 1) : null);
      const tokenLog = (t) => {
        let g = word(t); if (g !== null) return g;
        const m = t.match(/^([a-z]+)(\d+)$/);
        if (m && (g = word(m[1])) !== null) return g + (Number(m[2]) === m[1].length ? 0.3 : m[2].length);
        if ((g = word([...t].reverse().join(""))) !== null) return g + 0.3;
        return Math.min(z.check(t, userInputs).guessesLog10, 12);
      };
      byWords = tokens.reduce((s, t) => s + tokenLog(t), 0);
      log10 = Math.min(log10, byWords);
    }
    return { log10, zxcvbn: full.guessesLog10, byWords, feedback: full.feedback };
  },
};
