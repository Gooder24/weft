// The live half of weft.dvoriste.xyz, run on asus every 10 minutes by weft-prehlad-zber.timer (tools/prehlad/deploy.sh
// installs it): the matrix-spike units, every login of every bridge (read-only: provisioning whoami and the bridges'
// databases opened read-only), Beeper's public status, the mautrix bridges' roadmaps and the market's news. It writes
// stav.json and copies it to hp, where the page lives, so a silent asus shows there as stale data. With the single
// page beside it (prehlad.html, build.ts --jeden) it also fills that in and copies it to x270, where it opens from the
// disk without a network; a sleeping x270 only waits for the next round.
//   bun tools/prehlad/zber.ts [--out <dir>] [--no-copy]
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { KATALOG } from "./siete.ts";
import type { Polozka, Roadmapa, Sluzba, Stav, Ucet, Zdroj } from "./typy.ts";

const argv = process.argv.slice(2);
const OUT = argv.includes("--out") ? argv[argv.indexOf("--out") + 1]! : join(homedir(), ".cache/weft-prehlad");
const SPIKE = process.env.SPIKE ?? join(homedir(), "matrix-spike");
const HP = process.env.PREHLAD_HP ?? "hp:weft-prehlad/data/";
const X270 = process.env.PREHLAD_X270 ?? "x270:osobné/Weft prehľad/Prehľad sietí.html";
const SABLONA = join(import.meta.dir, "prehlad.html");
const chyby: string[] = [];
mkdirSync(OUT, { recursive: true });

const sh = (cmd: string[]): string => {
  const r = Bun.spawnSync(cmd, { env: { ...process.env, XDG_RUNTIME_DIR: `/run/user/${process.getuid?.() ?? 1000}` } });
  return r.stdout.toString();
};

