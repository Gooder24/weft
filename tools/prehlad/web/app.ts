// The page of weft.dvoriste.xyz („Prehľad sietí“): Weft's own protocol on top, every network against one checklist
// (a table of networks × lines with the network's detail beside it), what is broken now, and the market. It reads
// two files from its own origin, siete.json (the catalog, ../siete.ts) and stav.json (measured on asus, ../zber.ts),
// and nothing else; ../typy.ts is the contract. `bun tools/prehlad/build.ts` bundles it. The copy on x270 (build.ts
// --jeden) carries both inside the page (<script id="vlozene-…">) and asks nothing: r reloads the file asus rewrites.
//
// Keys: 1–5 jump to the parts, arrows (or hjkl) walk the table, Enter goes into the network's detail, Esc back,
// g regroups, f filters, / searches by name, r reads the state again. Every text comes in through textContent; a link is followed only
// when it is http(s), because the market's items come from other people's feeds.
import { icon, type IconName } from '../../../app/src/icons.ts';
import type { Bod, Cesta, Ciel, Hodnota, Hrac, Katalog, Odpoved, Polozka, Riziko, Siet, Sluzba, Stav, StavVoWefte, Ucet } from '../typy.ts';

/** Network pictures the build found in app/ (Siet.id → path under the page); build.ts fills it in. */
declare const OBRAZKY: Record<string, string>;
/** Weft's logo: icon.svg beside the page, or the picture itself in the single file. */
declare const ZNACKA: string;
/** The single file: the catalog and the state are in the page, nothing is fetched. */
const LOKALNA = !!document.getElementById('vlozene-siete');

// ——— words ———

const HODNOTA: Record<Hodnota, string> = { ano: 'áno', ciastocne: 'čiastočne', nie: 'nie', 'neda-sa': 'nedá sa', nevieme: 'nevieme' };
const HODNOTA_VETA: Record<Hodnota, string> = {
  ano: 'funguje', ciastocne: 'sčasti, poznámka povie čo', nie: 'ešte nie je spravené', 'neda-sa': 'sieť to nemá alebo odmieta', nevieme: 'nikto to tu neskúsil',
};
const STAV: Record<StavVoWefte, string> = { 'vo-wefte': 'Vo Wefte', 'vo-feede': 'Vo Feede', 'cez-telefon': 'Cez telefón', pripravene: 'Pripravené', mozne: 'Možné', nie: 'Bez cesty' };
const STAV_VETA: Record<StavVoWefte, string> = {
  'vo-wefte': 'beží vo Wefte', 'vo-feede': 'príspevky vo Feede, bez správ', 'cez-telefon': 'len cez notifikácie Weft Telefónu', pripravene: 'postavené, vypnuté',
  mozne: 'cesta existuje (most, maily alebo API), tu ju nikto neskúsil', nie: 'dnes sa nedá',
};
const DRUH: Record<Siet['skupina'], string> = {
  chat: 'Chat', socialne: 'Sociálne', praca: 'Práca', mail: 'Mail', skola: 'Škola', zabavne: 'Zábavné', nakupy: 'Nákupy a doručenie',
  matching: 'Matching a zoznamky', hry: 'Hry', otvorene: 'Otvorené', telefon: 'Telefón',
};
const CESTA: Record<Cesta, string> = { maily: 'Z mailov', oficialne: 'Oficiálne', zakon: 'Zákon', zariadenie: 'Zariadenie', neoficialne: 'Neoficiálne', nic: 'Žiadna' };
const CESTA_VETA: Record<Cesta, string> = {
  maily: 'z mailov, ktoré ti platforma už posiela, platforma nič nevidí',
  oficialne: 'vlastné API siete', zakon: 'otvorené zákonom (DMA)', zariadenie: 'cez tvoj telefón či počítač',
  neoficialne: 'most ako ďalší klient účtu, proti podmienkam siete', nic: 'zatiaľ žiadna',
};
const RIZIKO: Record<Riziko, string> = {
  T0: 'bez kontaktu, sieť nič nové nevidí', T1: 'oficiálne API, najhoršie zruší kľúč', T2: 'prepojené zariadenie, riziko nízke',
  T3: 'vlastná relácia, len pasívne', T4: 'neoficiálne API, sieť za to zamyká účty',
};
const BOD_SKUPINA: Record<Bod['skupina'], string> = { spravy: 'Správy', ludia: 'Ľudia', spojenie: 'Spojenie' };
const KTO: Record<Siet['problemy'][number]['kto'], string> = { matrix: 'rieši Matrix', siet: 'rieši sieť', my: 'riešime my' };
const TRH: Record<Hrac['skupina'], string> = {
  mosty: 'Mosty', 'matrix-dma': 'Matrix a zákon (DMA)', domace: 'Domáce servery a lokálna AI', 'ai-agenti': 'AI agenti v správach',
};

type Vaha = 'ok' | 'pozor' | 'zle';
/** A login's state as the bridges report it (mautrix bridge states and our own bridges' words). An unknown one is
 *  shown as it came and counts as „pozor“, so a new state is never read as healthy. */
const UCET: Record<string, [slovo: string, vaha: Vaha]> = {
  CONNECTED: ['pripojený', 'ok'], BACKFILLING: ['sťahuje históriu', 'ok'], RUNNING: ['beží', 'ok'], OK: ['v poriadku', 'ok'],
  CONNECTING: ['pripája sa', 'pozor'], STARTING: ['štartuje', 'pozor'], TRANSIENT_DISCONNECT: ['na chvíľu odpojený', 'pozor'],
  UNCONFIGURED: ['neprihlásený', 'pozor'], BAD_CREDENTIALS: ['odhlásený', 'zle'], LOGGED_OUT: ['odhlásený', 'zle'],
  UNKNOWN_ERROR: ['chyba', 'zle'], BRIDGE_UNREACHABLE: ['most neodpovedá', 'zle'],
};
const BEEPER: Record<string, [slovo: string, vaha: Vaha]> = {
  OPERATIONAL: ['v poriadku', 'ok'], DEGRADEDPERFORMANCE: ['spomalené', 'pozor'], UNDERMAINTENANCE: ['údržba', 'pozor'],
  PARTIALOUTAGE: ['čiastočný výpadok', 'zle'], MAJOROUTAGE: ['výpadok', 'zle'],
};
const ucetStav = (u: Ucet) => UCET[u.stav.toUpperCase()] ?? ([u.stav.toLowerCase().replaceAll('_', ' '), 'pozor'] as [string, Vaha]);
const beeperStav = (s: string) => BEEPER[s.toUpperCase()] ?? ([s.toLowerCase(), 'pozor'] as [string, Vaha]);

