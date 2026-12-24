// RentLedger ↔ TallyPrime bridge.
//
// Browsers cannot call TallyPrime's XML HTTP server directly (it sends no
// CORS headers), so run this tiny proxy on the same machine that runs
// TallyPrime, then point Settings → Accounting → TallyPrime at
// http://localhost:9011/tally (the default).
//
// Usage:  npm run tally-bridge
// Env:    TALLY_URL   where TallyPrime listens (default http://localhost:9000)
//         BRIDGE_PORT bridge port (default 9011)
//
// In TallyPrime: Gateway → F12 Configure → Data Entry → enable
// "Allow HTTP Server" (default port 9000), and keep the company open.

import http from "node:http";

const TALLY_URL = process.env.TALLY_URL || "http://localhost:9000";
const PORT = Number(process.env.BRIDGE_PORT || 9011);

const server = http.createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "POST, GET, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, tallyUrl: TALLY_URL }));
    return;
  }
  if (req.method !== "POST" || url.pathname !== "/tally") {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("RentLedger Tally bridge: POST XML to /tally");
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    try {
      const upstream = await fetch(TALLY_URL, {
        method: "POST",
        headers: { "content-type": "text/xml" },
        body: Buffer.concat(chunks),
      });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, { "content-type": "text/xml" });
      res.end(body);
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `TallyPrime unreachable at ${TALLY_URL}: ${err.message}` }));
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`RentLedger Tally bridge on http://localhost:${PORT}/tally → ${TALLY_URL}`);
});