const get = async (url: string, headers: Record<string, string> = {}): Promise<Response> => {
  const r = await fetch(url, { headers: { "user-agent": "weft-prehlad", ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${url.replace(/\?.*/, "")}: HTTP ${r.status}`);
  return r;
};

// ——— services ———
function sluzby(): Sluzba[] {
  const units = sh(["systemctl", "--user", "list-units", "matrix-spike-*.service", "--all", "--no-legend", "--plain"])
    .split("\n").map((l) => l.split(/\s+/)[0]).filter((u): u is string => !!u);
  return units.map((unit) => {
    const p = Object.fromEntries(
      sh(["systemctl", "--user", "show", "--timestamp=unix", unit, "-p", "ActiveState,MemoryCurrent,NRestarts,ActiveEnterTimestamp,Type"])
        .split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    const mem = Number(p.MemoryCurrent);
    const od = Number((p.ActiveEnterTimestamp ?? "").replace(/^@/, "")) * 1000 || NaN;
    return {
      unit: unit.replace(/\.service$/, ""),
      // A oneshot (gmail-cleanup, people) is fine when it is not running.
      aktivna: p.ActiveState === "active" || (p.Type === "oneshot" && p.ActiveState === "inactive"),
      od: Number.isFinite(od) ? od : undefined,
      pamatMB: Number.isFinite(mem) && mem < 2 ** 60 ? Math.round(mem / 2 ** 20) : undefined,
      restarty: zaDen(unit, Number(p.NRestarts) || 0),
    };
  });
}

/** systemd counts restarts since the unit was loaded; the page wants those of the last 24 hours. */
const historia: Record<string, [number, number][]> = (() => {
  try { return JSON.parse(readFileSync(join(OUT, "restarty.json"), "utf8")); } catch { return {}; }
})();
function zaDen(unit: string, n: number): number {
  const teraz = Date.now();
  const h = (historia[unit] ?? []).filter(([t, m]) => teraz - t < 25 * 3600_000 && m <= n);
  h.push([teraz, n]);
  historia[unit] = h;
  writeFileSync(join(OUT, "restarty.json"), JSON.stringify(historia));
  const den = h.find(([t]) => teraz - t <= 24 * 3600_000) ?? h[0]!;
  return n - den[1];
}

// ——— logins ———
const tajomstvo = (dir: string): string | undefined => {
  const cfg = readFileSync(join(SPIKE, dir, "config.yaml"), "utf8");
  const blok = cfg.slice(cfg.search(/^\s*provisioning:/m));
  return blok.match(/shared_secret:\s*"?([^"\s]+)"?/)?.[1];
};
const port = (dir: string): string | undefined =>
  readFileSync(join(SPIKE, dir, "config.yaml"), "utf8").match(/address:\s*http:\/\/127\.0\.0\.1:(29[0-9]{3})/)?.[1];
const kto = (mxid: string) => mxid.replace(/^@/, "").replace(/:.*/, "");
const citaj = <T>(db: string, sql: string): T[] => {
  const d = new Database(db, { readonly: true });
  try { return d.query(sql).all() as T[]; } finally { d.close(); }
};

/** The bridgev2 bridges: directory under matrix-spike, network id of siete.ts. */
const BRIDGEV2: [string, string][] = [
  ["whatsapp", "whatsapp"], ["whatsapp-guests", "whatsapp"], ["messenger", "messenger"], ["messenger-guests", "messenger"],
  ["instagram", "instagram"], ["instagram-guests", "instagram"], ["edupage-go", "edupage"], ["matrix-go", "matrix"],
];

async function ucty(): Promise<Ucet[]> {
  const out: Ucet[] = [];
  for (const [dir, siet] of BRIDGEV2) {
    const vlastnik = !dir.endsWith("-guests");
    try {
      const secret = tajomstvo(dir), p = port(dir);
      if (!secret || !p) throw new Error("bez provisioning v config.yaml");
      const users = citaj<{ u: string }>(join(SPIKE, dir, "bridge.db"), "select distinct user_mxid as u from user_login");
      for (const { u } of users) {
        type W = { logins?: { id: string; state?: { state_event?: string; error?: string } }[] };
        const w = (await (await get(`http://127.0.0.1:${p}/_matrix/provision/v3/whoami?user_id=${encodeURIComponent(u)}`,
          { authorization: `Bearer ${secret}` })).json()) as W;
        for (const l of w.logins ?? []) {
          // Priamo is the Matrix bridge's login on a 200::/7 server.
          const priamo = siet === "matrix" && /:\[?[23][0-9a-f]{2}:/i.test(l.id);
          out.push({ siet: priamo ? "priamo" : siet, kto: kto(u), vlastnik, stav: l.state?.state_event ?? "?", chyba: l.state?.error });
        }
      }
    } catch (e) { chyby.push(`${dir}: ${(e as Error).message}`); }
  }
  for (const dir of ["discord", "discord-guests"]) {
    try {
      const secret = tajomstvo(dir), p = port(dir);
      const users = citaj<{ u: string }>(join(SPIKE, dir, "bridge.db"), "select mxid as u from user where dcid is not null and dcid != ''");
      for (const { u } of users) {
        const r = (await (await get(`http://127.0.0.1:${p}/_matrix/provision/v1/ping?user_id=${encodeURIComponent(u)}`,
          { authorization: `Bearer ${secret}` })).json()) as { Discord?: { logged_in?: boolean; connected?: boolean } };
        const d = r.Discord ?? {};
        out.push({ siet: "discord", kto: kto(u), vlastnik: dir === "discord", stav: d.connected ? "CONNECTED" : d.logged_in ? "CONNECTING" : "LOGGED_OUT" });
      }
    } catch (e) { chyby.push(`${dir}: ${(e as Error).message}`); }
  }
  // Mail bridges answer only the owner's Matrix token; their account files say who is connected.
  const vlastnik = out.find((u) => u.vlastnik)?.kto ?? "vlastník";
  try {
    const g = JSON.parse(readFileSync(join(SPIKE, "gmail/state/accounts.json"), "utf8")) as unknown[] | Record<string, unknown>;
    for (const _ of Array.isArray(g) ? g : Object.values(g)) out.push({ siet: "gmail", kto: vlastnik, vlastnik: true, stav: "CONNECTED" });
  } catch (e) { chyby.push(`gmail: ${(e as Error).message}`); }
  try {
    const m = JSON.parse(readFileSync(join(SPIKE, "microsoft/state/accounts.json"), "utf8")) as Record<string, Record<string, unknown>>;
    for (const [k, v] of Object.entries(m))
      for (const _ of Object.keys(v)) out.push({ siet: k === "teams" ? "teams" : "outlook", kto: vlastnik, vlastnik: true, stav: "CONNECTED" });
  } catch (e) { chyby.push(`microsoft: ${(e as Error).message}`); }
  return out;
}