const SEKCIE = ['protokol', 'siete', 'zdravie', 'trh', 'ciel'] as const;
type Sekcia = (typeof SEKCIE)[number];
const SEKCIA: Record<Sekcia, { meno: string; ikona: IconName }> = {
  protokol: { meno: 'Protokol', ikona: 'book-open' },
  siete: { meno: 'Siete', ikona: 'link' },
  zdravie: { meno: 'Zdravie', ikona: 'bell' },
  trh: { meno: 'Trh', ikona: 'coins' },
  ciel: { meno: 'Cieľ', ikona: 'flag' },
};
const CIEL: Record<Ciel['stav'], [slovo: string, vaha: Vaha]> = {
  hotove: ['hotové', 'ok'], rozpracovane: ['rozpracované', 'pozor'], 'na-rozhodnutie': ['čaká na rozhodnutie', 'pozor'], nezacate: ['nezačaté', 'zle'],
};

/** After this long without a new stav.json the server itself is taken as down. */
const STARE = 30 * 60_000;
const FEATURES = 'https://github.com/Gooder24/weft/blob/main/features/';

// ——— building the DOM ———

type Kid = Node | string | number | null | undefined | false | Kid[];
type Attrs = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

/** `h('td.b.k', { title }, kids)`: an element with classes; `on…` attributes are listeners, the rest attributes. */
function h(sel: string, attrs?: Attrs | null, ...kids: Kid[]): HTMLElement {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = String(v); // through the CSSOM, so a strict style-src still lets it
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}
function add(el: ParentNode, kids: Kid[]) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : String(k));
  }
}
/** Replaces what an element holds, with the same kinds of children `h` takes. */
function napln(el: Element, ...kids: Kid[]) {
  el.replaceChildren();
  add(el, kids);
}
/** A link out; an address that is not http(s) stays plain text. */
/** The site's name without www, for a link's words. */
function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
/** A day as „18. 12. 2026“. */
const datum = (iso: string) => { const [r, m, d] = iso.split('-').map(Number); return `${d}. ${m}. ${r}`; };
function odkaz(text: string, url: string, cls = ''): HTMLElement {
  let ok = false;
  try { ok = /^https?:$/.test(new URL(url).protocol); } catch { /* not an address */ }
  return ok ? h(`a${cls && '.' + cls}`, { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : h(`span${cls && '.' + cls}`, null, text);
}
/** Icon + word, the way Weft labels things. */
const sIkonou = (ikona: IconName, ...kids: Kid[]) => [icon(ikona), h('span', null, kids)];
/** The mark of one answer: a pixel square, by shape as well as colour. */
const znak = (hod: Hodnota) => h(`i.z.${hod}`, { 'aria-hidden': 'true' }, hod === 'nevieme' ? '?' : null);
const odpovedTitul = (bod: string, o: Odpoved) => `${bod}: ${HODNOTA[o.h]}${o.pozn ? ` (${o.pozn})` : ''}`;
function obrazok(id: string, meno: string): HTMLElement {
  const src = OBRAZKY[id];
  return src ? h('img.obr', { src, alt: '', width: 16, height: 16 }) : h('span.obr.mono', { 'aria-hidden': 'true' }, meno.slice(0, 1).toUpperCase());
}

// ——— time ———

const mnozne = (n: number, [jeden, dva, pat]: [string, string, string]) => `${n} ${n === 1 ? jeden : n >= 2 && n <= 4 ? dva : pat}`;
/** How long something lasts: „12 min“, „2 h 14 min“, „9 dní“. */
function trva(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const hod = Math.floor(min / 60);
  if (hod < 48) return min % 60 && hod < 6 ? `${hod} h ${min % 60} min` : `${hod} h`;
  return mnozne(Math.floor(hod / 24), ['deň', 'dni', 'dní']);
}
function pred(t: number, teraz = Date.now()): string {
  const min = Math.round((teraz - t) / 60_000);
  if (min < 1) return 'práve teraz';
  if (min < 60) return `pred ${min} min`;
  const hod = Math.floor(min / 60);
  if (hod < 48) return `pred ${hod} h`;
  const dni = Math.floor(hod / 24);
  return `pred ${dni} dňami`;
}
const dve = (n: number) => String(n).padStart(2, '0');
function den(t: number, teraz = Date.now()): string {
  const d = new Date(t);
  return `${d.getDate()}. ${d.getMonth() + 1}.${d.getFullYear() === new Date(teraz).getFullYear() ? '' : ` ${d.getFullYear()}`}`;
}
const kedy = (t: number) => `${den(t)} ${dve(new Date(t).getHours())}:${dve(new Date(t).getMinutes())}`;

// ——— data ———

let kat: Katalog | null = null;
let katChyba: string | null = null;
let stav: Stav | null = null;
let stavChyba: string | null = null;

async function citaj<T>(subor: string): Promise<T> {
  if (LOKALNA) {
    const t = document.getElementById(`vlozene-${subor.replace('.json', '')}`)?.textContent?.trim() ?? '';
    if (!t.startsWith('{')) throw new Error('kópia ešte nemá stav, asus ho dopíše pri ďalšom zbere');
    return JSON.parse(t) as T;
  }
  const r = await fetch(subor, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}
const sprava = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function nacitajStav(): Promise<boolean> {
  const bolo = `${stav?.cas} ${stavChyba}`;
  try {
    stav = await citaj<Stav>('stav.json');
    stavChyba = null;
  } catch (e) {
    stavChyba = sprava(e); // the last good state stays on the page, marked old by its own time
  }
  return bolo !== `${stav?.cas} ${stavChyba}`;
}
async function nacitajKatalog() {
  try {
    kat = await citaj<Katalog>('siete.json');
    katChyba = null;
  } catch (e) {
    katChyba = sprava(e);
  }
}

/** One thing that is broken or worth a look now. `siete` are the networks it touches (their rows get a flag). */
type Nalez = { vaha: Exclude<Vaha, 'ok'>; co: string; detail?: string; siete: string[] };

function nalezy(teraz = Date.now()): Nalez[] {
  const out: Nalez[] = [];
  const siete = kat?.siete ?? [];
  if (!stav) {
    out.push({ vaha: 'zle', co: 'Stav z Weft servera sa nepodarilo načítať', detail: stavChyba ?? undefined, siete: [] });
    return out;
  }
  const vek = teraz - stav.cas;
  if (vek > STARE && LOKALNA) {
    out.push({
      vaha: 'zle', co: `Kópia v tomto počítači je stará ${trva(vek)}`, siete: [],
      detail: `stav z ${kedy(stav.cas)}; asus ju prepisuje každých 10 minút, keď je tento počítač zapnutý a v tailnete (živý prehľad je na weft.dvoriste.xyz), všetko nižšie je z toho času`,
    });
  } else if (vek > STARE) {
    out.push({
      vaha: 'zle', co: `Weft server sa neozval ${trva(vek)}`, siete: [],
      detail: `naposledy ${kedy(stav.cas)}; zber na asuse nebeží alebo asus nie je dostupný, všetko nižšie je z toho času`,
    });
  } else if (stavChyba) {
    out.push({ vaha: 'pozor', co: 'Nový stav sa nepodarilo načítať', detail: `${stavChyba}; ukazujem posledný z ${kedy(stav.cas)}`, siete: [] });
  }
  for (const [meno, s] of Object.entries(stav.beeper)) {
    const [slovo, vaha] = beeperStav(s);
    if (vaha === 'ok') continue;
    out.push({
      vaha, co: `${meno}: ${slovo} podľa Beeperu`, detail: 'výpadok u prevádzkovateľa siete, nie u nás',
      siete: siete.filter((x) => x.beeper === meno).map((x) => x.id),
    });
  }
  for (const s of stav.sluzby) {
    const nesie = siete.filter((x) => x.sluzby?.includes(s.unit)).map((x) => x.id);
    if (!s.aktivna) out.push({ vaha: 'zle', co: `Služba nebeží: ${s.unit}`, detail: s.restarty ? `${mnozne(s.restarty, ['reštart', 'reštarty', 'reštartov'])}` : undefined, siete: nesie });
    else if (s.restarty && (s.od === undefined || teraz - s.od < 60 * 60_000)) {
      out.push({ vaha: 'pozor', co: `Služba sa reštartuje: ${s.unit}`, detail: `${mnozne(s.restarty, ['reštart', 'reštarty', 'reštartov'])}${s.od ? `, naposledy ${pred(s.od, teraz)}` : ''}`, siete: nesie });
    }
  }
  for (const u of stav.ucty) {
    const [slovo, vaha] = ucetStav(u);
    if (vaha === 'ok') continue;
    const siet = siete.find((x) => x.id === u.siet);
    out.push({ vaha, co: `${siet?.meno ?? u.siet}: ${u.kto}${u.vlastnik ? '' : ' (hosť)'} je ${slovo}`, detail: u.chyba, siete: siet ? [siet.id] : [] });
  }
  for (const ch of stav.chyby) out.push({ vaha: 'pozor', co: 'Zber hlási chybu', detail: ch, siete: [] });
  for (const z of stav.trh) if (z.chyba) out.push({ vaha: 'pozor', co: `Zdroj trhu sa nedal prečítať: ${z.meno}`, detail: z.chyba, siete: [] });
  return out.sort((a, b) => Number(b.vaha === 'zle') - Number(a.vaha === 'zle'));
}

// ——— what the page is showing ———

const pamat = (k: string) => { try { return localStorage.getItem(`prehlad:${k}`); } catch { return null; } };
const zapamataj = (k: string, v: string) => { try { localStorage.setItem(`prehlad:${k}`, v); } catch { /* private window */ } };

const ui = {
  zoskupit: (pamat('zoskupit') === 'druh' ? 'druh' : 'stav') as 'stav' | 'druh',
  /** A value of the dimension the table is not grouped by, or null for all. */
  filter: null as string | null,
  riadok: null as string | null,
  /** Index into `stlpce`, -1 while the cursor is on the whole network. */
  stlpec: -1,
  aktivna: 'protokol' as Sekcia,
  /** The detail lies over the page (narrow screens only). */
  list: false,
  /** Part of a network's name: only those rows are drawn. */
  hladaj: '',
  /** Market groups whose whole list of news is open. */
  vsetky: new Set<string>(),
};
/** The checklist in the order of its groups, and the networks in the order they are drawn. */
let stlpce: Bod[] = [];
let riadky: Siet[] = [];
const riadokEl = new Map<string, HTMLElement>();
let zistene: Nalez[] = [];

const app = document.getElementById('app') as HTMLElement;
const hlava = h('header.hlava');
const sekcia = Object.fromEntries(SEKCIE.map((s) => [s, h('section', { id: s, 'aria-label': SEKCIA[s].meno })])) as Record<Sekcia, HTMLElement>;
const detail = h('aside.detail', { tabindex: -1, 'aria-label': 'Detail siete' });
const uzke = matchMedia('(max-width: 1179px)');

function kresli() {
  const y = scrollY;
  zistene = nalezy();
  kresliHlavu();
  if (!kat) {
    napln(app, hlava, h('main', null, h('p.cakam', null, katChyba ? `Katalóg sietí sa nepodarilo načítať (${katChyba}).` : 'Načítavam prehľad…'),
      katChyba && h('button.tlacidlo', { onclick: () => void start() }, sIkonou('undo', 'Skúsiť znova'))));
    return;
  }
  if (!sekcia.protokol.isConnected) app.replaceChildren(hlava, h('main', null, SEKCIE.map((s) => sekcia[s])));
  kresliProtokol(kat);
  kresliSiete(kat);
  kresliZdravie(kat);
  kresliTrh(kat);
  kresliCiel(kat);
  const zlych = zistene.filter((n) => n.vaha === 'zle').length;
  document.title = `${zistene.length ? `(${zlych || zistene.length}) ` : ''}Prehľad sietí`;
  vyskaHlavy();
  scrollTo(0, y);
}

// ——— the bar on top ———

const vekEl = h('span.vek');
function kresliHlavu() {
  const zlych = zistene.filter((n) => n.vaha === 'zle').length;
  const stare = zistene.find((n) => n.vaha === 'zle' && n.siete.length === 0 && (!stav || Date.now() - stav.cas > STARE));
  napln(hlava,
    h('div.lista', null,
      h('a.znacka', { href: '#protokol', onclick: (e) => { e.preventDefault(); skoc('protokol'); } }, h('img', { src: ZNACKA, alt: '', width: 24, height: 24 }), 'Prehľad sietí'),
      h('nav', { 'aria-label': 'Časti' }, SEKCIE.map((s, i) =>
        h(`button.karta${ui.aktivna === s ? '.on' : ''}`, { 'data-s': s, title: `${SEKCIA[s].meno} (${i + 1})`, onclick: () => skoc(s) },
          h('kbd', null, i + 1), icon(s === 'zdravie' && zistene.length ? 'square-alert' : SEKCIA[s].ikona), h('span', null, SEKCIA[s].meno),
          s === 'zdravie' && zistene.length ? h(`b.pocet${zlych ? '' : '.pozor'}`, { title: zlych ? 'nejde' : 'na pozretie' }, zlych || zistene.length) : null))),
      vekEl,
      h('button.karta.obnov', { title: 'Načítať stav znova (r)', onclick: () => void obnov() }, h('kbd', null, 'r'), icon('undo'), h('span', null, 'Obnoviť'))),
    stare ? h('p.poplach', { role: 'alert' }, icon('square-alert'), h('span', null, h('b', null, stare.co), stare.detail ? `: ${stare.detail}.` : '.')) : null);
  kresliVek();
}
function kresliVek() {
  napln(vekEl, LOKALNA ? 'kópia · ' : '', stav ? `stav ${pred(stav.cas)}` : 'stav chýba', kat ? h('span.kat', null, `katalóg ${katalogDen(kat.aktualne)}`) : null);
  vekEl.title = stav ? `Weft server naposledy meral ${kedy(stav.cas)}` : '';
  vekEl.classList.toggle('zle', !stav || Date.now() - stav.cas > STARE);
}
function katalogDen(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : s;
}
/** The sticky table head and the detail stand under the bar, however tall the alarm made it. */
function vyskaHlavy() {
  document.documentElement.style.setProperty('--hore', `${hlava.offsetHeight}px`);
}

// ——— 1 Protokol ———

function kresliProtokol(k: Katalog) {
  const p = k.protokol;
  const riadok = (b: Bod) => {
    const o = p.body[b.id];
    return h(`tr${o.h === 'ano' ? '' : '.slabe'}`, null, h('td.zn', { title: HODNOTA[o.h] }, znak(o.h)), h('th', { scope: 'row' }, b.meno),
      h('td.pozn', null, o.h === 'ano' ? o.pozn : [h('em', null, HODNOTA[o.h]), o.pozn ? `: ${o.pozn}` : null]));
  };
  const zoznam = (polozky: { meno: string; popis: string }[]) => h('dl.zoznam', null, polozky.map((x) => [h('dt', null, x.meno), h('dd', null, x.popis)]));
  napln(sekcia.protokol,
    h('h2.titul', null, 'Weft protokol'),
    h('p.veta', null, p.veta),
    h('div.protokol', null,
      h('div', null, h('h3', null, 'Čo vie na každom riadku'),
        h('table.body', null, skupinyBodov(k).map(([sk, body]) => h('tbody', null, h('tr.skn', null, h('th', { colspan: 3, scope: 'rowgroup' }, BOD_SKUPINA[sk])), body.map(riadok))))),
      h('div', null, h('h3', null, 'Čo pridáva nad všetky siete'), zoznam(p.navyse)),
      h('div', null, h('h3', null, 'Ako to vydrží neskôr'), zoznam(p.buducnost))));
}
function skupinyBodov(k: Katalog): [Bod['skupina'], Bod[]][] {
  return (Object.keys(BOD_SKUPINA) as Bod['skupina'][]).map((sk) => [sk, k.body.filter((b) => b.skupina === sk)] as [Bod['skupina'], Bod[]]).filter(([, b]) => b.length);
}

// ——— 2 Siete ———

const ZOSKUPIT = { stav: 'Stav', druh: 'Druh' } as const;
const kluc = (s: Siet, podla: 'stav' | 'druh') => (podla === 'stav' ? s.stav : s.skupina);
const slovo = (podla: 'stav' | 'druh', k: string) => (podla === 'stav' ? STAV[k as StavVoWefte] : DRUH[k as Siet['skupina']]) ?? k;
const druhy = (podla: 'stav' | 'druh') => Object.keys(podla === 'stav' ? STAV : DRUH);
const ine = () => (ui.zoskupit === 'stav' ? 'druh' : 'stav');

function kresliSiete(k: Katalog) {
  const skupiny = skupinyBodov(k);
  stlpce = skupiny.flatMap(([, b]) => b);
  const hlada = bezDiakritiky(ui.hladaj.trim());
  const vidno = k.siete.filter((s) => (!ui.filter || kluc(s, ine()) === ui.filter) && (!hlada || bezDiakritiky(`${s.meno} ${s.id}`).includes(hlada)));
  const casti = druhy(ui.zoskupit).map((d) => [d, vidno.filter((s) => kluc(s, ui.zoskupit) === d)] as const).filter(([, s]) => s.length);
  riadky = casti.flatMap(([, s]) => s);
  if (!riadky.some((s) => s.id === ui.riadok)) ui.riadok = riadky[0]?.id ?? null;
  ui.stlpec = Math.min(ui.stlpec, stlpce.length - 1);
  const zle = new Map<string, Exclude<Vaha, 'ok'>>();
  for (const n of zistene) for (const id of n.siete) if (zle.get(id) !== 'zle') zle.set(id, n.vaha);

  // The head is a staircase: each line's name hangs on a pole over its column, one step lower than the one before,
  // so nineteen names stay level and readable over columns narrower than a word. Groups end on the same bottom step.
  const stupnov = Math.max(...skupiny.map(([, b]) => b.length)) + 1;
  const hlavicky: HTMLElement[] = [];
  const bunky = (odpoved: (b: Bod) => Odpoved, kto: string) => skupiny.flatMap(([, body], g) => [
    g ? h('td.medzera') : null,
    body.map((b) => { const o = odpoved(b); return h('td.b', { title: `${kto}, ${odpovedTitul(b.meno, o)}`, 'data-c': stlpce.indexOf(b) }, znak(o.h)); }),
  ]);
  // The gap before a group grows until no earlier name reaches under one of its poles or into one of its names.
  const { ch, stlpec } = miery();
  const koniec = (x: number, meno: string) => x + stlpec / 2 + 6 + meno.length * ch;
  const polozene: { koniec: number; stupen: number }[] = [];
  let x = 0;
  for (const [g, [sk, body]] of skupiny.entries()) {
    const prvy = stupnov - body.length;
    if (g) {
      let zaciatok = x + 14;
      for (const p of polozene) for (let i = 0; i < body.length; i++) if (p.stupen >= prvy + i - (i ? 0 : 1)) zaciatok = Math.max(zaciatok, p.koniec + 6 - i * stlpec - stlpec / 2);
      const sirka = 2 * Math.ceil((zaciatok - x) / 2);
      hlavicky.push(h('th.medzera', { 'aria-hidden': 'true', style: `width:${sirka}px;min-width:${sirka}px` }));
      x += sirka;
    }
    polozene.push({ koniec: koniec(x, BOD_SKUPINA[sk]), stupen: prvy - 1 });
    body.forEach((b, i) => polozene.push({ koniec: koniec(x + i * stlpec, b.meno), stupen: prvy + i }));
    x += body.length * stlpec;
    body.forEach((b, i) => hlavicky.push(h('th.bod', { scope: 'col', 'data-c': stlpce.indexOf(b), style: `--y:${prvy + i}` },
      i === 0 ? h('span.skm', { 'aria-hidden': 'true' }, BOD_SKUPINA[sk]) : null, h('span.vlajka', null, b.meno))));
  }
  const presah = 2 * Math.ceil(Math.max(0, ...polozene.map((p) => p.koniec - x)) / 2) + 8;
  riadokEl.clear();
  const tabulka = h('table.tkan', { style: `--stupnov:${stupnov}` },
    h('thead', null,
      h('tr.schody', null, h('td.roh', { colspan: 3 }, legenda()), hlavicky, h('th.presah', { 'aria-hidden': 'true', style: `width:${presah}px;min-width:${presah}px` })),
      h('tr.weft', { title: 'Weft protokol: s ním sa porovnáva každá sieť' },
        h('th.meno', { scope: 'row' }, h('span.m', null, h('img.obr', { src: ZNACKA, alt: '', width: 16, height: 16 }), 'Weft')),
        h('td.cesta', null, 'Vlastný'), h('td.riz'), bunky((b) => k.protokol.body[b.id], 'Weft'), h('td.presah'))),
    casti.map(([d, siete]) => h('tbody', null,
      h('tr.skup', null, h('th', { colspan: 3, scope: 'rowgroup' }, slovo(ui.zoskupit, d), h('span.n', null, siete.length)), h('td', { colspan: stlpce.length + skupiny.length })),
      siete.map((s) => {
        const tr = h('tr.s', { 'data-s': s.id },
          h('th.meno', { scope: 'row' }, h('button.m', { onclick: () => { vyber(s.id, -1); otvorDetail(false); } }, obrazok(s.id, s.meno), h('span', null, s.meno),
            zle.has(s.id) ? h(`em.${zle.get(s.id)}`, null, zle.get(s.id) === 'zle' ? 'nejde' : 'pozor') : null)),
          h(`td.cesta.${s.cesta}`, { title: `Cesta: ${CESTA_VETA[s.cesta]}` }, CESTA[s.cesta]),
          h(`td.riz.${s.riziko}`, { title: `Riziko banu ${s.riziko}: ${RIZIKO[s.riziko]}` }, rizikoZnak(s.riziko), s.riziko),
          bunky((b) => s.body[b.id] ?? { h: 'nevieme' }, s.meno), h('td.presah'));
        riadokEl.set(s.id, tr);
        return tr;
      }))));
  tabulka.addEventListener('click', (e) => {
    const td = (e.target as Element).closest('td.b');
    const tr = td?.closest('tr.s');
    if (td instanceof HTMLElement && tr instanceof HTMLElement) { vyber(tr.dataset.s ?? null, Number(td.dataset.c)); otvorDetail(false); }
  });

  const filtre = [null, ...druhy(ine()).filter((d) => k.siete.some((s) => kluc(s, ine()) === d))];
  const voWefte = k.siete.filter((s) => s.stav === 'vo-wefte').length;
  napln(sekcia.siete,
    h('div.nadpis', null, h('h2.titul', null, 'Siete'), h('p', null, `${mnozne(k.siete.length, ['sieť', 'siete', 'sietí'])} proti jednému zoznamu, ${voWefte} z nich beží vo Wefte.`)),
    h('div.nastroje', null,
      h('span.popis', { id: 'zosk' }, h('kbd', null, 'g'), ' Zoskupiť'),
      h('div.seg', { role: 'radiogroup', 'aria-labelledby': 'zosk' }, (['stav', 'druh'] as const).map((z) =>
        h(`button${ui.zoskupit === z ? '.on' : ''}`, { role: 'radio', 'aria-checked': String(ui.zoskupit === z), onclick: () => zoskup(z) }, ZOSKUPIT[z]))),
      h('span.popis', null, h('kbd', null, 'f'), ' Ukázať'),
      h('div.cipy', null, filtre.map((f) => h(`button.cip${ui.filter === f ? '.on' : ''}`, { 'aria-pressed': String(ui.filter === f), onclick: () => filtruj(f) }, f ? slovo(ine(), f) : 'Všetko'))),
      h('label.popis', { for: 'hladaj' }, h('kbd', null, '/'), ' Hľadať'), hladajEl,
      // The arrows are the names of keys, not decoration. avoid-ai-design-ignore: CP3
      h('span.popis.klavesy', null, h('kbd', null, '↑↓'), ' sieť ', h('kbd', null, '←→'), ' bod ', h('kbd', null, 'Enter'), ' detail')),
    vidno.length ? null : h('p.ticho', null, `Žiadna sieť nesedí na „${ui.hladaj.trim()}“.`),
    h('div.plocha', null, h('div.tkan-okno', null, tabulka), detail));
  if (hladajMal) { hladajEl.focus(); hladajMal = false; }
  kresliKurzor(true);
}
const bezDiakritiky = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** One input for the whole life of the page, so typing in it survives each redraw of the table. */
const hladajEl = h('input.hladaj', { id: 'hladaj', type: 'search', placeholder: 'meno siete', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
let hladajMal = false;
hladajEl.addEventListener('input', () => {
  ui.hladaj = hladajEl.value;
  hladajMal = true; // the redraw moves the input, which takes its focus
  if (kat) kresliSiete(kat);
});
hladajEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { hladajEl.value = ui.hladaj = ''; hladajEl.blur(); if (kat) kresliSiete(kat); e.preventDefault(); }
  if (e.key === 'Enter' || e.key === 'ArrowDown') { hladajEl.blur(); e.preventDefault(); if (e.key === 'Enter') otvorDetail(true); }
});
/** The width of one character and of one checklist column in px: the font is monospaced, so a name's length is known. */
function miery() {
  const sonda = h('span', { style: 'position:absolute;visibility:hidden;white-space:pre' }, '0'.repeat(20));
  document.body.append(sonda);
  const ch = sonda.getBoundingClientRect().width / 20;
  sonda.remove();
  return { ch, stlpec: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stlpec')) || 26 };
}
function legenda() {
  return h('ul.legenda', { 'aria-label': 'Značky' }, (Object.keys(HODNOTA) as Hodnota[]).map((x) => h('li', { title: HODNOTA_VETA[x] }, znak(x), HODNOTA[x])));
}
function rizikoZnak(r: Riziko) {
  const n = Number(r.slice(1));
  return h('span.stupne', { 'aria-hidden': 'true' }, [1, 2, 3, 4].map((i) => h(`i${i <= n ? '.on' : ''}`)));
}

function zoskup(z: 'stav' | 'druh') {
  if (ui.zoskupit === z || !kat) return;
  ui.zoskupit = z;
  ui.filter = null;
  zapamataj('zoskupit', z);
  kresliSiete(kat);
}
function filtruj(f: string | null) {
  if (!kat) return;
  ui.filter = f;
  kresliSiete(kat);
}
function dalsiFilter() {
  if (!kat) return;
  const k = kat;
  const moznosti = [null, ...druhy(ine()).filter((d) => k.siete.some((s) => kluc(s, ine()) === d))];
  filtruj(moznosti[(moznosti.indexOf(ui.filter) + 1) % moznosti.length] ?? null);
}

/** Moves the cursor: a network (row) and maybe one line of it (column). */
function vyber(id: string | null, stlpec: number) {
  if (!id) return;
  const ina = id !== ui.riadok;
  ui.riadok = id;
  ui.stlpec = stlpec;
  kresliKurzor(ina);
  history.replaceState(null, '', `#siete/${id}`);
}
function kresliKurzor(inaSiet: boolean) {
  const t = sekcia.siete;
  for (const el of t.querySelectorAll('.kurzor, .k')) el.classList.remove('kurzor', 'k');
  const tr = ui.riadok ? riadokEl.get(ui.riadok) : undefined;
  tr?.classList.add('kurzor');
  if (ui.stlpec >= 0) for (const el of t.querySelectorAll(`.schody [data-c="${ui.stlpec}"], .weft [data-c="${ui.stlpec}"]`)) el.classList.add('k');
  tr?.querySelector(`[data-c="${ui.stlpec}"]`)?.classList.add('k');
  kresliDetail(inaSiet);
}
function posun(dr: number, dc: number): boolean {
  const i = riadky.findIndex((s) => s.id === ui.riadok);
  const ni = i + dr, nc = ui.stlpec + dc;
  if (ni < 0 || ni >= riadky.length || nc < -1 || nc >= stlpce.length) return false; // at an edge the page scrolls on
  vyber(riadky[ni]?.id ?? null, nc);
  riadokEl.get(ui.riadok ?? '')?.scrollIntoView({ block: 'nearest' });
  return true;
}

// ——— a network's detail, beside the table ———

function kresliDetail(odVrchu: boolean) {
  const s = kat?.siete.find((x) => x.id === ui.riadok);
  if (!kat || !s) { napln(detail, h('p.ticho', null, 'Tomuto filtru nezodpovedá žiadna sieť.')); return; }
  const k = kat;
  const bod = stlpce[ui.stlpec];
  const cast = (nadpis: string, ...kids: Kid[]) => (kids.flat(3).some(Boolean) ? [h('h3', null, nadpis), kids] : null);
  const veta = (text?: string) => (text ? h('p', null, text) : null);
  const ucty = stav?.ucty.filter((u) => u.siet === s.id) ?? [];
  const sluzby = (s.sluzby ?? []).map((unit) => stav?.sluzby.find((x) => x.unit === unit) ?? unit);
  const most = stav?.mosty.find((m) => m.repo === s.most);
  const beeper = s.beeper ? stav?.beeper[s.beeper] : undefined;
  const moje = zistene.filter((n) => n.siete.includes(s.id));

  napln(detail,
    h('button.spat', { onclick: zavriDetail }, sIkonou('chevron-left', 'Siete')),
    h('h2.titul', null, obrazok(s.id, s.meno), s.meno),
    h('p.stitky', null,
      h('span.stitok', { title: STAV_VETA[s.stav] }, STAV[s.stav]), h('span.stitok', null, DRUH[s.skupina]),
      h(`span.stitok.cesta.${s.cesta}`, { title: CESTA_VETA[s.cesta] }, `cesta: ${CESTA[s.cesta].toLowerCase()}`),
      h(`span.stitok.riz.${s.riziko}`, { title: RIZIKO[s.riziko] }, rizikoZnak(s.riziko), `riziko ${s.riziko}`)),
    h('p.ticho', null, `${STAV_VETA[s.stav]}; ${CESTA_VETA[s.cesta]}; ${RIZIKO[s.riziko]}.`),
    s.web || s.oSebe ? h('div.osebe', null,
      s.oSebe ? h('blockquote', { lang: s.oSebe.jazyk || undefined, cite: s.oSebe.zdroj }, `„${s.oSebe.text}“`) : h('p.ticho', null, 'Ich stránka o sebe nič nenapísala (alebo ju nedala prečítať).'),
      h('p.zdroj', null, s.web ? odkaz(`${hostOf(s.web)} ↗`, s.web) : null,
        s.oSebe && s.web && hostOf(s.oSebe.zdroj) !== hostOf(s.web) ? [h('span.ticho', null, ' · citát z '), odkaz(hostOf(s.oSebe.zdroj), s.oSebe.zdroj)] : null,
        s.oSebe ? h('span.ticho', null, ` · ${s.oSebe.kde === 'title' ? 'názov stránky' : s.oSebe.kde}, ${datum(s.oSebe.cas)}`) : null)) : null,
    moje.length ? h('ul.nalezy', null, moje.map(nalezEl)) : null,
    bod ? h('div.bodk', null, h('h3', null, bod.meno),
      h('p', null, znak((s.body[bod.id] ?? { h: 'nevieme' }).h), h('b', null, `${s.meno}: ${HODNOTA[(s.body[bod.id] ?? { h: 'nevieme' }).h]}`), s.body[bod.id]?.pozn ? `, ${s.body[bod.id]?.pozn}` : null),
      h('p', null, znak(k.protokol.body[bod.id].h), h('b', null, `Weft: ${HODNOTA[k.protokol.body[bod.id].h]}`), k.protokol.body[bod.id].pozn ? `, ${k.protokol.body[bod.id].pozn}` : null)) : null,
    cast('Ako je pripojená', veta(s.spojenie)),
    cast('Oficiálna cesta', veta(s.oficialne)),
    cast('Stiahnutie histórie', veta(s.historia)),
    cast('Prečo funguje inak', veta(s.preco)),
    cast('Čo má len ona', veta(s.svoje)),
    cast('Problémy a kto ich rieši', s.problemy.length ? null : h('p', null, 'Žiadny známy problém.'), s.problemy.map((p) => h('div.problem', null, h('p', null, p.co), h('p.ries', null, h(`span.stitok.${p.kto}`, null, KTO[p.kto]), p.riesenie)))),
    cast('Zoznam bod po bode', h('table.body', null, h('tbody', null, stlpce.map((b, i) => {
      const o = s.body[b.id] ?? { h: 'nevieme' as const };
      return h(`tr${i === ui.stlpec ? '.k' : ''}`, null, h('td.zn', { title: HODNOTA[o.h] }, znak(o.h)), h('th', { scope: 'row' }, b.meno), h('td.pozn', null, o.pozn ?? (o.h === 'ano' ? null : HODNOTA[o.h])));
    })))),
    cast('Most a jeho roadmapa', s.most ? h('p', null, odkaz(s.most, `https://github.com/${s.most}`)) : null,
      most ? [
        h('p.pomer', null, h('span.pruh', { 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round((100 * most.hotove) / Math.max(1, most.hotove + most.chyba))}%` })),
          `${most.hotove} hotových, ${most.chyba} chýba`),
        most.chybajuce.length ? h('ul.chyba', null, most.chybajuce.map((x) => h('li', null, x))) : null,
        h('p.ticho', null, [most.zmena ? `roadmapa sa zmenila ${pred(most.zmena)}` : null, most.push ? `posledný push ${pred(most.push)}` : null].filter(Boolean).join(', ')),
      ] : s.most ? h('p.ticho', null, 'Roadmapa mosta sa ešte nenačítala.') : null),
    cast('Beeper', s.beeper ? h('p', null, beeper ? h(`span.st.${beeperStav(beeper)[1]}`, null, beeperStav(beeper)[0]) : h('span.ticho', null, 'stav nepoznáme'), ` (${s.beeper} na beeperstatus.com)`) : null),
    cast('Prihlásenia', ucty.length ? h('table.riadky', null, h('tbody', null, ucty.map(ucetEl(false)))) : s.stav === 'vo-wefte' && stav ? h('p.ticho', null, 'Žiadne prihlásenie.') : null),
    cast('Služby, ktoré ju nesú', sluzby.length ? h('table.riadky.sluzby', null, h('tbody', null, sluzby.map(sluzbaEl))) : null),
    cast('Čo to dokazuje', s.overene?.length ? h('ul.overene', null, s.overene.map((x) => h('li', null, icon('check'), odkaz(x, `${FEATURES}${encodeURIComponent(x)}.md`)))) : null));
  if (odVrchu) detail.scrollTop = 0;
}
function otvorDetail(dnu: boolean) {
  if (uzke.matches) { ui.list = true; document.body.classList.add('s-listom'); }
  if (dnu || uzke.matches) detail.focus({ preventScroll: true });
}
function zavriDetail() {
  ui.list = false;
  document.body.classList.remove('s-listom');
  if (detail.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
}

const nalezEl = (n: Nalez) => h(`li.${n.vaha}`, null, icon('square-alert'), h('span', null, h('b', null, n.co), n.detail ? h('small', null, n.detail) : null));
const ucetEl = (sSietou: boolean) => (u: Ucet) => {
  const [slovo, vaha] = ucetStav(u);
  const siet = kat?.siete.find((x) => x.id === u.siet);
  return h('tr', null,
    h('th', { scope: 'row' }, sSietou ? h('span.m', null, obrazok(u.siet, siet?.meno ?? u.siet), siet?.meno ?? u.siet) : [u.kto, u.vlastnik ? null : h('span.ticho', null, ' hosť')]),
    h('td', null, h(`span.st.${vaha}`, null, slovo)), h('td.ticho', null, u.chyba ?? u.meno));
};
const unitMeno = (unit: string) => { const m = /^(matrix-spike-|weft-)(.+)$/.exec(unit); return m ? [h('span.ticho', null, m[1]), m[2]] : unit; };
function sluzbaEl(s: Sluzba | string) {
  if (typeof s === 'string') return h('tr', null, h('th', { scope: 'row' }, unitMeno(s)), h('td.ticho', { colspan: 3 }, stav ? 'zber ju nevidí' : ''));
  return h('tr', null, h('th', { scope: 'row' }, unitMeno(s.unit)),
    h('td', null, s.aktivna ? h('span.st.ok', null, s.od ? `beží ${trva(Date.now() - s.od)}` : 'beží') : h('span.st.zle', null, 'nebeží')),
    h('td.cislo', null, s.pamatMB === undefined ? null : `${s.pamatMB} MB`),
    h('td.cislo', null, s.restarty ? h('span.st.pozor', null, mnozne(s.restarty, ['reštart', 'reštarty', 'reštartov'])) : null));
}

// ——— 3 Zdravie ———

function kresliZdravie(k: Katalog) {
  const s = stav;
  const ludia = [...new Set((s?.ucty ?? []).slice().sort((a, b) => Number(b.vlastnik) - Number(a.vlastnik)).map((u) => u.kto))];
  const beeper = Object.entries(s?.beeper ?? {}).sort((a, b) => Number(beeperStav(a[1])[1] === 'ok') - Number(beeperStav(b[1])[1] === 'ok'));
  napln(sekcia.zdravie,
    h('div.nadpis', null, h('h2.titul', null, 'Zdravie'),
      h('p', null, s ? `Merané na Weft serveri ${pred(s.cas)} (${kedy(s.cas)}); ${LOKALNA ? 'toto je kópia v tomto počítači, asus ju prepisuje každých 10 minút; r ju načíta znova.' : 'stránka si stav berie znova každú minútu.'}` : 'Stav zo servera nemám.')),
    zistene.length
      ? h('ul.nalezy.velke', null, zistene.map(nalezEl))
      : h('p.dobre', null, icon('check-circle'), h('span', null, `Nič nie je pokazené: ${mnozne(s?.sluzby.length ?? 0, ['služba beží', 'služby bežia', 'služieb beží'])}, ${mnozne(s?.ucty.length ?? 0, ['prihlásenie drží', 'prihlásenia držia', 'prihlásení drží'])}, Beeper bez výpadku.`)),
    s ? h('div.zdravie', null,
      h('div', null, h('h3', null, sIkonou('users', 'Prihlásenia ľudí')),
        ludia.length ? ludia.map((kto) => {
          const jeho = s.ucty.filter((u) => u.kto === kto);
          return [h('h4', null, kto, h('span.ticho', null, jeho[0]?.vlastnik ? ' vlastník' : ' hosť')), h('table.riadky', null, h('tbody', null, jeho.map(ucetEl(true))))];
        }) : h('p.ticho', null, 'Zber nevidí žiadne prihlásenie.')),
      h('div', null, h('h3', null, sIkonou('play', 'Služby na asuse')),
        s.sluzby.length ? h('table.riadky.sluzby', null, h('tbody', null, s.sluzby.slice().sort((a, b) => Number(a.aktivna) - Number(b.aktivna)).map(sluzbaEl))) : h('p.ticho', null, 'Zber nevidí žiadnu službu.')),
      h('div', null, h('h3', null, sIkonou('eye', 'Beeper: výpadky sietí')),
        beeper.length ? h('table.riadky', null, h('tbody', null, beeper.map(([meno, st]) => {
          const siet = k.siete.find((x) => x.beeper === meno);
          return h('tr', null, h('th', { scope: 'row' }, h('span.m', null, obrazok(siet?.id ?? '', meno), meno)), h('td', null, h(`span.st.${beeperStav(st)[1]}`, null, beeperStav(st)[0])));
        }))) : h('p.ticho', null, 'Stav Beeperu sa nenačítal.'),
        s.beeperIncidenty.length ? [h('h4', null, 'Posledné incidenty'), novinky(s.beeperIncidenty.map((p) => ({ ...p, zdroj: '' })))] : null)) : null);
}

// ——— 4 Trh ———

type Novinka = Polozka & { zdroj: string };
function novinky(polozky: Novinka[]) {
  const sZdrojom = polozky.some((p) => p.zdroj);
  return h('table.novinky', null, h('tbody', null, polozky.map((p) => h('tr', null,
    h('td.cislo', { title: kedy(p.cas) }, den(p.cas)), sZdrojom ? h('td.ticho', null, p.zdroj) : null, h('td', null, odkaz(p.nazov, p.odkaz))))));
}

function kresliTrh(k: Katalog) {
  const s = stav;
  const skupiny = (Object.keys(TRH) as Hrac['skupina'][]).map((sk) => {
    const hraci = k.trh.filter((x) => x.skupina === sk);
    const zdroje = (s?.trh ?? []).filter((z) => z.skupina === sk);
    const podla = (a: Novinka, b: Novinka) => b.cas - a.cas;
    const vsetky = zdroje.flatMap((z) => z.polozky.map((p) => ({ ...p, zdroj: z.meno }))).sort(podla);
    // Closed, every source still shows its three newest, so a busy one never hides the others.
    const prve = zdroje.flatMap((z) => z.polozky.slice().sort((a, b) => b.cas - a.cas).slice(0, 3).map((p) => ({ ...p, zdroj: z.meno }))).sort(podla);
    const otvorene = ui.vsetky.has(sk);
    return hraci.length || zdroje.length ? h('div.trh', null,
      h('h3', null, TRH[sk]),
      hraci.map((x) => h('div.hrac', null, h('p.kto', null, odkaz(x.meno, x.odkaz)), h('p', null, x.postoj), h('p.sled', null, h('span.ticho', null, 'Sledovať: '), x.sledovat))),
      zdroje.length ? [
        h('h4', null, 'Čo je nové'),
        vsetky.length ? novinky(otvorene ? vsetky : prve) : h('p.ticho', null, 'Sledované zdroje zatiaľ nič nemajú.'),
        vsetky.length > prve.length ? h('button.viac', { 'aria-expanded': String(otvorene), onclick: () => { if (otvorene) ui.vsetky.delete(sk); else ui.vsetky.add(sk); kresliTrh(k); } },
          otvorene ? sIkonou('chevron-up', 'Len najnovšie') : sIkonou('chevron-down', `Ukázať všetky (${vsetky.length})`)) : null,
        h('p.zdroje', null, h('span.ticho', null, 'Zdroje: '), zdroje.map((z, i) => [i ? ', ' : null, odkaz(z.meno, z.odkaz), z.chyba ? h('span.st.pozor', null, ` nedal sa prečítať (${z.chyba})`) : null])),
      ] : null) : null;
  });
  napln(sekcia.trh,
    h('div.nadpis', null, h('h2.titul', null, 'Trh'), h('p', null, 'Kto kam smeruje a čo sledovať; pod každou skupinou najnovšie zo sledovaných zdrojov, od najnovšieho.')),
    skupiny);
}

// ——— 5 Cieľ ———

function kresliCiel(k: Katalog) {
  const c = k.ciel;
  if (!c) { napln(sekcia.ciel, h('div.nadpis', null, h('h2.titul', null, 'Cieľ'), h('p', null, 'Katalóg ciele nemá.'))); return; }
  const hotovych = c.body.filter((b) => b.stav === 'hotove').length;
  napln(sekcia.ciel,
    h('div.nadpis', null, h('h2.titul', null, 'Cieľ: kedy hľadať ľudí'), h('p', null, `${hotovych} z ${c.body.length} hotové`)),
    h('p.veta', null, c.veta),
    h('div.trh', null, c.body.map((b) => h('div.hrac', null,
      h('p.kto', null, h('b', null, b.meno), h('br'), h(`span.st.${CIEL[b.stav][1]}`, null, CIEL[b.stav][0])),
      h('p', null, b.teraz),
      h('p.sled', null, h('span.ticho', null, 'Ďalej: '), b.dalej)))),
    c.preco.length ? h('div.trh', null, h('h3', null, 'Prečo to ľudia budú chcieť'),
      h('dl.zoznam', null, c.preco.map((x) => [h('dt', null, x.meno), h('dd', null, x.popis)]))) : null);
}

// ——— moving around ———

function skoc(s: Sekcia) {
  zavriDetail();
  sekcia[s].scrollIntoView({ block: 'start' });
  history.replaceState(null, '', s === 'siete' && ui.riadok ? `#siete/${ui.riadok}` : `#${s}`);
  aktivna();
}
/** The part under the bar now: it owns the arrow keys and is lit in the bar. */
function aktivna() {
  const hrana = hlava.offsetHeight + innerHeight * 0.3;
  let teraz: Sekcia = 'protokol';
  for (const s of SEKCIE) if (sekcia[s].isConnected && sekcia[s].getBoundingClientRect().top <= hrana) teraz = s;
  if (teraz === ui.aktivna) return;
  ui.aktivna = teraz;
  for (const b of hlava.querySelectorAll<HTMLElement>('.karta[data-s]')) b.classList.toggle('on', b.dataset.s === teraz);
}
let caka = false;
window.addEventListener('scroll', () => {
  if (caka) return;
  caka = true;
  requestAnimationFrame(() => { caka = false; aktivna(); });
}, { passive: true });
window.addEventListener('resize', vyskaHlavy);
uzke.addEventListener('change', () => { if (!uzke.matches) zavriDetail(); });
// The staircase is laid out from the font's real width: once the font is in, and when a phone turns.
void document.fonts.ready.then(() => { if (kat) kresliSiete(kat); });
matchMedia('(max-width: 700px) and (hover: none)').addEventListener('change', () => { if (kat) kresliSiete(kat); });

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target instanceof HTMLElement ? e.target : null;
  if (t?.closest('input, textarea, select')) return;
  const vDetaile = !!t && detail.contains(t);
  if (e.key === 'Escape') { if (vDetaile || ui.list) { zavriDetail(); e.preventDefault(); } return; }
  const cislo = SEKCIE[Number(e.key) - 1];
  if (cislo) { skoc(cislo); e.preventDefault(); return; }
  if (e.key === 'r') { void obnov(); return; }
  if (e.key === '/') { if (ui.aktivna !== 'siete') skoc('siete'); hladajEl.focus(); e.preventDefault(); return; }
  if (vDetaile) return; // inside the detail the arrows scroll it
  if (e.key === 'g') { zoskup(ine()); return; }
  if (e.key === 'f') { dalsiFilter(); return; }
  if (ui.aktivna !== 'siete') return;
  const krok: Record<string, [number, number]> = {
    ArrowDown: [1, 0], j: [1, 0], ArrowUp: [-1, 0], k: [-1, 0], ArrowRight: [0, 1], l: [0, 1], ArrowLeft: [0, -1], h: [0, -1],
  };
  const k = krok[e.key];
  if (k) { if (posun(k[0], k[1])) e.preventDefault(); return; }
  if (e.key === 'Enter' && !t?.closest('button, a')) { otvorDetail(true); e.preventDefault(); }
});

// ——— start and refresh ———

async function obnov() {
  if (LOKALNA) { location.reload(); return; } // the file on the disk is newer once asus rewrote it
  if (await nacitajStav()) kresli();
  else kresliVek();
}
async function start() {
  await Promise.all([nacitajKatalog(), nacitajStav()]);
  const [cast, siet] = location.hash.slice(1).split('/');
  if (siet) ui.riadok = decodeURIComponent(siet);
  kresli();
  const s = SEKCIE.find((x) => x === cast);
  if (s && kat) sekcia[s].scrollIntoView({ block: 'start' });
  aktivna();
}
void start();
if (!LOKALNA) setInterval(() => void obnov(), 60_000);
// The age in the bar moves on its own; crossing 30 minutes redraws the page with the alarm.
let boloStare = false;
setInterval(() => {
  const stare = !!stav && Date.now() - stav.cas > STARE;
  if (stare !== boloStare) { boloStare = stare; kresli(); } else kresliVek();
}, 20_000);
