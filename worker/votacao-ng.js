// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
//
// Lucent Votação NG (spec/VOTACAO-NG.md): o quadro de cada eleição é um Durable Object (classe Eleicao).
//
//   GET  /api/votacao-ng/<eleição>/eventos?desde=<n>   eventos a partir do nº n (lista pública)
//   GET  /api/votacao-ng/<eleição>/ao-vivo             WebSocket: recebe os novos eventos assim que entram
//   POST /api/votacao-ng/<eleição>/criar               cria a eleição (disputas, lista de eleitores)
//   POST /api/votacao-ng/<eleição>/admin               ações do organizador, com o token de controle t
//   POST /api/votacao-ng/<eleição>/votar               a cédula inteira de um eleitor, com o segredo dele
//
// Modo básico: o servidor recebe (cédula, r) de cada disputa, confere c e a prova, publica (eleitor, c, prova)
// e guarda (cédula, r) numa tabela privada até a apuração. Na apuração publica as cédulas em ordem e r⁺ de
// cada disputa e apaga a tabela privada. Tudo é apagado no horário da seção 8 de spec/VOTACAO.md.
import * as N from "../votacao-ng/core.mjs";

const EID = N.EID;
const MAX_BODY = 512 * 1024; // só nesta rota: uma cédula com várias disputas tem provas de 291·N bytes cada (P-384)
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const err = (msg, status = 400) => json({ error: msg }, status);
const te = new TextEncoder();

export async function handleVotacaoNG(request, env) {
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/api\/votacao-ng\/([^/]+)\/(eventos|ao-vivo|criar|admin|votar)$/);
  if (!m || !EID.test(m[1])) return err("Rota desconhecida.", 404);
  if (!env.ELEICAO) return err("Votação indisponível neste servidor.", 503);
  const stub = env.ELEICAO.get(env.ELEICAO.idFromName(m[1]));
  return stub.fetch(request);
}

