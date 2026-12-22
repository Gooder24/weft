// weft.dvoriste.xyz/prehlad/ on hp: the built page (dist/) and the collector's data/stav.json. Node 24 runs it as it is (hp's
// processor has no SSE4.2, so no Bun there): only erasable types. Served publicly without Cloudflare Access so Karchi
// can open it from mobile data; it listens on 127.0.0.1 for the tunnel and on hp's Tailscale address. Unit: weft-prehlad.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const ROOT = new URL(".", import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 8100);
const HOSTS = (process.env.HOSTS ?? "127.0.0.1").split(",");
const TYPY: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".webp": "image/webp",
};

const obsluha: Parameters<typeof createServer>[1] = async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
  const subor = path === "/stav.json"
    ? join(ROOT, "data/stav.json")
    : join(ROOT, "dist", normalize(path === "/" ? "/index.html" : path).replace(/^(\.\.[/\\])+/, ""));
  if (!subor.startsWith(join(ROOT, path === "/stav.json" ? "data" : "dist"))) { res.writeHead(403).end(); return; }
  try {
    const s = await stat(subor);
    if (!s.isFile()) throw new Error("not a file");
    const body = await readFile(subor);
    res.writeHead(200, {
      "content-type": TYPY[extname(subor)] ?? "application/octet-stream",
      "cache-control": /\.(html|json)$/.test(subor) ? "no-cache" : "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "last-modified": s.mtime.toUTCString(),
    });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Nenájdené");
  }
};

for (const h of HOSTS) createServer(obsluha).listen(PORT, h, () => console.log(`weft-prehlad na http://${h}:${PORT}`));
