// Reads each platform's own web site (weby.ts) once and keeps what the page shows of it: its logo as a 32 px PNG (or
// its small SVG) in znacky/<id>.png|svg, and how it describes itself (meta description, og:description, else the
// title) word for word with the address and the day in znacky/o-sebe.json. build.ts only copies them in.
//   bun tools/prehlad/znacky.ts [id …] [--dom]    (ids: only those; --dom: ask headless Chromium where fetch got none)
// A network Weft itself has a picture for (app/<id>.*) keeps that one. What a page gives is untrusted: text is kept
// as text, an image is converted by ImageMagick with its format named from its first bytes, an SVG kept only when
// small and without scripts.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KATALOG } from "./siete.ts";
import { O_NAS } from "./weby.ts";

export type OSebe = { text: string; kde: string; zdroj: string; jazyk?: string; cas: string; logo?: string };

const TU = import.meta.dir;
const ZNACKY = join(TU, "znacky");
const APP = join(TU, "..", "..", "app");
const ZOZNAM = join(ZNACKY, "o-sebe.json");
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const dnes = new Date().toISOString().slice(0, 10);
const argv = process.argv.slice(2);
const len = argv.filter((a) => !a.startsWith("--"));
const sDom = argv.includes("--dom");

mkdirSync(ZNACKY, { recursive: true });
const stare: Record<string, OSebe> = existsSync(ZOZNAM) ? JSON.parse(readFileSync(ZOZNAM, "utf8")) : {};
const tmp = mkdtempSync(join(tmpdir(), "prehlad-znacky-"));

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", trade: "™", reg: "®", copy: "©" };
const odkoduj = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? m);
const cisty = (t: string) => {
  const s = odkoduj(t).replace(/\s+/g, " ").trim();
  return s.length > 400 ? `${s.slice(0, 399).trimEnd()}…` : s;
};

type Strana = { url: string; meta: Record<string, string>; ikony: { href: string; rel: string; sizes: string; type: string }[]; titul: string; jazyk: string };

async function citaj(html: string, url: string): Promise<Strana> {
  const s: Strana = { url, meta: {}, ikony: [], titul: "", jazyk: "" };
  await new HTMLRewriter()
    .on("html", { element: (e) => { s.jazyk = e.getAttribute("lang") ?? ""; } })
    .on("meta", { element: (e) => {
      const k = (e.getAttribute("name") ?? e.getAttribute("property") ?? "").toLowerCase();
      const v = e.getAttribute("content");
      if (k && v && !s.meta[k]) s.meta[k] = v;
    } })
    .on("link", { element: (e) => {
      const rel = (e.getAttribute("rel") ?? "").toLowerCase();
      const href = e.getAttribute("href");
      if (href && /(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)(\s|$)/.test(rel))
        s.ikony.push({ href, rel, sizes: e.getAttribute("sizes") ?? "", type: e.getAttribute("type") ?? "" });
    } })
    .on("title", { text: (t) => { s.titul += t.text; } })
    .transform(new Response(html)).text();
  return s;
}

async function stiahni(url: string, max = 3_000_000): Promise<{ url: string; typ: string; data: Uint8Array } | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, "accept-language": "sk,en;q=0.8", accept: "text/html,application/xhtml+xml,image/*,*/*;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    const data = new Uint8Array(await r.arrayBuffer());
    return data.length > max ? null : { url: r.url, typ: r.headers.get("content-type") ?? "", data };
  } catch { return null; }
}

