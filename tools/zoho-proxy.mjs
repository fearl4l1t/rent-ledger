// RentLedger ↔ Zoho Books proxy.
//
// Zoho's OAuth token endpoint does not send CORS headers, so browsers
// cannot exchange a refresh token directly. Run this proxy locally
// (or wherever you deploy it) and set VITE_ZOHO_PROXY_URL=http://localhost:9012
// in .env.local, then rebuild/restart the app.
//
// Usage:  npm run zoho-proxy
// Env:    PROXY_PORT (default 9012)
//
// Routes:
//   POST /token?dc=in|com|eu|au|jp   form body forwarded to Zoho accounts
//   GET  /api/<path>?dc=..          forwarded to Zoho Books v3 API
//                                   (Authorization header passed through)

import http from "node:http";

const PORT = Number(process.env.PROXY_PORT || 9012);
const DC_TLD = { in: "in", com: "com", eu: "eu", au: "com.au", jp: "jp" };

function sendCors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type, authorization");
}

const server = http.createServer((req, res) => {
  sendCors(res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url || "/", "http://localhost");
  const dc = DC_TLD[url.searchParams.get("dc") || "in"] || "com";

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/token") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      try {
        const up = await fetch(`https://accounts.zoho.${dc}/oauth/v2/token`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: Buffer.concat(chunks).toString(),
        });
        res.writeHead(up.status, { "content-type": "application/json" });
        res.end(Buffer.from(await up.arrayBuffer()));
      } catch (err) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: `Zoho unreachable: ${err.message}` }));
      }
    });
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/")) {
    const target = `https://www.zohoapis.${dc}/books/v3${url.pathname.slice(4)}${url.search ? `?${url.searchParams.toString()}` : ""}`;
    fetch(target, { headers: { authorization: req.headers.authorization || "" } })
      .then(async (up) => {
        res.writeHead(up.status, { "content-type": "application/json" });
        res.end(Buffer.from(await up.arrayBuffer()));
      })
      .catch((err) => {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ code: 502, message: `Zoho unreachable: ${err.message}` }));
      });
    return;
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("RentLedger Zoho proxy: POST /token, GET /api/*, GET /health");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`RentLedger Zoho proxy on http://localhost:${PORT} (set VITE_ZOHO_PROXY_URL=http://localhost:${PORT})`);
});
