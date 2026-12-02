// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Local test server: the built site (dist/) plus the Worker (worker/index.js) with the Durable Object
// Eleicao on the stand-in runtime of tests/do_fake.mjs. No WebSockets: the pages fall back to polling.
// Usage: node tests/tools/ng_server.mjs [dist] [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../../worker/index.js";
import { Eleicao } from "../../worker/votacao-ng.js";
import { namespace } from "../do_fake.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".py": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8" };

export async function start({ dist, port = 0 } = {}) {
  const assets = {
    async fetch(req) {
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p.endsWith("/")) p += "index.html";
      const file = normalize(join(dist, p));
      if (!file.startsWith(normalize(dist))) return new Response("no", { status: 403 });
      try { return new Response(await readFile(file), { headers: { "content-type": TYPES[extname(file)] || "application/octet-stream" } }); }
      catch { return new Response("Not found", { status: 404 }); }
    },
  };
  const env = { ELEICAO: namespace(Eleicao, {}), ASSETS: assets };
  const server = createServer(async (req, res) => {
    try {
      const chunks = []; for await (const c of req) chunks.push(c);
      const url = "http://" + req.headers.host + req.url;
      const init = { method: req.method, headers: req.headers };
      if (!["GET", "HEAD"].includes(req.method)) init.body = Buffer.concat(chunks);
      const r = await worker.fetch(new Request(url, init), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.writeHead(500); res.end(String(e && e.stack || e)); }
  });
  server.on("upgrade", (req, socket) => socket.destroy()); // sem WebSocket
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + server.address().port, env, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start({ dist: process.argv[2] || "dist", port: +(process.argv[3] || 8788) });
  console.log("serving " + s.url);
}