// ——— Beeper ———
async function beeper(): Promise<Record<string, string>> {
  type C = { name: string; status: string; group?: boolean; children?: C[] };
  const r = (await (await get("https://beeperstatus.com/v2/components.json")).json()) as { components?: C[] };
  const out: Record<string, string> = {};
  const walk = (cs: C[]) => cs.forEach((c) => { if (c.children?.length) walk(c.children); else out[c.name] = c.status; });
  walk(r.components ?? []);
  return out;
}

// ——— feeds ———
const ent = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();
export function citajFeed(xml: string): Polozka[] {
  const kusy = xml.match(/<entry[\s>][\s\S]*?<\/entry>|<item[\s>][\s\S]*?<\/item>/g) ?? [];
  return kusy.map((k) => {
    const nazov = ent(k.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const odkaz = k.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? ent(k.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "");
    const d = k.match(/<(?:updated|published|pubDate|dc:date)>([\s\S]*?)<\//)?.[1];
    return { nazov, odkaz, cas: d ? Date.parse(ent(d)) || 0 : 0 };
  }).filter((p) => p.nazov && p.odkaz);
}

type ZdrojDef = Omit<Zdroj, "polozky" | "chyba"> & { url: string; filter?: RegExp };
const ZDROJE: ZdrojDef[] = [
  { id: "mautrix-whatsapp", meno: "mautrix-whatsapp: vydania", skupina: "mosty", odkaz: "https://github.com/mautrix/whatsapp/releases", url: "https://github.com/mautrix/whatsapp/releases.atom" },
  { id: "mautrix-meta", meno: "mautrix-meta: vydania", skupina: "mosty", odkaz: "https://github.com/mautrix/meta/releases", url: "https://github.com/mautrix/meta/releases.atom" },
  { id: "mautrix-discord", meno: "mautrix-discord: vydania", skupina: "mosty", odkaz: "https://github.com/mautrix/discord/releases", url: "https://github.com/mautrix/discord/releases.atom" },
  { id: "mautrix-telegram", meno: "mautrix-telegram: vydania", skupina: "mosty", odkaz: "https://github.com/mautrix/telegram/releases", url: "https://github.com/mautrix/telegram/releases.atom" },
  { id: "beeper-blog", meno: "Beeper blog", skupina: "mosty", odkaz: "https://blog.beeper.com", url: "https://blog.beeper.com/feed/" },
  { id: "matrix-org", meno: "Matrix.org", skupina: "matrix-dma", odkaz: "https://matrix.org/blog/", url: "https://matrix.org/atom.xml" },
  { id: "element", meno: "Element blog", skupina: "matrix-dma", odkaz: "https://element.io/blog", url: "https://element.io/blog/rss/" },
  { id: "meta-news", meno: "Meta: správy o prepojení a AI", skupina: "matrix-dma", odkaz: "https://about.fb.com/news/", url: "https://about.fb.com/news/feed/", filter: /interop|third.party|DMA|Digital Markets|WhatsApp|Messenger|chatbot|AI agent/i },
  { id: "umbrel", meno: "Umbrel: vydania", skupina: "domace", odkaz: "https://github.com/getumbrel/umbrel/releases", url: "https://github.com/getumbrel/umbrel/releases.atom" },
  { id: "olares", meno: "Olares: vydania", skupina: "domace", odkaz: "https://github.com/beclab/Olares/releases", url: "https://github.com/beclab/Olares/releases.atom" },
  { id: "home-assistant", meno: "Home Assistant blog", skupina: "domace", odkaz: "https://www.home-assistant.io/blog/", url: "https://www.home-assistant.io/atom.xml" },
  { id: "ollama", meno: "Ollama: vydania", skupina: "domace", odkaz: "https://github.com/ollama/ollama/releases", url: "https://github.com/ollama/ollama/releases.atom" },
  { id: "openclaw", meno: "OpenClaw: vydania", skupina: "ai-agenti", odkaz: "https://github.com/openclaw/openclaw/releases", url: "https://github.com/openclaw/openclaw/releases.atom" },
];

/** A cached step: run again only when the file is older than `ms`, keep the old value on failure. */
async function cache<T>(meno: string, ms: number, f: () => Promise<T>): Promise<T | undefined> {
  const file = join(OUT, `cache-${meno}.json`);
  const stare = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { cas: number; v: T }) : undefined;
  if (stare && Date.now() - stare.cas < ms) return stare.v;
  try {
    const v = await f();
    writeFileSync(file, JSON.stringify({ cas: Date.now(), v }));
    return v;
  } catch (e) {
    chyby.push(`${meno}: ${(e as Error).message}`);
    return stare?.v;
  }
}

async function trh(): Promise<Zdroj[]> {
  return Promise.all(ZDROJE.map(async ({ url, filter, ...z }) => {
    try {
      const polozky = (await cache(`feed-${z.id}`, 3600_000, async () => citajFeed(await (await get(url)).text()))) ?? [];
      return { ...z, polozky: polozky.filter((p) => !filter || filter.test(p.nazov)).sort((a, b) => b.cas - a.cas).slice(0, 6) };
    } catch (e) { return { ...z, polozky: [], chyba: (e as Error).message }; }
  }));
}

// ——— bridge roadmaps ———
export function citajRoadmapu(md: string): Pick<Roadmapa, "hotove" | "chyba" | "chybajuce"> {
  const riadky = md.split("\n");
  const chybajuce: string[] = [];
  let hotove = 0, chyba = 0;
  const cesta: string[] = [];
  for (const r of riadky) {
    const m = r.match(/^(\s*)[*-] \[([ xX])\] (.+)/);
    if (!m) continue;
    const hlbka = Math.floor(m[1]!.replace(/\t/g, "  ").length / 2);
    cesta.length = hlbka;
    cesta[hlbka] = m[3]!.replace(/\*\*|`/g, "").trim();
    if (m[2] === " ") { chyba++; chybajuce.push(cesta.filter(Boolean).join(" › ")); } else hotove++;
  }
  return { hotove, chyba, chybajuce };
}

async function mosty(): Promise<Roadmapa[]> {
  const repos = [...new Set(KATALOG.siete.flatMap((s) => (s.most ? [s.most] : [])))];
  return (await cache("mosty", 6 * 3600_000, async () => Promise.all(repos.map(async (repo): Promise<Roadmapa> => {
    const info = (await (await get(`https://api.github.com/repos/${repo}`)).json()) as { default_branch: string; pushed_at: string };
    const r = await fetch(`https://raw.githubusercontent.com/${repo}/${info.default_branch}/ROADMAP.md`, { signal: AbortSignal.timeout(15_000) });
    const rm = r.ok ? citajRoadmapu(await r.text()) : { hotove: 0, chyba: 0, chybajuce: [] };
    return { repo, ...rm, push: Date.parse(info.pushed_at) };
  })))) ?? [];
}

