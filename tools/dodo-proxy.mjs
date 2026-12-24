// RentLedger ↔ Dodo Payments proxy.
//
// Dodo's API does not send CORS headers for browser calls, so checkout
// creation from the browser is blocked. Run this proxy locally (or wherever
// you deploy it) and set VITE_DODO_PROXY_URL=http://localhost:9013 in
// .env.local, then restart `npm run dev`.
//
// Usage:  npm run dodo-proxy
// Env:    PROXY_PORT (default 9013)
//
// Routes (Authorization header is passed through, never stored):
//   POST /checkouts?env=test|live
//   GET  /checkouts/{id}?env=test|live
//   GET  /products/{id}?env=test|live

import http from "node:http";

const PORT = Number(process.env.PROXY_PORT || 9013);
const BASES = { test: "https://test.dodopayments.com", live: "https://live.dodopayments.com" };

const server = http.createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type, authorization");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const base = BASES[url.searchParams.get("env") || "test"] || BASES.test;
  const isApi = url.pathname.startsWith("/checkouts") || url.pathname.startsWith("/products");
  if (!isApi || (req.method !== "GET" && req.method !== "POST")) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("RentLedger Dodo proxy: POST /checkouts, GET /checkouts/{id}, GET /products/{id}, GET /health");
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    try {
      const up = await fetch(`${base}${url.pathname}`, {
        method: req.method,
        headers: { authorization: req.headers.authorization || "", "content-type": "application/json" },
        body: req.method === "POST" ? Buffer.concat(chunks).toString() : undefined,
      });
      res.writeHead(up.status, { "content-type": "application/json" });
      res.end(Buffer.from(await up.arrayBuffer()));
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Dodo unreachable: ${err.message}` }));
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`RentLedger Dodo proxy on http://localhost:${PORT} (set VITE_DODO_PROXY_URL=http://localhost:${PORT})`);
});