export class Eleicao {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.state = null; this.events = null;
    ctx.blockConcurrencyWhile(async () => {
      this.tables();
      this.events = ctx.storage.sql.exec("SELECT body FROM ev ORDER BY n").toArray().map((r) => JSON.parse(r.body));
      this.cache = new Map();
      this.state = this.events.length ? N.verifyBoard(this.events, this.cache) : null;
    });
  }

  async fetch(request) {
    const url = new URL(request.url), [, , , eid, action] = url.pathname.split("/");
    if (action === "ao-vivo") {
      if (request.headers.get("Upgrade") !== "websocket") return err("Use WebSocket.", 426);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (action === "eventos") {
      if (!this.events.length) return err("Eleição não encontrada (ou já apagada).", 404);
      const from = Math.max(0, parseInt(url.searchParams.get("desde") || "0", 10) || 0);
      return json({ events: this.events.slice(from), deleteAt: N.deletionTime(this.lastActivity()) });
    }
    if (request.method !== "POST") return err("Método não permitido.", 405);
    const text = await request.text();
    if (te.encode(text).length > MAX_BODY) return err("Pedido grande demais.", 413);
    let body; try { body = JSON.parse(text); } catch { return err("JSON inválido."); }
    if (!body || typeof body !== "object") return err("JSON inválido.");
    try {
      if (action === "criar") return await this.create(eid, body);
      if (!this.events.length) return err("Eleição não encontrada (ou já apagada).", 404);
      if (action === "admin") return await this.admin(body);
      if (action === "votar") return await this.vote(body);
    } catch (e) { return err(e.message || "Erro."); }
    return err("Rota desconhecida.", 404);
  }

  tables() {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS ev (n INTEGER PRIMARY KEY, body TEXT NOT NULL)");
    // Privado: (cédula, r) de cada eleitor e disputa, até a apuração. Nunca sai daqui antes dela.
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS priv (f TEXT NOT NULL, race TEXT NOT NULL, ballot TEXT NOT NULL, r TEXT NOT NULL, PRIMARY KEY (f, race))");
  }
  privRows() { return this.ctx.storage.sql.exec("SELECT f, race, ballot, r FROM priv").toArray(); }
  lastActivity() { return this.events.at(-1)?.t || Date.now(); }
  // Alarme: o encerramento previsto (se a votação está aberta) ou a hora de apagar tudo.
  nextAlarm() {
    const st = this.state;
    if (st?.phase === "aberta" && st.election.fim) return Math.min(st.election.fim, N.deletionTime(this.lastActivity()));
    return N.deletionTime(this.lastActivity());
  }

  // Acrescenta eventos: confere cada um sobre o estado já conferido antes de gravar (nada inválido entra).
  // extra(): gravações na tabela privada, feitas só se todos os eventos passarem.
  // verified: as provas das cédulas destes eventos já foram conferidas (não confere de novo).
  async append(list, extra = () => {}, verified = false) {
    const out = [], evs = this.events.slice(), st = this.state ? cloneState(this.state) : N.newBoardState();
    for (const ev of list) {
      const e = { n: evs.length + 1, t: Date.now(), ...ev };
      e.h = N.eventHash(evs.at(-1)?.h || N.ZERO_HASH, e);
      if (verified && e.type === "cedula") this.cache.set(N.paperKey(e), true);
      N.applyEvent(st, e, this.cache, true);
      evs.push(e); out.push(e);
    }
    this.tables();
    for (const e of out) this.ctx.storage.sql.exec("INSERT INTO ev (n, body) VALUES (?, ?)", e.n, JSON.stringify(e));
    extra();
    this.events = evs; this.state = st;
    await this.ctx.storage.setAlarm(this.nextAlarm());
    const msg = JSON.stringify({ events: out });
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(msg); } catch {} }
    return out;
  }

  async create(eid, b) {
    if (this.events.length) return err("Esta eleição já existe.", 409);
    const textOk = (s, max) => typeof s === "string" && s.trim() && te.encode(s).length <= max;
    if (!textOk(b.title, N.MAX_TEXT) || !textOk(b.by, N.MAX_TEXT)) return err("Título ou nome inválido.");
    if (!/^[0-9a-f]{64}$/.test(b.th || "")) return err("Token inválido.");
    const rerr = N.checkRaces(b.races); if (rerr) return err("Disputas inválidas (" + rerr + ").");
    let limit = N.FREE_LIMIT;
    if (b.liberacao) {
      const r = N.checkRelease(this.env.LIBERACAO_KEY || "", b.liberacao);
      if (!r) return err("Código de liberação inválido ou vencido.", 403);
      limit = r.limit;
    }
    if (!Array.isArray(b.voters) || b.voters.length > limit) return err(b.voters?.length > limit ? "A demonstração vai até " + limit + " eleitores. Para mais, peça um código de liberação." : "Lista de eleitores inválida.");
    const fim = Number.isInteger(b.fim) && b.fim > Date.now() ? b.fim : undefined;
    const display = b.display === "digitais" ? "digitais" : "nomes";
    const ev = [{ type: "criada", eid, title: b.title.trim(), by: b.by.trim(), display, limit, th: b.th, races: b.races, fim }];
    for (const v of b.voters) ev.push(voterEvent(v, display));
    try { const out = await this.append(ev); return json({ events: out }); }
    catch (e) { await this.ctx.storage.deleteAll(); this.events = []; this.state = null; this.cache = new Map(); throw e; }
  }

  async admin(b) {
    const E = this.state.election;
    if (typeof b.t !== "string" || N.sha256hex(b.t) !== E.th) return err("Link do organizador inválido.", 403);
    const st = this.state;
    switch (b.acao) {
      case "incluir": return json({ events: await this.append([voterEvent(b.voter, E.display)]) });
      case "excluir": return json({ events: await this.append([{ type: "eleitor-excluido", i: b.i }]) });
      case "abrir": {
        const roll = [...st.roll.keys()].sort();
        if (!roll.length) return err("Não há eleitores.");
        return json({ events: await this.append([{ type: "aberta", N: roll.length, roll }]) });
      }
      case "encerrar": return json({ events: await this.close(false) });
    }
    return err("Ação desconhecida.");
  }

  // Encerrar e apurar, num passo só: publica as cédulas em ordem e r⁺ de cada disputa, e apaga a tabela privada.
  async close(auto) {
    if (this.state.phase !== "aberta") throw new Error("A votação não está aberta.");
    const races = N.tallyOf(this.state, this.privRows());
    return this.append([{ type: "encerrada", ...(auto ? { auto: true } : {}) }, { type: "apurada", races }], () => this.ctx.storage.sql.exec("DELETE FROM priv"));
  }

  async vote(b) {
    const st = this.state, E = st.election;
    if (typeof b.s !== "string" || !/^[0-9a-f]{32}$/.test(b.s)) return err("Link de eleitor inválido.", 403);
    const f = N.fingerprint(b.s);
    if (st.phase !== "aberta") return err(st.phase === "preparo" ? "A votação ainda não foi aberta." : "A votação está encerrada.", 409);
    if (!st.frozen.has(f)) return err("Seu link não está na lista desta eleição.", 403);
    const prev = st.papers.get(f);
    if (prev) return json({ error: "Já há uma cédula com o seu link nesta eleição.", at: prev.t }, 409);
    if (!Array.isArray(b.papel) || !b.papel.length || b.papel.length > E.races.length) return err("Cédula inválida.");
    for (const r of E.races) if (r.blank === false && !b.papel.some((x) => x && x.race === r.race)) return err("A disputa «" + r.q + "» exige uma escolha.");
    const seen = new Set(), codes = [], priv = [];
    for (const x of b.papel) {
      const race = E.races.find((r) => r.race === x?.race);
      if (!race || seen.has(race.race)) return err("Cédula inválida.");
      seen.add(race.race);
      const P = N.G.params(E.eid, race.race, st.N);
      let ch; try { ch = N.G.parseBallot(E.eid, race.race, x.ballot).choices; } catch { return err("Cédula inválida."); }
      if (!N.choicesAllowed(race, ch)) return err("A cédula não segue as regras da disputa «" + race.q + "».");
      // Recalcula c a partir de (cédula, r) e confere a prova; c repetido é recusado por applyEvent.
      if (!N.G.verifyBallot(P, f, { ballot: x.ballot, r: x.r, c: x.c, proof: x.proof })) return err("A prova da cédula não confere.");
      codes.push({ race: race.race, c: x.c, proof: x.proof }); priv.push([f, race.race, x.ballot, x.r]);
    }
    // as provas já foram conferidas acima (verifyBallot): o evento entra no cache como conferido
    const out = await this.append([{ type: "cedula", f, codes }], () => { for (const p of priv) this.ctx.storage.sql.exec("INSERT INTO priv (f, race, ballot, r) VALUES (?, ?, ?, ?)", ...p); }, true);
    return json({ events: out });
  }

  async alarm() {
    const st = this.state;
    if (st?.phase === "aberta" && st.election.fim && Date.now() >= st.election.fim - 1000) {
      try { await this.close(true); } catch (e) { console.warn(e); }
      return;
    }
    if (this.events.length && Date.now() < N.deletionTime(this.lastActivity()) - 1000) { await this.ctx.storage.setAlarm(this.nextAlarm()); return; }
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(1000, "apagada"); } catch {} }
    await this.ctx.storage.deleteAll();
    this.events = []; this.state = null; this.cache = new Map();
  }

  webSocketMessage() {}
  webSocketClose(ws, code) { try { ws.close(code, "fim"); } catch {} }
}

function voterEvent(v, display) {
  if (!v || typeof v !== "object") throw new Error("Dados do eleitor inválidos.");
  const name = typeof v.name === "string" ? v.name.trim() : "";
  if (name && te.encode(name).length > N.MAX_TEXT) throw new Error("Nome longo demais.");
  if (typeof v.priv !== "string" || v.priv.length > 2048) throw new Error("Dados do eleitor inválidos.");
  return { type: "eleitor-incluido", i: v.i, f: v.f, name: display === "nomes" ? name || undefined : undefined, priv: v.priv };
}
// Cópia do estado para conferir eventos sem tocar no estado gravado (applyEvent muda o estado no lugar).
function cloneState(st) {
  const papers = new Map(st.papers), codes = new Map([...st.codes].map(([k, v]) => [k, v.slice()])), cset = new Map([...st.cset].map(([k, v]) => [k, new Set(v)]));
  return { ...st, problems: st.problems.slice(), election: st.election, roll: new Map(st.roll), nums: new Set(st.nums), frozen: st.frozen ? new Set(st.frozen) : null,
    papers, codes, cset, results: new Map(st.results), tallies: new Map(st.tallies) };
}