if (import.meta.main) {
  const [u, b, inc, m, t] = await Promise.all([
    ucty(),
    cache("beeper", 5 * 60_000, beeper),
    cache("beeper-incidenty", 30 * 60_000, async () => citajFeed(await (await get("https://api.instatus.com/status/beeperstatus.com/history.atom")).text()).slice(0, 8)),
    mosty(),
    trh(),
  ]);
  const stav: Stav = { cas: Date.now(), sluzby: sluzby(), ucty: u, beeper: b ?? {}, beeperIncidenty: inc ?? [], mosty: m, trh: t, chyby };
  const file = join(OUT, "stav.json");
  writeFileSync(file, JSON.stringify(stav));
  if (!argv.includes("--no-copy")) {
    const r = Bun.spawnSync(["rsync", "-q", "--chmod=F644", file, HP]);
    if (r.exitCode) { console.error(`rsync na hp: ${r.stderr.toString().trim()}`); process.exit(1); }
  }
  if (existsSync(SABLONA)) {
    const strana = join(OUT, "prehlad.html");
    writeFileSync(strana, readFileSync(SABLONA, "utf8").replace("__STAV__", () => JSON.stringify(stav).replaceAll("<", "\\u003c")));
    if (!argv.includes("--no-copy")) {
      const r = Bun.spawnSync(["rsync", "-qs", "--mkpath", "--chmod=D700,F600", "--timeout=20", "-e", "ssh -o ConnectTimeout=5 -o BatchMode=yes", strana, X270], { timeout: 60_000 });
      if (r.exitCode) console.error(`x270 nedostupný, kópia počká: ${r.stderr.toString().trim().split("\n").pop()}`);
    }
  }
  console.log(`stav: ${stav.sluzby.length} služieb, ${u.length} účtov, ${Object.keys(stav.beeper).length} sietí Beeperu, ${m.length} máp, chyby ${chyby.length}`);
}