/** A page's text in the encoding it names (its header, else its own meta): old Czech sites still write windows-1250. */
function textStrany(r: { typ: string; data: Uint8Array }): string {
  const meno = /charset=["']?([\w-]+)/i.exec(r.typ)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(r.data.slice(0, 4096)))?.[1] ?? "utf-8";
  try { return new TextDecoder(meno as "utf-8").decode(r.data); } catch { return new TextDecoder().decode(r.data); }
}

/** The page as headless Chromium renders it, for sites that only answer a browser. */
async function dom(url: string): Promise<string | null> {
  const p = Bun.spawn(["chromium", "--headless=new", "--no-sandbox", `--user-agent=${UA}`, "--virtual-time-budget=8000", "--dump-dom", url], { stdout: "pipe", stderr: "ignore" });
  const t = setTimeout(() => p.kill(), 45_000);
  const html = await new Response(p.stdout).text();
  clearTimeout(t);
  await p.exited;
  return html.length > 200 ? html : null;
}

/** Sites whose own icon is white on nothing, unseen on a light page: Simple Icons' coloured one first. */
const BIELE = new Set(["signal", "pixelfed"]);
/** Simple Icons' name where it is not our id. */
const SIMPLE: Record<string, string> = { epic: "epicgames", battlenet: "battledotnet", "wizz-air": "wizzair", "hacker-news": "ycombinator" };

const POPIS = ["description", "og:description", "twitter:description"] as const;
/** What a bot check, a sign-in wall, an error or a redirect says instead of the site: never kept as its words. */
const STENA = /just a moment|checking your browser|access denied|request has been blocked|prove your humanity|complete the task|attention required|captcha|are you a robot/i;
const STENA_TITUL = /sign in|log ?in|prihláste sa|error|presmerovanie|redirect|region selector|web player|back button|^home \|/i;
/** A page's name instead of words about it: „Homepage - Reddit“, „Spotify — About Spotify“. */
const MENO_STRANY = /\b(home ?page|home|about)\b/i;
export const smeti = (text: string, kde: string) =>
  STENA.test(text) || (text.split(" ").length <= 6 && MENO_STRANY.test(text)) || (kde === "title" && STENA_TITUL.test(text));
function popis(s: Strana): Pick<OSebe, "text" | "kde"> | null {
  for (const k of POPIS) {
    const t = s.meta[k] ? cisty(s.meta[k]) : "";
    const kde = k === "description" ? "meta description" : k;
    if (t.length >= 12 && !smeti(t, kde)) return { text: t, kde };
  }
  const t = cisty(s.titul);
  return t.length >= 12 && !smeti(t, "title") ? { text: t, kde: "title" } : null;
}

const velkost = (i: Strana["ikony"][number]) => {
  if (i.rel.includes("mask-icon")) return -1; // one-colour shape, drawn black
  if (i.type.includes("svg") || /\.svg(\?|$)/.test(i.href)) return 1000;
  const n = Math.max(0, ...i.sizes.split(/\s+/).map((x) => parseInt(x, 10) || 0));
  return n || (i.rel.includes("apple-touch") ? 180 : 16);
};

/** The format by its first bytes; ImageMagick is told it, so a page cannot pick a coder. */
function format(d: Uint8Array): "png" | "ico" | "jpeg" | "gif" | "webp" | "svg" | null {
  const b = (i: number) => d[i] ?? -1;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "png";
  if (b(0) === 0 && b(1) === 0 && b(2) === 1 && b(3) === 0) return "ico";
  if (b(0) === 0xff && b(1) === 0xd8) return "jpeg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return "gif";
  if (b(0) === 0x52 && b(1) === 0x49 && b(8) === 0x57 && b(9) === 0x45) return "webp";
  const t = new TextDecoder().decode(d.slice(0, 600)).trimStart().toLowerCase();
  if (t.startsWith("<svg") || (t.startsWith("<?xml") && t.includes("<svg"))) return "svg";
  return null;
}

async function magick(args: string[]) {
  const p = Bun.spawn(["magick", ...args], { stdout: "pipe", stderr: "pipe" });
  const [out] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return p.exitCode === 0 ? out : null;
}

/** The SVG without its own `@media (prefers-color-scheme: dark)` rules. */
export const bezTemy = (svg: string) => svg.replace(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gi, "");

/** Writes znacky/<id>.png (or .svg) from one downloaded image; true when it made one. */
async function uloz(id: string, d: Uint8Array): Promise<boolean> {
  const f = format(d);
  if (!f) return false;
  const zmaz = () => { for (const e of ["png", "svg"]) rmSync(join(ZNACKY, `${id}.${e}`), { force: true }); };
  if (f === "svg") {
    const t = new TextDecoder().decode(d);
    if (d.length > 16_000 || /<script|on[a-z]+\s*=|<foreignobject/i.test(t)) return false;
    zmaz();
    // An SVG that recolours itself for a dark system (Bolt, PlayStation) turns white on the page's light tile.
    writeFileSync(join(ZNACKY, `${id}.svg`), bezTemy(t));
    return true;
  }
  const vstup = join(tmp, `${id}.${f}`);
  writeFileSync(vstup, d);
  // The largest frame of an ICO, the first of anything else.
  let ram = 0;
  if (f === "ico") {
    const sizes = (await magick(["identify", "-format", "%w\n", `ico:${vstup}`]))?.trim().split("\n").map(Number) ?? [];
    ram = sizes.indexOf(Math.max(...sizes));
  }
  const vystup = join(tmp, `${id}-32.png`);
  const ok = await magick([`${f}:${vstup}[${Math.max(0, ram)}]`, "-strip", "-background", "none", "-resize", "32x32", "-gravity", "center", "-extent", "32x32",
    "-define", "png:compression-level=9", `png:${vystup}`]);
  if (ok === null || !existsSync(vystup)) return false;
  zmaz();
  writeFileSync(join(ZNACKY, `${id}.png`), readFileSync(vystup));
  return true;
}

async function jedna(id: string, domov: string): Promise<OSebe | null> {
  const web = O_NAS[id] ?? domov;
  const r = await stiahni(web);
  let s = r ? await citaj(textStrany(r), r.url) : null;
  if ((!s || !popis(s)) && sDom) {
    const html = await dom(web);
    if (html) s = await citaj(html, web);
  }
  // A sign-in page speaks of signing in, not of the service (Yahoo answers some requests with one).
  const prihlasenie = s ? /^(login|accounts|signin|auth)\./.test(new URL(s.url).hostname) : false;
  const o = s && !prihlasenie ? popis(s) : null;
  let logo: string | undefined;
  const vlastne = ["svg", "png", "webp", "ico"].some((e) => existsSync(join(APP, `${id}.${e}`)));
  if (!vlastne) {
    // The logo is the front page's, also when the words came from an about page (Mall's is now Allegro's).
    const doma = O_NAS[id] ? await stiahni(domov) : r;
    const sd = doma ? await citaj(textStrany(doma), doma.url) : O_NAS[id] ? null : s;
    const zaklad = sd?.url ?? domov;
    const kandidati = [
      ...(BIELE.has(id) ? [`https://cdn.simpleicons.org/${SIMPLE[id] ?? id}`] : []),
      ...(sd?.ikony ?? []).filter((i) => velkost(i) >= 0).sort((a, b) => velkost(b) - velkost(a)).map((i) => new URL(i.href, zaklad).href),
      new URL("/favicon.ico", zaklad).href,
      new URL("/apple-touch-icon.png", zaklad).href,
      // Simple Icons (simpleicons.org): the brand's own shape and colour, when its site gives no picture to a script.
      `https://cdn.simpleicons.org/${SIMPLE[id] ?? id}`,
    ];
    for (const k of [...new Set(kandidati)]) {
      if (!k.startsWith("http")) continue;
      const obr = await stiahni(k, 500_000);
      if (obr && (await uloz(id, obr.data))) { logo = k; break; }
    }
  }
  if (!o && !logo) return null;
  const jazyk = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(s?.jazyk ?? "") ? s!.jazyk : undefined;
  return { ...(o ?? { text: "", kde: "" }), zdroj: s?.url ?? web, jazyk, cas: dnes, logo };
}

const ciele = KATALOG.siete.filter((s) => s.web && (!len.length || len.includes(s.id)));
const vysledok: Record<string, OSebe> = { ...stare };
let i = 0;
await Promise.all(Array.from({ length: sDom ? 2 : 6 }, async () => {
  while (i < ciele.length) {
    const s = ciele[i++]!;
    const o = await jedna(s.id, s.web!);
    const pred = stare[s.id] && !smeti(stare[s.id]!.text, stare[s.id]!.kde) ? stare[s.id] : undefined;
    if (!o && !pred) delete vysledok[s.id];
    if (o) vysledok[s.id] = { ...o, text: o.text || pred?.text || "", kde: o.text ? o.kde : pred?.kde ?? "", logo: o.logo ?? pred?.logo };
    console.log(`${s.id}: ${o?.text ? `„${o.text.slice(0, 60)}“ (${o.kde})` : "bez popisu"}${o?.logo ? " + logo" : ""}`);
  }
}));
writeFileSync(ZOZNAM, `${JSON.stringify(Object.fromEntries(Object.entries(vysledok).sort(([a], [b]) => a.localeCompare(b))), null, 1)}\n`);
rmSync(tmp, { recursive: true, force: true });
const loga = KATALOG.siete.filter((s) => ["png", "svg"].some((e) => existsSync(join(ZNACKY, `${s.id}.${e}`))) || ["svg", "png", "webp", "ico"].some((e) => existsSync(join(APP, `${s.id}.${e}`)))).length;
console.log(`${Object.values(vysledok).filter((o) => o.text).length} popisov, ${loga} z ${KATALOG.siete.length} sietí s logom`);
