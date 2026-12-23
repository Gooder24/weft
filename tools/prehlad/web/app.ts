// The page of weft.dvoriste.xyz („Prehľad sietí“): Weft's own protocol on top, every network against one checklist
// (with multi-filter and global search), how each one's messages come in and go out through Matrix, Terms of Service + Stonebridge vs Ropebridge + continuously updated pile of
// bans/suspensions, live health, the market, and goals. It reads two files from its own origin, siete.json (the
// catalog, ../siete.ts) and stav.json (measured on asus, ../zber.ts), and nothing else; ../typy.ts is the contract.
//
// Keys: 1–7 jump to the parts, / searches everything, arrows (or hjkl) walk the table, Enter goes into the network's
// detail, Esc clears search or closes the detail, g regroups, f cycles version filter, r reads the state again. Every
// text comes in through textContent; a link is followed only when it is http(s).
import { icon, type IconName } from '../../../app/src/icons.ts';
import type {
  BanPripad, BanStavPriciny, BanZasah, Bod, BodId, Cesta, Ciel, Hodnota, Hrac, Kanal, Katalog, MetodaId, MetodaPopis, Odpoved,
  OslovenieStav, Polozka, Riziko, Siet, Sluzba, Stav, StavVoWefte, TosVerdikt, TosZmena, Ucet, ZivyBan,
} from '../typy.ts';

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
  chat: 'Chat', socialne: 'Sociálne', praca: 'Práca', mail: 'Mail', podpora: 'Podpora na weboch', skola: 'Škola',
  urady: 'Úrady, banky a zdravie', komunity: 'Fóra, kluby a rodina', zabavne: 'Zábavné', nakupy: 'Nákupy, doručenie a cesty',
  matching: 'Matching a zoznamky', hry: 'Hry', otvorene: 'Otvorené', telefon: 'Telefón',
};
/** One method in the table's two columns; its full name and words are the catalog's (metody.ts). */
const METODA: Record<MetodaId, string> = {
  api: 'API', protokol: 'Protokol', imap: 'Schránka', mail: 'Mail', notifikacia: 'Notifikácia', sms: 'SMS', bot: 'Bot',
  zariadenie: 'Zariadenie', appka: 'Appka u nás', relacia: 'Relácia', rss: 'RSS', export: 'Export', okno: 'Ich stránka', nic: 'nedá sa',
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
const KANAL: Record<Kanal, string> = { stable: 'Stonebridge', fringe: 'Ropebridge', 'zatial-nie': 'Bez cesty' };
const KANAL_KRATKY: Record<Kanal, string> = { stable: 'Stonebridge', fringe: 'Ropebridge', 'zatial-nie': '—' };
const KANAL_VETA: Record<Kanal, string> = {
  stable: '100 % legálne (T0 bez kontaktu, oficiálne API, otvorený protokol alebo DMA zmluva)',
  fringe: 'všetko zo Stonebridge + neoficiálne mosty a sivá zóna s priznaným rizikom banu',
  'zatial-nie': 'dnes bez použiteľnej cesty',
};
const TOS_VERDIKT: Record<TosVerdikt, string> = {
  'bez-kontaktu': 'Bez kontaktu (T0)',
  legalne: 'V súlade s ToS',
  'siva-zona': 'Sivá zóna / neriešia',
  'porusuje-tolerovane': 'Porušuje ToS (tolerované)',
  'porusuje-prisne': 'Porušuje ToS (prísne)',
};
const BAN_ZASAH: Record<BanZasah, string> = {
  ban: 'Trvalý ban',
  docasny: 'Dočasný lock',
  shadowban: 'Shadowban',
  odpojenie: 'Odpojenie / varovanie',
};
const BAN_PRICINA_STAV: Record<BanStavPriciny, string> = {
  znama: 'Príčina známa',
  neista: 'Príčina neistá',
  neznama: 'Príčina neznáma',
};
const OSLOVENIE: Record<OslovenieStav, string> = {
  'na-oslovenie': 'Na oslovenie',
  oslovene: 'Oslovené',
  odpovedal: 'Odpovedal',
  netreba: 'Netreba oslovovať',
};
const BOD_SKUPINA: Record<Bod['skupina'], string> = { spravy: 'Správy', ludia: 'Ľudia', spojenie: 'Spojenie' };
const KTO: Record<Siet['problemy'][number]['kto'], string> = { matrix: 'rieši Matrix', siet: 'rieši sieť', my: 'riešime my' };
const TRH: Record<Hrac['skupina'], string> = {
  mosty: 'Mosty', 'matrix-dma': 'Matrix a zákon (DMA)', domace: 'Domáce servery a lokálna AI', 'ai-agenti': 'AI agenti v správach',
};

type Vaha = 'ok' | 'pozor' | 'zle';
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

const SEKCIE = ['protokol', 'metody', 'siete', 'tos', 'zdravie', 'trh', 'ciel'] as const;
type Sekcia = (typeof SEKCIE)[number];
const SEKCIA: Record<Sekcia, { meno: string; ikona: IconName }> = {
  protokol: { meno: 'Protokol', ikona: 'book-open' },
  metody: { meno: 'Metódy', ikona: 'arrows-horizontal' },
  siete: { meno: 'Siete', ikona: 'link' },
  tos: { meno: 'ToS a bany', ikona: 'square-alert' },
  zdravie: { meno: 'Zdravie', ikona: 'bell' },
  trh: { meno: 'Trh', ikona: 'coins' },
  ciel: { meno: 'Cieľ', ikona: 'flag' },
};
const CIEL: Record<Ciel['stav'], [slovo: string, vaha: Vaha]> = {
  hotove: ['hotové', 'ok'], rozpracovane: ['rozpracované', 'pozor'], 'na-rozhodnutie': ['čaká na rozhodnutie', 'pozor'], nezacate: ['nezačaté', 'zle'],
};

const KLUC_MOSTY = ['whatsapp', 'messenger', 'instagram', 'discord', 'telegram', 'signal', 'gmessages', 'slack', 'linkedin', 'x', 'googlechat', 'edupage', 'imessage', 'snapchat'];
const STARE = 30 * 60_000;
const FEATURES = 'https://github.com/Gooder24/weft/blob/main/features/';
const LOKALNE_BANY_KLUC = 'prehlad:lokalne-bany';

// ——— building the DOM ———

type Kid = Node | string | number | null | undefined | false | Kid[];
type Attrs = Record<string, string | number | boolean | null | undefined | ((e: Event) => void)>;

function h(sel: string, attrs?: Attrs | null, ...kids: Kid[]): HTMLElement {
  const [tag, ...cls] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = String(v);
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
function napln(el: Element, ...kids: Kid[]) {
  el.replaceChildren();
  add(el, kids);
}
function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
const datum = (iso: string) => { const [r, m, d] = iso.split('-').map(Number); return `${d}. ${m}. ${r}`; };
function odkaz(text: string, url: string, cls = ''): HTMLElement {
  let ok = false;
  try { ok = /^https?:$/.test(new URL(url).protocol); } catch { /* not an address */ }
  return ok ? h(`a${cls && '.' + cls}`, { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : h(`span${cls && '.' + cls}`, null, text);
}
const sIkonou = (ikona: IconName, ...kids: Kid[]) => [icon(ikona), h('span', null, kids)];
const znak = (hod: Hodnota) => h(`i.z.${hod}`, { 'aria-hidden': 'true' }, hod === 'nevieme' ? '?' : null);
const odpovedTitul = (bod: string, o: Odpoved) => `${bod}: ${HODNOTA[o.h]}${o.pozn ? ` (${o.pozn})` : ''}`;
function obrazok(id: string, meno: string): HTMLElement {
  const src = OBRAZKY[id];
  return src ? h('img.obr', { src, alt: '', width: 16, height: 16 }) : h('span.obr.mono', { 'aria-hidden': 'true' }, meno.slice(0, 1).toUpperCase());
}
async function skopiruj(text: string, btn: HTMLElement, povodny: string) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Skopírované';
    setTimeout(() => { btn.textContent = povodny; }, 1800);
  } catch {
    prompt('Skopíruj si tento text:', text);
  }
}

// ——— time ———

const mnozne = (n: number, [jeden, dva, pat]: [string, string, string]) => `${n} ${n === 1 ? jeden : n >= 2 && n <= 4 ? dva : pat}`;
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

// ——— text search helpers ———

const bezDiakritiky = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dotazSlova = () => bezDiakritiky(ui.hladaj.trim()).split(/\s+/).filter(Boolean);
const sediText = (haystack: string, slova: string[]) => {
  if (!slova.length) return true;
  const norm = bezDiakritiky(haystack);
  return slova.every((w) => norm.includes(w));
};

// ——— data ———

let kat: Katalog | null = null;
let katChyba: string | null = null;
let stav: Stav | null = null;
let stavChyba: string | null = null;

type LokalnyBan = BanPripad & { lokalny: true };
function citajLokalneBany(): LokalnyBan[] {
  try {
    const raw = localStorage.getItem(LOKALNE_BANY_KLUC);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LokalnyBan[];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
function ulozLokalneBany(list: LokalnyBan[]) {
  textyKat = null;
  try { localStorage.setItem(LOKALNE_BANY_KLUC, JSON.stringify(list)); } catch { /* private window */ }
}
let lokalneBany: LokalnyBan[] = citajLokalneBany();
const vsetkyKuratorskeBany = (): (BanPripad & { lokalny?: true })[] => [...lokalneBany, ...(kat?.bany ?? [])];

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
    stavChyba = sprava(e);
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

type Zoskupenie = 'stav' | 'metoda' | 'druh' | 'verzia' | 'riziko';
const ZOSKUPENIA: Zoskupenie[] = ['stav', 'metoda', 'druh', 'verzia', 'riziko'];
/** A group of the table shows this many networks until „Ukázať všetky“. */
const PRVYCH = 30;
const ulozeneZosk = pamat('zoskupit') as Zoskupenie | null;

const ui = {
  zoskupit: (ulozeneZosk && ZOSKUPENIA.includes(ulozeneZosk) ? ulozeneZosk : 'stav') as Zoskupenie,
  /** Combinable filters in Siete. */
  kanal: null as Kanal | null,
  stavFilter: null as StavVoWefte | null,
  druhFilter: null as Siet['skupina'] | null,
  prijemFilter: null as MetodaId | null,
  posielanieFilter: null as MetodaId | null,
  rizikoFilter: null as Riziko | null,
  tosFilter: null as TosVerdikt | null,
  bodFilter: null as BodId | null,
  lenBany: false,
  viacFiltrov: false,
  /** Filters in ToS & Bany. */
  banSiet: null as string | null,
  banZasah: null as BanZasah | null,
  banPricina: null as 'znama' | 'neista' | 'na-oslovenie' | null,
  ziveAjZaradene: false,
  pridatBanOtvorene: false,
  /** Table cursor and global search. */
  riadok: null as string | null,
  stlpec: -1,
  aktivna: 'protokol' as Sekcia,
  list: false,
  hladaj: '',
  vsetky: new Set<string>(),
  /** Groups of the table shown whole, and methods whose networks are listed. */
  cele: new Set<string>(),
  metody: new Set<MetodaId>(),
};

let stlpce: Bod[] = [];
let riadky: Siet[] = [];
const riadokEl = new Map<string, HTMLElement>();
let zistene: Nalez[] = [];

const app = document.getElementById('app') as HTMLElement;
const hlava = h('header.hlava');
const sekcia = Object.fromEntries(SEKCIE.map((s) => [s, h('section', { id: s, 'aria-label': SEKCIA[s].meno })])) as Record<Sekcia, HTMLElement>;
const detail = h('aside.detail', { tabindex: -1, 'aria-label': 'Detail siete' });
const uzke = matchMedia('(max-width: 1339px)');

/** One global search input kept alive across redraws so typing never loses focus. */
const hladajEl = h('input.hladaj-vstup', {
  id: 'hladaj',
  type: 'search',
  placeholder: 'hľadať hocičo: sieť, ban, ToS, dôvod, funkciu…',
  autocomplete: 'off',
  spellcheck: 'false',
  'aria-label': 'Hľadať v celom prehľade',
}) as HTMLInputElement;
let hladajMal = false;
hladajEl.addEventListener('input', () => {
  ui.hladaj = hladajEl.value;
  hladajMal = true;
  kresli();
});
hladajEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hladajEl.value = ui.hladaj = '';
    hladajEl.blur();
    kresli();
    e.preventDefault();
  } else if (e.key === 'Enter') {
    hladajEl.blur();
    const z = spocitajZhody();
    if (z.siete > 0) { skoc('siete'); otvorDetail(false); }
    else if (z.bany + z.ziveBany + z.tosZmeny > 0) skoc('tos');
    else if (z.trh > 0) skoc('trh');
    else if (z.metody > 0) skoc('metody');
    else if (z.protokol > 0) skoc('protokol');
    else if (z.ciel > 0) skoc('ciel');
    e.preventDefault();
  }
});

// ——— search matching across the whole dashboard ———

function banyPreSiet(id: string): (BanPripad & { lokalny?: true })[] {
  return vsetkyKuratorskeBany().filter((b) => b.siet === id);
}
function ziveBanyPreSiet(id: string): ZivyBan[] {
  return (stav?.noveBany ?? []).filter((b) => b.siet === id);
}
function pocetBanovSiete(id: string): number {
  const kur = banyPreSiet(id).length;
  const nove = ziveBanyPreSiet(id).filter((z) => !z.vZbierke).length;
  return kur + nove;
}

/** Each network's words, made once per catalog: 400 of them are searched at every letter typed. */
let textyKat: Katalog | null = null;
let texty = new Map<string, string>();
function sediSiet(s: Siet, slova: string[]): boolean {
  if (textyKat !== kat) { textyKat = kat; texty = new Map(); }
  let t = texty.get(s.id);
  if (t === undefined) texty.set(s.id, t = bezDiakritiky(textSiete(s)));
  return slova.every((w) => t.includes(w));
}

function textSiete(s: Siet): string {
  const t = s.tos;
  const m = s.metoda;
  const body = Object.entries(s.body).map(([id, o]) => `${id} ${o?.h ?? ''} ${o?.pozn ?? ''}`).join(' ');
  const prob = s.problemy.map((p) => `${p.co} ${p.riesenie} ${p.kto}`).join(' ');
  const bany = banyPreSiet(s.id).map((b) => `${b.nastroj} ${b.autor} ${b.coSaStalo} ${b.pricina} ${b.zasah} ${b.oslovenie}`).join(' ');
  return [
    s.meno, s.id, DRUH[s.skupina], STAV[s.stav], CESTA[s.cesta], s.riziko, RIZIKO[s.riziko],
    s.spojenie, s.oficialne, s.historia, s.preco, s.svoje ?? '', s.most ?? '', s.web ?? '', s.oSebe?.text ?? '',
    t ? `${KANAL[t.kanal]} ${t.kanal} ${TOS_VERDIKT[t.verdikt]} ${t.shadowban} ${t.docasnyBan} ${t.trvalyBan} ${t.pravidlo} ${t.dohoda} ${t.ochrana ?? ''}` : '',
    m ? `${METODA[m.prijem.m]} ${m.prijem.ako} ${METODA[m.posielanie.m]} ${m.posielanie.ako} ${m.krok}` : '',
    body, prob, bany,
  ].join(' ');
}

function sediBan(b: BanPripad, slova: string[]): boolean {
  const meno = kat?.siete.find((x) => x.id === b.siet)?.meno ?? b.siet;
  return sediText([
    meno, b.siet, BAN_ZASAH[b.zasah], b.zasah, b.nastroj, b.datum, b.autor, b.zdrojMeno,
    b.coSaStalo, b.pricina, BAN_PRICINA_STAV[b.stavPriciny], OSLOVENIE[b.oslovenie], b.oslovenie,
    b.zmenaMosta?.popis ?? '', b.odpoved ?? '', (b.otazky ?? []).join(' '),
  ].join(' '), slova);
}

function sediZivyBan(z: ZivyBan, slova: string[]): boolean {
  const meno = kat?.siete.find((x) => x.id === z.siet)?.meno ?? z.siet;
  return sediText([meno, z.siet, z.repo, `#${z.cislo}`, z.nazov, z.autor, z.uryvok ?? ''].join(' '), slova);
}

function sediTosZmena(z: TosZmena, slova: string[]): boolean {
  const meno = kat?.siete.find((x) => x.id === z.siet)?.meno ?? z.siet;
  return sediText([meno, z.siet, z.sluzba, z.dokument, z.repo].join(' '), slova);
}

function filtrovaneSiete(k: Katalog): Siet[] {
  const slova = dotazSlova();
  return k.siete.filter((s) => {
    if (ui.kanal && (s.tos?.kanal ?? 'zatial-nie') !== ui.kanal) return false;
    if (ui.stavFilter && s.stav !== ui.stavFilter) return false;
    if (ui.druhFilter && s.skupina !== ui.druhFilter) return false;
    if (ui.prijemFilter && s.metoda?.prijem.m !== ui.prijemFilter) return false;
    if (ui.posielanieFilter && s.metoda?.posielanie.m !== ui.posielanieFilter) return false;
    if (ui.rizikoFilter && s.riziko !== ui.rizikoFilter) return false;
    if (ui.tosFilter && s.tos?.verdikt !== ui.tosFilter) return false;
    if (ui.bodFilter) {
      const hVal = s.body[ui.bodFilter]?.h;
      if (hVal !== 'ano' && hVal !== 'ciastocne') return false;
    }
    if (ui.lenBany && pocetBanovSiete(s.id) === 0) return false;
    if (slova.length && !sediSiet(s, slova)) return false;
    return true;
  });
}

function pocetAktivnychFiltrovSieti(): number {
  return [ui.kanal, ui.stavFilter, ui.druhFilter, ui.prijemFilter, ui.posielanieFilter, ui.rizikoFilter, ui.tosFilter, ui.bodFilter].filter(Boolean).length + (ui.lenBany ? 1 : 0);
}

function spocitajZhody() {
  const slova = dotazSlova();
  if (!kat || !slova.length) return { siete: 0, bany: 0, ziveBany: 0, tosZmeny: 0, protokol: 0, metody: 0, trh: 0, ciel: 0 };
  const p = kat.protokol;
  const protokol = kat.body.filter((b) => sediText(`${b.meno} ${p.body[b.id].pozn ?? ''}`, slova)).length
    + p.navyse.filter((x) => sediText(`${x.meno} ${x.popis}`, slova)).length
    + p.buducnost.filter((x) => sediText(`${x.meno} ${x.popis}`, slova)).length;
  const metody = (kat.metody ?? []).filter((x) => sediText(textMetody(x), slova)).length;
  const siete = filtrovaneSiete(kat).length;
  const bany = vsetkyKuratorskeBany().filter((b) => sediBan(b, slova)).length;
  const ziveBany = (stav?.noveBany ?? []).filter((z) => sediZivyBan(z, slova)).length;
  const tosZmeny = (stav?.tosZmeny ?? []).filter((z) => sediTosZmena(z, slova)).length;
  const trh = kat.trh.filter((x) => sediText(`${x.meno} ${x.postoj} ${x.sledovat}`, slova)).length
    + (stav?.trh ?? []).flatMap((z) => z.polozky).filter((x) => sediText(x.nazov, slova)).length;
  const ciel = (kat.ciel?.body ?? []).filter((b) => sediText(`${b.meno} ${b.teraz} ${b.dalej}`, slova)).length
    + (kat.ciel?.preco ?? []).filter((x) => sediText(`${x.meno} ${x.popis}`, slova)).length;
  return { siete, bany, ziveBany, tosZmeny, protokol, metody, trh, ciel };
}

// ——— redraw ———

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
  kresliMetody(kat);
  kresliSiete(kat);
  kresliTosABany(kat);
  kresliZdravie(kat);
  kresliTrh(kat);
  kresliCiel(kat);
  const zlych = zistene.filter((n) => n.vaha === 'zle').length;
  document.title = `${zistene.length ? `(${zlych || zistene.length}) ` : ''}Prehľad sietí`;
  vyskaHlavy();
  if (hladajMal) { hladajEl.focus(); hladajMal = false; }
  else scrollTo(0, y);
}

// ——— top bar + global search ———

const vekEl = h('span.vek');
function kresliHlavu() {
  const zlych = zistene.filter((n) => n.vaha === 'zle').length;
  const stare = zistene.find((n) => n.vaha === 'zle' && n.siete.length === 0 && (!stav || Date.now() - stav.cas > STARE));
  const naOslovenie = vsetkyKuratorskeBany().filter((b) => b.oslovenie === 'na-oslovenie').length;
  const slova = dotazSlova();
  const zhody = slova.length ? spocitajZhody() : null;

  const hladajBox = h('div.hladaj-box', null,
    icon('search', 18),
    hladajEl,
    ui.hladaj
      ? h('button.vymaz', { title: 'Vyčistiť hľadanie (Esc)', 'aria-label': 'Vyčistiť hľadanie', onclick: () => { hladajEl.value = ui.hladaj = ''; kresli(); } }, icon('close', 16))
      : h('kbd', { title: 'Skratka na hľadanie' }, '/'));

  napln(hlava,
    h('div.lista', null,
      h('a.znacka', { href: '#protokol', onclick: (e) => { e.preventDefault(); skoc('protokol'); } }, h('img', { src: ZNACKA, alt: '', width: 24, height: 24 }), 'Prehľad sietí'),
      h('nav', { 'aria-label': 'Časti' }, SEKCIE.map((s, i) =>
        h(`button.karta${ui.aktivna === s ? '.on' : ''}`, { 'data-s': s, title: `${SEKCIA[s].meno} (${i + 1})`, onclick: () => skoc(s) },
          h('kbd', null, i + 1), icon(s === 'zdravie' && zistene.length ? 'square-alert' : SEKCIA[s].ikona), h('span', null, SEKCIA[s].meno),
          s === 'zdravie' && zistene.length ? h(`b.pocet${zlych ? '' : '.pozor'}`, { title: zlych ? 'nejde' : 'na pozretie' }, zlych || zistene.length) : null,
          s === 'tos' && naOslovenie ? h('b.pocet.pozor', { title: `${naOslovenie} prípadov na oslovenie` }, naOslovenie) : null))),
      hladajBox,
      vekEl,
      h('button.karta.obnov', { title: 'Načítať stav znova (r)', onclick: () => void obnov() }, h('kbd', null, 'r'), icon('undo'), h('span', null, 'Obnoviť'))),
    zhody ? h('div.hladaj-pruh', { role: 'status' },
      h('span.ticho', null, `Hľadanie „${ui.hladaj.trim()}“:`),
      h(`button.cip${zhody.siete ? '.on' : ''}`, { onclick: () => skoc('siete') }, `Siete: ${zhody.siete}`),
      h(`button.cip${zhody.bany + zhody.ziveBany + zhody.tosZmeny ? '.on' : ''}`, { onclick: () => skoc('tos') }, `ToS a bany: ${zhody.bany + zhody.ziveBany + zhody.tosZmeny}`),
      h(`button.cip${zhody.trh ? '.on' : ''}`, { onclick: () => skoc('trh') }, `Trh: ${zhody.trh}`),
      h(`button.cip${zhody.metody ? '.on' : ''}`, { onclick: () => skoc('metody') }, `Metódy: ${zhody.metody}`),
      h(`button.cip${zhody.protokol ? '.on' : ''}`, { onclick: () => skoc('protokol') }, `Protokol: ${zhody.protokol}`),
      h(`button.cip${zhody.ciel ? '.on' : ''}`, { onclick: () => skoc('ciel') }, `Cieľ: ${zhody.ciel}`),
      h('button.cip', { onclick: () => { hladajEl.value = ui.hladaj = ''; kresli(); } }, 'Vyčistiť')) : null,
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
function vyskaHlavy() {
  document.documentElement.style.setProperty('--hore', `${hlava.offsetHeight}px`);
}

// ——— 1 Protokol ———

function kresliProtokol(k: Katalog) {
  const p = k.protokol;
  const slova = dotazSlova();
  const riadok = (b: Bod) => {
    const o = p.body[b.id];
    const sedi = !slova.length || sediText(`${b.meno} ${o.pozn ?? ''}`, slova);
    if (!sedi) return null;
    return h(`tr${o.h === 'ano' ? '' : '.slabe'}`, null, h('td.zn', { title: HODNOTA[o.h] }, znak(o.h)), h('th', { scope: 'row' }, b.meno),
      h('td.pozn', null, o.h === 'ano' ? o.pozn : [h('em', null, HODNOTA[o.h]), o.pozn ? `: ${o.pozn}` : null]));
  };
  const zoznam = (polozky: { meno: string; popis: string }[]) => {
    const vidno = polozky.filter((x) => !slova.length || sediText(`${x.meno} ${x.popis}`, slova));
    return vidno.length ? h('dl.zoznam', null, vidno.map((x) => [h('dt', null, x.meno), h('dd', null, x.popis)])) : h('p.ticho', null, 'Žiadna zhoda.');
  };
  const skupiny = skupinyBodov(k).map(([sk, body]) => {
    const trs = body.map(riadok).filter(Boolean);
    return trs.length ? h('tbody', null, h('tr.skn', null, h('th', { colspan: 3, scope: 'rowgroup' }, BOD_SKUPINA[sk])), trs) : null;
  }).filter(Boolean);
  napln(sekcia.protokol,
    h('h2.titul', null, 'Weft protokol'),
    h('p.veta', null, p.veta),
    h('div.protokol', null,
      h('div', null, h('h3', null, 'Čo vie na každom riadku'),
        skupiny.length ? h('table.body', null, skupiny) : h('p.ticho', null, 'Žiadny bod nesedí na hľadanie.')),
      h('div', null, h('h3', null, 'Čo pridáva nad všetky siete'), zoznam(p.navyse)),
      h('div', null, h('h3', null, 'Ako to vydrží neskôr'), zoznam(p.buducnost))));
}
function skupinyBodov(k: Katalog): [Bod['skupina'], Bod[]][] {
  return (Object.keys(BOD_SKUPINA) as Bod['skupina'][]).map((sk) => [sk, k.body.filter((b) => b.skupina === sk)] as [Bod['skupina'], Bod[]]).filter(([, b]) => b.length);
}

// ——— 2 Metódy ———

const textMetody = (m: MetodaPopis) => `${m.meno} ${METODA[m.id]} ${m.prijem} ${m.posielanie} ${m.mame} ${m.dalej}`;
const beziVoWefte = (s: Siet) => s.stav === 'vo-wefte' || s.stav === 'vo-feede';

/** The table with one method only, whichever way it is counted. */
function ukazMetodu(prijem: MetodaId | null, posielanie: MetodaId | null) {
  if (!kat) return;
  zrusFiltreSieti();
  ui.prijemFilter = prijem;
  ui.posielanieFilter = posielanie;
  kresliSiete(kat);
  skoc('siete');
}

function kresliMetody(k: Katalog) {
  const slova = dotazSlova();
  const metody = (k.metody ?? []).filter((m) => !slova.length || sediText(textMetody(m), slova));
  const pocet = (f: (s: Siet) => boolean) => k.siete.filter(f).length;
  const caka = (s: Siet) => !beziVoWefte(s) && s.stav !== 'nie';
  /** What to take first: a way somebody saw on the network's own page, and one that also answers. */
  const naRade = (s: Siet) => (s.metoda?.istota === 'zdroj' ? 2 : 0) + (s.metoda && !['okno', 'nic'].includes(s.metoda.posielanie.m) ? 1 : 0);
  const PRVE: MetodaId[] = (k.metody ?? []).slice(0, 3).map((m) => m.id);
  const riadok = (m: MetodaPopis) => {
    const prijem = k.siete.filter((s) => s.metoda?.prijem.m === m.id);
    const von = pocet((s) => s.metoda?.posielanie.m === m.id);
    const cakaju = prijem.filter(caka).sort((a, b) => naRade(b) - naRade(a));
    const otvorene = ui.metody.has(m.id);
    return h('article.metoda', { id: `metoda-${m.id}` },
      h('div.kto', null, h('h3', null, m.meno), h(`p.riz.${m.riziko}`, { title: `Riziko banu ${m.riziko}: ${RIZIKO[m.riziko]}` }, rizikoZnak(m.riziko), ` ${m.riziko}, ${RIZIKO[m.riziko]}`),
        h('p.pocty', null,
          prijem.length ? h('button.odkaz-btn', { onclick: () => ukazMetodu(m.id, null) }, `číta sa tak ${prijem.length}`) : null,
          prijem.length && von ? ' · ' : null,
          von ? h('button.odkaz-btn', { onclick: () => ukazMetodu(null, m.id) }, `píše sa tak ${von}`) : null)),
      h('dl.zoznam', null, h('dt', null, 'Ako správa príde'), h('dd', null, m.prijem), h('dt', null, 'Ako odíde'), h('dd', null, m.posielanie)),
      h('dl.zoznam', null, h('dt', null, 'Čo už vo Wefte je'), h('dd', null, m.mame), h('dt', null, 'Čo treba spraviť'), h('dd', null, m.dalej)),
      cakaju.length ? h('div.prejst', null,
        h('button.viac', { 'aria-expanded': String(otvorene), onclick: () => { if (otvorene) ui.metody.delete(m.id); else ui.metody.add(m.id); kresliMetody(k); } },
          otvorene ? sIkonou('chevron-up', 'Skryť zoznam') : sIkonou('chevron-down', `Čo treba prejsť (${cakaju.length})`)),
        otvorene ? h('ul.prejst-zoznam', null, cakaju.map((s) => h('li', null,
          h('button.m-odkaz', { onclick: () => otvorSiet(s.id) }, obrazok(s.id, s.meno), s.meno),
          h('span.ticho', null, s.metoda?.krok)))) : null) : null);
  };
  napln(sekcia.metody,
    h('div.nadpis', null, h('h2.titul', null, 'Metódy'),
      h('p', null, `${mnozne(k.siete.length, ['sieť', 'siete', 'sietí'])}: ${pocet(beziVoWefte)} už ide, ${pocet(caka)} čaká, ${pocet((s) => s.stav === 'nie')} sa nedá alebo skončilo.`)),
    h('p.veta', null, 'Každá metóda končí rovnako: most na našom serveri spraví z človeka alebo vlákna miestnosť Matrixu a správu do nej zapíše. Líši sa len to, ako sa k správe dostane a ako ju pošle späť.'),
    h('p.veta', null, `Zoradené podľa toho, čo sa oplatí spraviť skôr. Prvé tri sú tri veci na postavenie a otvoria ${pocet((s) => caka(s) && !!s.metoda && PRVE.includes(s.metoda.prijem.m))} z ${pocet(caka)} čakajúcich sietí.`),
    h('p.veta', null, `Cestu sme videli na stránke siete alebo v kóde pri ${pocet((s) => s.metoda?.istota === 'zdroj')} sieťach, pri ${pocet((s) => s.metoda?.istota === 'odhad')} je to odhad, ktorý treba vyskúšať na skutočnej správe. V zoznamoch sú navrchu overené siete, kde sa dá aj odpísať.`),
    metody.length ? h('div.metody', null, metody.map(riadok)) : h('p.ticho', null, 'V Metódach nič nesedí na hľadanie.'));
}

// ——— 3 Siete ———

const ZOSKUPIT: Record<Zoskupenie, string> = { stav: 'Stav', metoda: 'Metóda', druh: 'Druh', verzia: 'Verzia', riziko: 'Riziko' };
const kluc = (s: Siet, podla: Zoskupenie): string => {
  if (podla === 'stav') return s.stav;
  if (podla === 'metoda') return s.metoda?.prijem.m ?? 'nic';
  if (podla === 'druh') return s.skupina;
  if (podla === 'verzia') return s.tos?.kanal ?? 'zatial-nie';
  return s.riziko;
};
const slovoSkupiny = (podla: Zoskupenie, k: string): string => {
  if (podla === 'stav') return STAV[k as StavVoWefte] ?? k;
  if (podla === 'metoda') return kat?.metody?.find((m) => m.id === k)?.meno ?? k;
  if (podla === 'druh') return DRUH[k as Siet['skupina']] ?? k;
  if (podla === 'verzia') return KANAL[k as Kanal] ?? k;
  return `${k}: ${RIZIKO[k as Riziko] ?? k}`;
};
const poradieSkupin = (podla: Zoskupenie): string[] => {
  if (podla === 'stav') return Object.keys(STAV);
  if (podla === 'metoda') return Object.keys(METODA);
  if (podla === 'druh') return Object.keys(DRUH);
  if (podla === 'verzia') return ['stable', 'fringe', 'zatial-nie'];
  return ['T0', 'T1', 'T2', 'T3', 'T4'];
};

function selectEl<T extends string>(label: string, hodnota: T | null, moznosti: [T, string][], onChange: (v: T | null) => void): HTMLElement {
  const sel = h('select.vyber', { 'aria-label': label },
    h('option', { value: '' }, `${label}: všetko`),
    moznosti.map(([v, txt]) => h('option', { value: v, selected: hodnota === v ? 'selected' : null }, txt))) as HTMLSelectElement;
  sel.value = hodnota ?? '';
  sel.addEventListener('change', () => onChange((sel.value || null) as T | null));
  return sel;
}

function zrusFiltreSieti() {
  ui.kanal = null;
  ui.stavFilter = null;
  ui.druhFilter = null;
  ui.prijemFilter = null;
  ui.posielanieFilter = null;
  ui.rizikoFilter = null;
  ui.tosFilter = null;
  ui.bodFilter = null;
  ui.lenBany = false;
  if (kat) kresliSiete(kat);
}

function kresliSiete(k: Katalog) {
  const skupiny = skupinyBodov(k);
  stlpce = skupiny.flatMap(([, b]) => b);
  const vidno = filtrovaneSiete(k);
  // A group longer than PRVYCH shows its first networks, the one picked among them, and a button for the rest.
  const casti = poradieSkupin(ui.zoskupit).map((d) => {
    const vsetky = vidno.filter((s) => kluc(s, ui.zoskupit) === d);
    const cele = ui.cele.has(d) || vsetky.length <= PRVYCH + 5 || vsetky.findIndex((s) => s.id === ui.riadok) >= PRVYCH;
    return [d, cele ? vsetky : vsetky.slice(0, PRVYCH), vsetky.length] as const;
  }).filter(([, s]) => s.length);
  riadky = casti.flatMap(([, s]) => s);
  if (!riadky.some((s) => s.id === ui.riadok)) ui.riadok = riadky[0]?.id ?? null;
  ui.stlpec = Math.min(ui.stlpec, stlpce.length - 1);
  const zle = new Map<string, Exclude<Vaha, 'ok'>>();
  for (const n of zistene) for (const id of n.siete) if (zle.get(id) !== 'zle') zle.set(id, n.vaha);

  const stupnov = Math.max(...skupiny.map(([, b]) => b.length)) + 1;
  const hlavicky: HTMLElement[] = [];
  const bunky = (odpoved: (b: Bod) => Odpoved, kto: string) => skupiny.flatMap(([, body], g) => [
    g ? h('td.medzera') : null,
    body.map((b) => { const o = odpoved(b); return h('td.b', { title: `${kto}, ${odpovedTitul(b.meno, o)}`, 'data-c': stlpce.indexOf(b) }, znak(o.h)); }),
  ]);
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
      h('tr.schody', null, h('td.roh', null, legenda()),
        ['Verzia', 'Príjem', 'Odosielanie', 'Riziko'].map((x) => h('th.nazov', { scope: 'col' }, x)), hlavicky, h('th.presah', { 'aria-hidden': 'true', style: `width:${presah}px;min-width:${presah}px` })),
      h('tr.weft', { title: 'Weft protokol: s ním sa porovnáva každá sieť' },
        h('th.meno', { scope: 'row' }, h('span.m', null, h('img.obr', { src: ZNACKA, alt: '', width: 16, height: 16 }), 'Weft')),
        h('td.verzia', null, 'Jadro'), h('td.metoda-b', null, 'Matrix'), h('td.metoda-b', null, 'Matrix'), h('td.riz'), bunky((b) => k.protokol.body[b.id], 'Weft'), h('td.presah'))),
    casti.map(([d, siete, vsetkych]) => h('tbody', null,
      h('tr.skup', null, h('th', { colspan: 5, scope: 'rowgroup' }, slovoSkupiny(ui.zoskupit, d), h('span.n', null, vsetkych)), h('td', { colspan: stlpce.length + skupiny.length })),
      siete.map((s) => {
        const kn = s.tos?.kanal ?? 'zatial-nie';
        const banyN = pocetBanovSiete(s.id);
        const tr = h('tr.s', { 'data-s': s.id },
          h('th.meno', { scope: 'row' }, h('button.m', { onclick: () => { vyber(s.id, -1); otvorDetail(false); } }, obrazok(s.id, s.meno), h('span', null, s.meno),
            banyN ? h('em.bany-n', { title: `${mnozne(banyN, ['hlásený ban', 'hlásené bany', 'hlásených banov'])}` }, `${banyN}!`) : null,
            zle.has(s.id) ? h(`em.${zle.get(s.id)}`, null, zle.get(s.id) === 'zle' ? 'nejde' : 'pozor') : null)),
          h(`td.verzia.${kn}`, { title: `${KANAL[kn]}: ${KANAL_VETA[kn]}` }, KANAL_KRATKY[kn].replace('bridge', ''), kn === 'zatial-nie' ? null : h('span.cele', null, 'bridge')),
          metodaBunka('Príjem', s.metoda?.prijem), metodaBunka('Odosielanie', s.metoda?.posielanie),
          h(`td.riz.${s.riziko}`, { title: `Riziko banu ${s.riziko}: ${RIZIKO[s.riziko]}` }, rizikoZnak(s.riziko), s.riziko),
          bunky((b) => s.body[b.id] ?? { h: 'nevieme' }, s.meno), h('td.presah'));
        riadokEl.set(s.id, tr);
        return tr;
      }),
      siete.length < vsetkych ? h('tr.dalsie', null, h('td', { colspan: 5 }, h('button.viac', { onclick: () => { ui.cele.add(d); kresliSiete(k); } }, sIkonou('chevron-down', `Ukázať všetky (${vsetkych})`))),
        h('td', { colspan: stlpce.length + skupiny.length })) : null)));
  tabulka.addEventListener('click', (e) => {
    const td = (e.target as Element).closest('td.b');
    const tr = td?.closest('tr.s');
    if (td instanceof HTMLElement && tr instanceof HTMLElement) { vyber(tr.dataset.s ?? null, Number(td.dataset.c)); otvorDetail(false); }
  });

  const voWefte = k.siete.filter((s) => s.stav === 'vo-wefte').length;
  const pocetStable = k.siete.filter((s) => s.tos?.kanal === 'stable').length;
  const pocetFringe = k.siete.filter((s) => s.tos?.kanal === 'fringe').length;
  const pocetSietiSBanmi = k.siete.filter((s) => pocetBanovSiete(s.id) > 0).length;
  const aktivnych = pocetAktivnychFiltrovSieti();

  const detailFiltre = h(`div.filtre-riadok${ui.viacFiltrov ? '.otvorene' : ''}`, null,
    selectEl('Stav', ui.stavFilter, (Object.entries(STAV) as [StavVoWefte, string][]), (v) => { ui.stavFilter = v; kresliSiete(k); }),
    selectEl('Druh', ui.druhFilter, (Object.entries(DRUH) as [Siet['skupina'], string][]), (v) => { ui.druhFilter = v; kresliSiete(k); }),
    selectEl('Príjem', ui.prijemFilter, METODA_MOZNOSTI.filter(([m]) => m !== 'okno'), (v) => { ui.prijemFilter = v; kresliSiete(k); }),
    selectEl('Odosielanie', ui.posielanieFilter, METODA_MOZNOSTI.filter(([m]) => m !== 'rss' && m !== 'export'), (v) => { ui.posielanieFilter = v; kresliSiete(k); }),
    selectEl('Riziko', ui.rizikoFilter, (['T0', 'T1', 'T2', 'T3', 'T4'] as Riziko[]).map((r) => [r, `${r} (${RIZIKO[r].split(',')[0]})`]), (v) => { ui.rizikoFilter = v; kresliSiete(k); }),
    selectEl('ToS', ui.tosFilter, (Object.entries(TOS_VERDIKT) as [TosVerdikt, string][]), (v) => { ui.tosFilter = v; kresliSiete(k); }),
    selectEl('Funguje bod', ui.bodFilter, stlpce.map((b) => [b.id, b.meno]), (v) => { ui.bodFilter = v; kresliSiete(k); }),
    aktivnych ? h('button.cip', { onclick: zrusFiltreSieti }, `Zrušiť filtre (${aktivnych})`) : null);

  napln(sekcia.siete,
    h('div.nadpis', null, h('h2.titul', null, 'Siete'),
      h('p', null, vidno.length === k.siete.length
        ? `${mnozne(k.siete.length, ['sieť', 'siete', 'sietí'])} proti jednému zoznamu: ${voWefte} vo Wefte, ${pocetStable} v Stonebridge, ${pocetFringe} v Ropebridge.`
        : `Ukazujem ${vidno.length} z ${k.siete.length} sietí.`)),
    h('div.nastroje', null,
      h('span.popis', { id: 'zosk' }, h('kbd', null, 'g'), ' Zoskupiť'),
      h('div.seg', { role: 'radiogroup', 'aria-labelledby': 'zosk' }, ZOSKUPENIA.map((z) =>
        h(`button${ui.zoskupit === z ? '.on' : ''}`, { role: 'radio', 'aria-checked': String(ui.zoskupit === z), onclick: () => zoskup(z) }, ZOSKUPIT[z]))),
      h('span.popis', null, h('kbd', null, 'f'), ' Verzia'),
      h('div.cipy', null,
        ([null, 'stable', 'fringe', 'zatial-nie'] as (Kanal | null)[]).map((v) =>
          h(`button.cip${ui.kanal === v ? '.on' : ''}${v ? `.${v}` : ''}`, { 'aria-pressed': String(ui.kanal === v), onclick: () => { ui.kanal = v; kresliSiete(k); } },
            v ? `${KANAL_KRATKY[v] === '—' ? 'Bez cesty' : KANAL[v]}` : 'Všetko')),
        h(`button.cip${ui.lenBany ? '.on' : ''}`, { 'aria-pressed': String(ui.lenBany), onclick: () => { ui.lenBany = !ui.lenBany; kresliSiete(k); } }, `S banmi (${pocetSietiSBanmi})`),
        h('button.cip.mobil-filtre', { 'aria-expanded': String(ui.viacFiltrov), onclick: () => { ui.viacFiltrov = !ui.viacFiltrov; kresliSiete(k); } },
          icon('sliders', 16), aktivnych ? `Filtre (${aktivnych})` : 'Viac filtrov')),
      // The arrows are the names of keys, not decoration. avoid-ai-design-ignore: CP3
      h('span.popis.klavesy', null, h('kbd', null, '↑↓'), ' sieť ', h('kbd', null, '←→'), ' bod ', h('kbd', null, 'Enter'), ' detail')),
    detailFiltre,
    vidno.length ? null : h('p.ticho', null, 'Týmto filtrom a hľadaniu nezodpovedá žiadna sieť. ', h('button.viac', { onclick: () => { hladajEl.value = ui.hladaj = ''; zrusFiltreSieti(); kresli(); } }, 'Ukázať všetky siete')),
    h('div.plocha', null, h('div.tkan-okno', null, tabulka), detail));
  kresliKurzor(true);
}

const METODA_MOZNOSTI = Object.entries(METODA) as [MetodaId, string][];
const metodaBunka = (smer: string, x: { m: MetodaId; ako: string } | undefined) =>
  h(`td.metoda-b.m-${x?.m ?? 'nic'}`, { title: x ? `${smer}: ${x.ako}` : `${smer}: nevieme` }, x ? METODA[x.m] : '?');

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

function zoskup(z: Zoskupenie) {
  if (ui.zoskupit === z || !kat) return;
  ui.zoskupit = z;
  zapamataj('zoskupit', z);
  kresliSiete(kat);
}
function dalsiaVerzia() {
  if (!kat) return;
  const moznosti: (Kanal | null)[] = [null, 'stable', 'fringe', 'zatial-nie'];
  ui.kanal = moznosti[(moznosti.indexOf(ui.kanal) + 1) % moznosti.length] ?? null;
  kresliSiete(kat);
}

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
  if (ni < 0 || ni >= riadky.length || nc < -1 || nc >= stlpce.length) return false;
  vyber(riadky[ni]?.id ?? null, nc);
  riadokEl.get(ui.riadok ?? '')?.scrollIntoView({ block: 'nearest' });
  return true;
}

/** Goes to one network's row and detail from anywhere on the page, past a filter that hides it or a group shown short. */
function otvorSiet(id: string) {
  const s = kat?.siete.find((x) => x.id === id);
  if (!kat || !s) return;
  ui.riadok = id;
  ui.stlpec = -1;
  if (!filtrovaneSiete(kat).includes(s)) { hladajEl.value = ui.hladaj = ''; zrusFiltreSieti(); kresli(); } else if (!riadokEl.has(id)) kresliSiete(kat);
  ui.riadok = id;
  kresliKurzor(true);
  skoc('siete');
  riadokEl.get(id)?.scrollIntoView({ block: 'center' });
  otvorDetail(false);
}

// ——— network detail beside the table ———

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
  const tos = s.tos;
  const m = s.metoda;
  const kurBany = banyPreSiet(s.id);
  const ziveBany = ziveBanyPreSiet(s.id).filter((z) => !z.vZbierke);

  napln(detail,
    h('button.spat', { onclick: zavriDetail }, sIkonou('chevron-left', 'Siete')),
    h('h2.titul', null, obrazok(s.id, s.meno), s.meno),
    h('p.stitky', null,
      tos ? h(`span.stitok.verzia.${tos.kanal}`, { title: KANAL_VETA[tos.kanal] }, KANAL[tos.kanal]) : null,
      tos ? h(`span.stitok.tos-${tos.verdikt}`, null, TOS_VERDIKT[tos.verdikt]) : null,
      h('span.stitok', { title: STAV_VETA[s.stav] }, STAV[s.stav]),
      h('span.stitok', null, DRUH[s.skupina]),
      h(`span.stitok.riz.${s.riziko}`, { title: RIZIKO[s.riziko] }, rizikoZnak(s.riziko), `riziko ${s.riziko}`)),
    h('p.ticho', null, `${STAV_VETA[s.stav]}; ${CESTA_VETA[s.cesta]}; ${RIZIKO[s.riziko]}.`),
    s.web || s.oSebe ? h('div.osebe', null,
      s.oSebe ? h('blockquote', { lang: s.oSebe.jazyk || undefined, cite: s.oSebe.zdroj }, `„${s.oSebe.text}“`) : h('p.ticho', null, 'Ich stránka o sebe nič nenapísala (alebo ju nedala prečítať).'),
      h('p.zdroj', null, s.web ? odkaz(hostOf(s.web), s.web) : null,
        s.oSebe && s.web && hostOf(s.oSebe.zdroj) !== hostOf(s.web) ? [h('span.ticho', null, ' · citát z '), odkaz(hostOf(s.oSebe.zdroj), s.oSebe.zdroj)] : null,
        s.oSebe ? h('span.ticho', null, ` · ${s.oSebe.kde === 'title' ? 'názov stránky' : s.oSebe.kde}, ${datum(s.oSebe.cas)}`) : null)) : null,
    moje.length ? h('ul.nalezy', null, moje.map(nalezEl)) : null,
    bod ? h('div.bodk', null, h('h3', null, bod.meno),
      h('p', null, znak((s.body[bod.id] ?? { h: 'nevieme' }).h), h('b', null, `${s.meno}: ${HODNOTA[(s.body[bod.id] ?? { h: 'nevieme' }).h]}`), s.body[bod.id]?.pozn ? `, ${s.body[bod.id]?.pozn}` : null),
      h('p', null, znak(k.protokol.body[bod.id].h), h('b', null, `Weft: ${HODNOTA[k.protokol.body[bod.id].h]}`), k.protokol.body[bod.id].pozn ? `, ${k.protokol.body[bod.id].pozn}` : null)) : null,
    m ? cast('Ako idú správy cez Matrix',
      h('dl.zoznam.smery', null,
        h('dt', null, 'Príjem', h(`span.stitok.metoda-b.m-${m.prijem.m}`, null, METODA[m.prijem.m])), h('dd', null, m.prijem.ako),
        h('dt', null, 'Odosielanie', h(`span.stitok.metoda-b.m-${m.posielanie.m}`, null, METODA[m.posielanie.m])), h('dd', null, m.posielanie.ako),
        h('dt', null, 'Čo treba spraviť'), h('dd', null, m.krok)),
      h('p.ticho', null, m.istota === 'odhad' ? `Odhad z ${datum(m.cas)}, na stránke siete sme to nenašli.` : `Overené ${datum(m.cas)}: `,
        m.zdroje.map((z, i) => [i ? ', ' : m.istota === 'odhad' ? ' Čítali sme: ' : null, odkaz(z.co, z.url)]))) : null,
    tos ? cast('Terms of Service a riziko banu',
      h('dl.zoznam.tos-detail', null,
        h('dt', null, 'Pravidlo a ToS'), h('dd', null, tos.pravidlo, tos.tosUrl ? [' ', odkaz(`(${hostOf(tos.tosUrl)})`, tos.tosUrl)] : null),
        h('dt', null, 'Shadowban'), h('dd', null, tos.shadowban),
        h('dt', null, 'Dočasný ban / lock'), h('dd', null, tos.docasnyBan),
        h('dt', null, 'Trvalý ban'), h('dd', null, tos.trvalyBan),
        h('dt', null, 'Cesta do Stonebridge'), h('dd', null, tos.dohoda),
        tos.ochrana ? [h('dt', null, 'Ako znížiť riziko'), h('dd', null, tos.ochrana)] : null)) : null,
    kurBany.length || ziveBany.length ? cast(`Hlásené bany a obmedzenia (${kurBany.length + ziveBany.length})`,
      h('ul.mini-bany', null,
        kurBany.map((b) => h('li', null,
          h(`span.stitok.ban-${b.zasah}`, null, BAN_ZASAH[b.zasah]), ' ',
          h('span.ticho', null, `${datum(b.datum)} · ${b.autor} · `),
          odkaz(b.zdrojMeno, b.odkaz),
          h('p', null, b.coSaStalo),
          h('p.ticho', null, `${BAN_PRICINA_STAV[b.stavPriciny]}: ${b.pricina}`))),
        ziveBany.slice(0, 4).map((z) => h('li', null,
          h('span.stitok', null, 'Živý zber'), ' ',
          h('span.ticho', null, `${den(z.vytvorene)} · ${z.autor} · `),
          odkaz(`${z.repo}#${z.cislo}`, z.odkaz),
          h('p', null, z.nazov)))),
      h('button.viac', { onclick: () => { ui.banSiet = s.id; zavriDetail(); skoc('tos'); kresliTosABany(k); } }, 'Otvoriť všetky v ToS a bany')) : null,
    cast('Ako je pripojená', s.spojenie === m?.prijem.ako ? null : veta(s.spojenie)),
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

// ——— 4 ToS a bany (Stonebridge vs Ropebridge, Pile of Bans, Reach-out & Continuous updates) ———

function oslovenieSprava(b: BanPripad, sietMeno: string): string {
  const otazky = b.otazky?.length
    ? b.otazky.map((q, i) => `${i + 1}. ${q}`).join('\n')
    : '1. Which exact bridge version and login method did you use?\n2. Was the bridge hosted on a home IP or a cloud VPS, and was backfill enabled?\n3. Did the platform restore the account after appeal?';
  return `Hi ${b.autor}, I saw your report about ${sietMeno} on ${b.zdrojMeno} (${b.odkaz}). I'm collecting verified causes of bridge-related bans/locks so users know what actually triggers them.\n\nIf you have a minute, could you share:\n${otazky}\n\nThanks a lot!`;
}

function cliPrikazAdd(b: Pick<BanPripad, 'siet' | 'zasah' | 'nastroj' | 'autor' | 'odkaz' | 'coSaStalo' | 'pricina' | 'stavPriciny'>): string {
  const q = (s: string) => JSON.stringify(s);
  return `bun tools/prehlad/bany-pridaj.ts add --siet ${b.siet} --zasah ${b.zasah} --nastroj ${q(b.nastroj)} --autor ${q(b.autor)} --odkaz ${q(b.odkaz)} --co ${q(b.coSaStalo)} --stav-priciny ${b.stavPriciny}${b.pricina ? ` --pricina ${q(b.pricina)}` : ''}`;
}

function formularPridatBan(k: Katalog): HTMLElement {
  const fSiet = h('select.vyber', { 'aria-label': 'Sieť' },
    k.siete.map((s) => h('option', { value: s.id, selected: s.id === (ui.banSiet ?? 'instagram') ? 'selected' : null }, s.meno))) as HTMLSelectElement;
  const fZasah = h('select.vyber', { 'aria-label': 'Typ zásahu' },
    (Object.entries(BAN_ZASAH) as [BanZasah, string][]).map(([v, txt]) => h('option', { value: v }, txt))) as HTMLSelectElement;
  const fNastroj = h('input.vstup', { type: 'text', placeholder: 'nástroj a verzia (napr. mautrix-meta 0.4)' }) as HTMLInputElement;
  const fAutor = h('input.vstup', { type: 'text', placeholder: 'autor (@meno alebo r/beeper)' }) as HTMLInputElement;
  const fOdkaz = h('input.vstup', { type: 'url', placeholder: 'odkaz na GitHub / Reddit / fórum (https://…)' }) as HTMLInputElement;
  const fCo = h('textarea.vstup', { rows: 2, placeholder: 'Čo presne sa stalo s účtom?' }) as HTMLTextAreaElement;
  const fPricina = h('textarea.vstup', { rows: 2, placeholder: 'Dôvod (nechaj prázdne, ak neudelili — označí sa Na oslovenie)' }) as HTMLTextAreaElement;
  const chybaEl = h('p.st.zle');

  const uloz = (e: Event) => {
    e.preventDefault();
    const co = fCo.value.trim(), odkazUrl = fOdkaz.value.trim(), nastroj = fNastroj.value.trim() || 'neznámy klient', autor = fAutor.value.trim() || 'neznámy';
    if (!co || !/^https?:\/\//.test(odkazUrl)) {
      chybaEl.textContent = 'Vyplň aspoň odkaz (https://…) a popis, čo sa stalo.';
      return;
    }
    const pric = fPricina.value.trim();
    const novy: LokalnyBan = {
      id: `lokal-${Date.now()}`,
      siet: fSiet.value,
      zasah: fZasah.value as BanZasah,
      nastroj,
      datum: new Date().toISOString().slice(0, 10),
      autor,
      zdrojMeno: hostOf(odkazUrl),
      odkaz: odkazUrl,
      coSaStalo: co,
      pricina: pric || 'Neznáma — neuviedli dôvod, treba autora osloviť.',
      stavPriciny: pric ? 'znama' : 'neznama',
      oslovenie: pric ? 'netreba' : 'na-oslovenie',
      otazky: pric ? undefined : ['Akú verziu mosta si použil a na akej IP (doma vs VPS)?', 'Bol zapnutý backfill a čo sa dialo tesne pred banom?'],
      lokalny: true,
    };
    lokalneBany = [novy, ...lokalneBany];
    ulozLokalneBany(lokalneBany);
    ui.pridatBanOtvorene = false;
    kresli();
  };

  return h('form.ban-form', { onsubmit: uloz },
    h('p.ticho', null, 'Uloží sa hneď do tohto prehliadača (aj na mobile bez PC) a pripraví presný príkaz na zapísanie natrvalo do repa.'),
    h('div.form-mriezka', null, fSiet, fZasah, fNastroj, fAutor),
    fOdkaz, fCo, fPricina, chybaEl,
    h('div.form-akcie', null,
      h('button.tlacidlo', { type: 'submit' }, sIkonou('plus', 'Uložiť prípad')),
      h('button.viac', { type: 'button', onclick: () => { ui.pridatBanOtvorene = false; kresliTosABany(k); } }, 'Zrušiť')));
}

function kresliTosABany(k: Katalog) {
  const slova = dotazSlova();
  const pocetStable = k.siete.filter((s) => s.tos?.kanal === 'stable').length;
  const pocetFringe = k.siete.filter((s) => s.tos?.kanal === 'fringe').length;
  const vsetkyBany = vsetkyKuratorskeBany();
  const naOslovenie = vsetkyBany.filter((b) => b.oslovenie === 'na-oslovenie').length;

  // Filter curated pile
  const vidneBany = vsetkyBany.filter((b) => {
    if (ui.banSiet && b.siet !== ui.banSiet) return false;
    if (ui.banZasah && b.zasah !== ui.banZasah) return false;
    if (ui.banPricina === 'na-oslovenie' && b.oslovenie !== 'na-oslovenie') return false;
    if ((ui.banPricina === 'znama' || ui.banPricina === 'neista') && b.stavPriciny !== ui.banPricina) return false;
    if (slova.length && !sediBan(b, slova)) return false;
    return true;
  });

  // Live discovered GitHub issues and live ToS commits
  const ziveVsetky = stav?.noveBany ?? [];
  const ziveVidne = ziveVsetky.filter((z) => {
    if (!ui.ziveAjZaradene && z.vZbierke) return false;
    if (ui.banSiet && z.siet !== ui.banSiet) return false;
    if (slova.length && !sediZivyBan(z, slova)) return false;
    return true;
  });
  const tosZmenyVidne = (stav?.tosZmeny ?? []).filter((z) => {
    if (ui.banSiet && z.siet !== ui.banSiet) return false;
    if (slova.length && !sediTosZmena(z, slova)) return false;
    return true;
  });

  // Networks present in curated or live bans for the filter dropdown
  const sieteVBan = [...new Set([...vsetkyBany.map((b) => b.siet), ...ziveVsetky.map((z) => z.siet)])]
    .map((id) => [id, `${k.siete.find((x) => x.id === id)?.meno ?? id} (${vsetkyBany.filter((b) => b.siet === id).length})`] as [string, string])
    .sort((a, b) => a[1].localeCompare(b[1], 'sk'));

  const mostyPrehlad = KLUC_MOSTY
    .map((id) => k.siete.find((s) => s.id === id))
    .filter((s): s is Siet => !!s && !!s.tos)
    .filter((s) => !slova.length || sediText(textSiete(s), slova));

  const ukazKanalVSietiach = (kanal: Kanal) => {
    zrusFiltreSieti();
    ui.kanal = kanal;
    kresliSiete(k);
    skoc('siete');
  };

  napln(sekcia.tos,
    h('div.nadpis', null,
      h('h2.titul', null, 'Terms of Service a bany'),
      h('p', null, `${pocetStable} platforiem legálne v Stonebridge, ${pocetFringe} v Ropebridge; ${vsetkyBany.length} overených hlásení banov (${naOslovenie} na oslovenie).`)),

    // Two tracks: Stonebridge vs Ropebridge
    h('div.verzie', null,
      h('div.verzia-karta.stable', null,
        h('div.verzia-hlava', null, h('h3', null, 'Stonebridge'), h('span.stitok.verzia.stable', null, `${pocetStable} sietí`)),
        h('p', null, '100 % legálna verzia bez rizika banu. Vhodná pre firmy, verejný predaj, investorov aj ľudí, ktorí nesmú riskovať hlavný účet.'),
        h('ul.verzia-body', null,
          h('li', null, 'T0 bez kontaktu: maily z archívu (Vinted, Packeta, YC…), Android notifikácie a SMS cez Weft Telefón (aj Snapchat), RSS Feed.'),
          h('li', null, 'T1 oficiálne API a otvorené protokoly: Gmail, Outlook, Teams, Telegram MTProto, Matrix, Priamo, Bluesky, IRC, Slack OAuth.'),
          h('li', null, 'Dohody a zákon: WhatsApp a Messenger v EÚ po podpise DMA zmluvy s Metou.')),
        h('button.viac', { onclick: () => ukazKanalVSietiach('stable') }, `Filtrovať Siete na Stonebridge (${pocetStable})`)),
      h('div.verzia-karta.fringe', null,
        h('div.verzia-hlava', null, h('h3', null, 'Ropebridge'), h('span.stitok.verzia.fringe', null, `${pocetFringe} sietí navyše`)),
        h('p', null, 'Všetko zo Stonebridge + neoficiálne mosty a sivá zóna (lanový most: dovedie ďalej, ale kýve sa). Používajú ich tisíce ľudí denne cez mautrix a Beeper, ale riziko banu existuje a hovoríme ho otvorene.'),
        h('ul.verzia-body', null,
          h('li', null, 'Čo sem patrí: WhatsApp (mautrix), Messenger a Instagram (cookies), Discord (user token), Signal, Google Messages, LinkedIn, X, EduPage.'),
          h('li', null, 'Pravidlo prijatia: cesta funguje u viacerých ľudí bez plošných banov, beží z domácej IP, bez masového backfillu a známe príčiny banov sú zapísané nižšie.'),
          h('li', null, 'Brzda: ak zmena mosta alebo platformy spustí vlnu banov, integrácia sa v Ropebridge pozastaví, kým nepoznáme príčinu.')),
        h('button.viac', { onclick: () => ukazKanalVSietiach('fringe') }, `Filtrovať Siete na Ropebridge (${pocetFringe})`))),

    // Comparison table of key mautrix & platform bridges
    h('h3', null, 'Mautrix a kľúčové mosty: porušenie ToS a typy banov'),
    mostyPrehlad.length
      ? h('div.tos-okno', null, h('table.tos-tab', null,
        h('thead', null, h('tr', null,
          h('th', null, 'Sieť'), h('th', null, 'Verzia'), h('th', null, 'ToS'),
          h('th', null, 'Shadowban'), h('th', null, 'Dočasný lock'), h('th', null, 'Trvalý ban'),
          h('th', null, 'Hlásení'), h('th', null, 'Cesta do Stonebridge'))),
        h('tbody', null, mostyPrehlad.map((s) => {
          const t = s.tos!;
          const poc = pocetBanovSiete(s.id);
          return h('tr', null,
            h('th', { scope: 'row' }, h('button.m-odkaz', { onclick: () => otvorSiet(s.id) }, obrazok(s.id, s.meno), s.meno)),
            h('td', { 'data-lbl': 'Verzia' }, h(`span.stitok.verzia.${t.kanal}`, null, KANAL_KRATKY[t.kanal])),
            h('td', { 'data-lbl': 'ToS' }, h(`span.stitok.tos-${t.verdikt}`, null, TOS_VERDIKT[t.verdikt])),
            h('td', { 'data-lbl': 'Shadowban' }, t.shadowban),
            h('td', { 'data-lbl': 'Dočasný lock' }, t.docasnyBan),
            h('td', { 'data-lbl': 'Trvalý ban' }, t.trvalyBan),
            h('td', { 'data-lbl': 'Hlásení' }, poc ? h('button.cip', { onclick: () => { ui.banSiet = s.id; kresliTosABany(k); } }, String(poc)) : h('span.ticho', null, '0')),
            h('td', { 'data-lbl': 'Cesta do Stonebridge' }, t.dohoda));
        }))))
      : h('p.ticho', null, 'Žiadny kľúčový most nesedí na hľadanie.'),

    // Curated Pile of Bans + Reach-out
    h('div.ban-hlava', null,
      h('h3', null, `Zbierka banov a obmedzení (${vidneBany.length} z ${vsetkyBany.length})`),
      h('button.tlacidlo', { onclick: () => { ui.pridatBanOtvorene = !ui.pridatBanOtvorene; kresliTosABany(k); } },
        sIkonou(ui.pridatBanOtvorene ? 'close' : 'plus', ui.pridatBanOtvorene ? 'Zavrieť formulár' : 'Zapísať prípad'))),
    ui.pridatBanOtvorene ? formularPridatBan(k) : null,
    h('div.nastroje.ban-nastroje', null,
      selectEl('Sieť', ui.banSiet, sieteVBan, (v) => { ui.banSiet = v; kresliTosABany(k); }),
      h('div.cipy', null,
        ([null, 'ban', 'docasny', 'shadowban', 'odpojenie'] as (BanZasah | null)[]).map((z) =>
          h(`button.cip${ui.banZasah === z ? '.on' : ''}`, { onclick: () => { ui.banZasah = z; kresliTosABany(k); } }, z ? BAN_ZASAH[z] : 'Všetky zásahy'))),
      h('div.cipy', null,
        ([
          [null, 'Všetky príčiny'],
          ['znama', 'Príčina známa'],
          ['neista', 'Neistá'],
          ['na-oslovenie', `Na oslovenie (${naOslovenie})`],
        ] as const).map(([v, txt]) =>
          h(`button.cip${ui.banPricina === v ? '.on' : ''}`, { onclick: () => { ui.banPricina = v; kresliTosABany(k); } }, txt))),
      ui.banSiet || ui.banZasah || ui.banPricina
        ? h('button.cip', { onclick: () => { ui.banSiet = ui.banZasah = ui.banPricina = null; kresliTosABany(k); } }, 'Zrušiť filtre')
        : null),

    vidneBany.length
      ? h('div.ban-zoznam', null, vidneBany.map((b) => {
        const sietMeno = k.siete.find((x) => x.id === b.siet)?.meno ?? b.siet;
        const oslText = oslovenieSprava(b, sietMeno);
        const kopirujOsl = h('button.viac', { onclick: () => void skopiruj(oslText, kopirujOsl, 'Skopírovať správu na oslovenie') }, 'Skopírovať správu na oslovenie');
        const cmdText = cliPrikazAdd(b);
        const kopirujCmd = b.lokalny
          ? h('button.viac', { onclick: (e) => void skopiruj(cmdText, e.currentTarget as HTMLElement, 'Skopírovať príkaz pre T3 / git') }, 'Skopírovať príkaz pre T3 / git')
          : null;
        return h('article.ban-karta', null,
          h('div.ban-vrch', null,
            h('button.m-odkaz', { onclick: () => otvorSiet(b.siet) }, obrazok(b.siet, sietMeno), h('b', null, sietMeno)),
            h(`span.stitok.ban-${b.zasah}`, null, BAN_ZASAH[b.zasah]),
            h('span.stitok', null, b.nastroj),
            h(`span.stitok.pricina-${b.stavPriciny}`, null, BAN_PRICINA_STAV[b.stavPriciny]),
            b.oslovenie !== 'netreba' ? h(`span.stitok.osl-${b.oslovenie}`, null, OSLOVENIE[b.oslovenie]) : null,
            b.lokalny ? h('span.stitok.my', null, 'lokálny záznam') : null,
            h('span.ban-datum.ticho', null, datum(b.datum))),
          h('p.ban-co', null, b.coSaStalo),
          h('p.ban-pric', null, h('span.ticho', null, 'Príčina: '), b.pricina),
          b.zmenaMosta ? h('p.ban-zmena', null, h('span.ticho', null, 'Zmena mosta: '), odkaz(b.zmenaMosta.popis, b.zmenaMosta.odkaz)) : null,
          b.odpoved ? h('p.ban-odpoved', null, h('span.ticho', null, 'Odpoveď po oslovení: '), b.odpoved) : null,
          h('p.ban-zdroj', null,
            h('span.ticho', null, 'Zdroj: '), odkaz(b.zdrojMeno, b.odkaz),
            ' · ', b.kontaktUrl ? odkaz(b.autor, b.kontaktUrl) : h('span', null, b.autor),
            b.lokalny ? [' · ', h('button.odkaz-btn', { onclick: () => { lokalneBany = lokalneBany.filter((x) => x.id !== b.id); ulozLokalneBany(lokalneBany); kresli(); } }, 'Zmazať lokálny')] : null),
          b.oslovenie === 'na-oslovenie' || b.oslovenie === 'oslovene'
            ? h('div.oslovenie-box', null,
              b.otazky?.length ? h('ul.osl-otazky', null, b.otazky.map((q) => h('li', null, q))) : null,
              h('div.form-akcie', null, kopirujOsl, odkaz('Otvoriť vlákno', b.odkaz, 'viac'), kopirujCmd))
            : kopirujCmd ? h('div.form-akcie', null, kopirujCmd) : null);
      }))
      : h('p.ticho', null, 'Žiadny prípad v zbierke nesedí na aktuálny filter.'),

    // Live auto-updating streams (every 6h on asus)
    h('div.zivy-dvoj', null,
      h('div', null,
        h('div.ban-hlava', null,
          h('h3', null, `Nové hlásenia z GitHubu (automatický zber: ${ziveVidne.length})`),
          ziveVsetky.some((z) => z.vZbierke)
            ? h(`button.cip${ui.ziveAjZaradene ? '.on' : ''}`, { onclick: () => { ui.ziveAjZaradene = !ui.ziveAjZaradene; kresliTosABany(k); } }, ui.ziveAjZaradene ? 'Skrývať už zaradené' : 'Ukázať aj zaradené')
            : null),
        h('p.ticho', null, stav?.banyZberCas
          ? `Asus skenuje org:mautrix, whatsmeow, Baileys a signal-cli automaticky každých 6 h (naposledy ${pred(stav.banyZberCas)}).`
          : 'Živý zber banov zatiaľ v stav.json nie je.'),
        ziveVidne.length
          ? h('ul.zive-bany', null, ziveVidne.slice(0, 20).map((z) => {
            const sietMeno = k.siete.find((x) => x.id === z.siet)?.meno ?? z.siet;
            const addCmd = cliPrikazAdd({
              siet: z.siet,
              zasah: /shadowban/i.test(z.nazov) ? 'shadowban' : /unofficial|risk|logout/i.test(z.nazov) ? 'odpojenie' : /\bban|banned|disabled/i.test(z.nazov) ? 'ban' : 'docasny',
              nastroj: z.repo.split('/')[1] ?? z.repo,
              autor: z.autor,
              odkaz: z.odkaz,
              coSaStalo: z.nazov,
              pricina: '',
              stavPriciny: 'neznama',
            });
            const btn = h('button.odkaz-btn', { onclick: () => void skopiruj(addCmd, btn, 'Skopírovať príkaz add') }, 'Skopírovať príkaz add');
            return h('li', null,
              h('div.zivy-vrch', null,
                h('span.ticho', null, den(z.vytvorene)),
                h('button.m-odkaz', { onclick: () => otvorSiet(z.siet) }, obrazok(z.siet, sietMeno), sietMeno),
                odkaz(`${z.repo}#${z.cislo}`, z.odkaz),
                h('span.ticho', null, `${z.autor} · ${z.komentare} kom.`),
                z.vZbierke ? h('span.stitok', null, 'už v zbierke') : btn),
              h('p', null, z.nazov),
              z.uryvok ? h('p.ticho', null, z.uryvok) : null);
          }))
          : h('p.ticho', null, 'Žiadne nové nezaradené hlásenie nesedí na filter.')),
      h('div', null,
        h('h3', null, `Posledné zmeny Terms of Service (${tosZmenyVidne.length})`),
        h('p.ticho', null, 'Automaticky z OpenTermsArchive (vlopses-us a contrib) každých 6 h; odkaz vedie rovno na git diff zmeny podmienok.'),
        tosZmenyVidne.length
          ? h('table.novinky', null, h('tbody', null, tosZmenyVidne.slice(0, 20).map((t) => {
            const sietMeno = k.siete.find((x) => x.id === t.siet)?.meno ?? t.siet;
            return h('tr', null,
              h('td.cislo', { title: kedy(t.cas) }, den(t.cas)),
              h('td.ticho', null, h('button.m-odkaz', { onclick: () => otvorSiet(t.siet) }, obrazok(t.siet, sietMeno), sietMeno)),
              h('td', null, odkaz(`${t.sluzba}: ${t.dokument}`, t.odkaz)));
          })))
          : h('p.ticho', null, 'Žiadna zmena ToS z OpenTermsArchive nesedí na filter.'))),

    h('details.navod', null,
      h('summary', null, 'Ako priebežne aktualizovať zbierku banov a odpovede po oslovení'),
      h('p.ticho', null, 'Automatický zber na asuse (weft-prehlad-zber.timer) obnovuje živé GitHub issues aj zmeny ToS sám. Keď chceš prípad natrvalo zaradiť do zbierky alebo dopísať odpoveď autora:'),
      h('pre.kod', null, [
        '# 1. Pozrieť nové nálezy z GitHubu (s --add ich zaradí ako „Na oslovenie“)',
        'bun tools/prehlad/bany-pridaj.ts sync [--add]',
        '',
        '# 2. Pridať konkrétny prípad ručne (z Redditu, fóra, Discordu…)',
        'bun tools/prehlad/bany-pridaj.ts add --siet instagram --zasah docasny --nastroj mautrix-meta --autor @meno --odkaz https://... --co "..."',
        '',
        '# 3. Doplniť odpoveď po oslovení autora',
        'bun tools/prehlad/bany-pridaj.ts odpoved --id meta-44-aminblg --oslovenie odpovedal --stav-priciny znama --pricina "..." --odpoved "..."',
        '',
        '# 4. Zverejniť na weft.dvoriste.xyz',
        'tools/prehlad/deploy.sh',
      ].join('\n'))));
}

// ——— 5 Zdravie ———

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

// ——— 6 Trh ———

type Novinka = Polozka & { zdroj: string };
function novinky(polozky: Novinka[]) {
  const sZdrojom = polozky.some((p) => p.zdroj);
  return h('table.novinky', null, h('tbody', null, polozky.map((p) => h('tr', null,
    h('td.cislo', { title: kedy(p.cas) }, den(p.cas)), sZdrojom ? h('td.ticho', null, p.zdroj) : null, h('td', null, odkaz(p.nazov, p.odkaz))))));
}

function kresliTrh(k: Katalog) {
  const s = stav;
  const slova = dotazSlova();
  const skupiny = (Object.keys(TRH) as Hrac['skupina'][]).map((sk) => {
    const hraci = k.trh.filter((x) => x.skupina === sk && (!slova.length || sediText(`${x.meno} ${x.postoj} ${x.sledovat}`, slova)));
    const zdroje = (s?.trh ?? []).filter((z) => z.skupina === sk);
    const podla = (a: Novinka, b: Novinka) => b.cas - a.cas;
    const vsetky = zdroje.flatMap((z) => z.polozky.map((p) => ({ ...p, zdroj: z.meno }))).filter((p) => !slova.length || sediText(`${p.nazov} ${p.zdroj}`, slova)).sort(podla);
    const prve = zdroje.flatMap((z) => z.polozky.filter((p) => !slova.length || sediText(`${p.nazov} ${z.meno}`, slova)).slice().sort((a, b) => b.cas - a.cas).slice(0, 3).map((p) => ({ ...p, zdroj: z.meno }))).sort(podla);
    const otvorene = ui.vsetky.has(sk);
    if (slova.length && !hraci.length && !vsetky.length) return null;
    return hraci.length || zdroje.length ? h('div.trh', null,
      h('h3', null, TRH[sk]),
      hraci.map((x) => h('div.hrac', null, h('p.kto', null, odkaz(x.meno, x.odkaz)), h('p', null, x.postoj), h('p.sled', null, h('span.ticho', null, 'Sledovať: '), x.sledovat))),
      zdroje.length ? [
        h('h4', null, 'Čo je nové'),
        vsetky.length ? novinky(otvorene || slova.length ? vsetky : prve) : h('p.ticho', null, 'Sledované zdroje zatiaľ nič nemajú.'),
        !slova.length && vsetky.length > prve.length ? h('button.viac', { 'aria-expanded': String(otvorene), onclick: () => { if (otvorene) ui.vsetky.delete(sk); else ui.vsetky.add(sk); kresliTrh(k); } },
          otvorene ? sIkonou('chevron-up', 'Len najnovšie') : sIkonou('chevron-down', `Ukázať všetky (${vsetky.length})`)) : null,
        h('p.zdroje', null, h('span.ticho', null, 'Zdroje: '), zdroje.map((z, i) => [i ? ', ' : null, odkaz(z.meno, z.odkaz), z.chyba ? h('span.st.pozor', null, ` nedal sa prečítať (${z.chyba})`) : null])),
      ] : null) : null;
  }).filter(Boolean);
  napln(sekcia.trh,
    h('div.nadpis', null, h('h2.titul', null, 'Trh'), h('p', null, 'Kto kam smeruje a čo sledovať; pod každou skupinou najnovšie zo sledovaných zdrojov, od najnovšieho.')),
    skupiny.length ? skupiny : h('p.ticho', null, 'V Trhu nič nesedí na hľadanie.'));
}

// ——— 7 Cieľ ———

function kresliCiel(k: Katalog) {
  const c = k.ciel;
  if (!c) { napln(sekcia.ciel, h('div.nadpis', null, h('h2.titul', null, 'Cieľ'), h('p', null, 'Katalóg ciele nemá.'))); return; }
  const slova = dotazSlova();
  const body = c.body.filter((b) => !slova.length || sediText(`${b.meno} ${b.teraz} ${b.dalej}`, slova));
  const preco = c.preco.filter((x) => !slova.length || sediText(`${x.meno} ${x.popis}`, slova));
  const hotovych = c.body.filter((b) => b.stav === 'hotove').length;
  napln(sekcia.ciel,
    h('div.nadpis', null, h('h2.titul', null, 'Cieľ: kedy hľadať ľudí'), h('p', null, `${hotovych} z ${c.body.length} hotové`)),
    h('p.veta', null, c.veta),
    body.length ? h('div.trh', null, body.map((b) => h('div.hrac', null,
      h('p.kto', null, h('b', null, b.meno), h('br'), h(`span.st.${CIEL[b.stav][1]}`, null, CIEL[b.stav][0])),
      h('p', null, b.teraz),
      h('p.sled', null, h('span.ticho', null, 'Ďalej: '), b.dalej)))) : h('p.ticho', null, 'Žiadny cieľ nesedí na hľadanie.'),
    preco.length ? h('div.trh', null, h('h3', null, 'Prečo to ľudia budú chcieť'),
      h('dl.zoznam', null, preco.map((x) => [h('dt', null, x.meno), h('dd', null, x.popis)]))) : null);
}

// ——— moving around ———

function skoc(s: Sekcia) {
  zavriDetail();
  sekcia[s].scrollIntoView({ block: 'start' });
  history.replaceState(null, '', s === 'siete' && ui.riadok ? `#siete/${ui.riadok}` : `#${s}`);
  aktivna();
}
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
void document.fonts.ready.then(() => { if (kat) kresliSiete(kat); });
matchMedia('(max-width: 700px) and (hover: none)').addEventListener('change', () => { if (kat) kresliSiete(kat); });

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target instanceof HTMLElement ? e.target : null;
  if (t?.closest('input, textarea, select')) return;
  const vDetaile = !!t && detail.contains(t);
  if (e.key === 'Escape') {
    if (vDetaile || ui.list) { zavriDetail(); e.preventDefault(); }
    else if (ui.hladaj) { hladajEl.value = ui.hladaj = ''; kresli(); e.preventDefault(); }
    return;
  }
  const cislo = SEKCIE[Number(e.key) - 1];
  if (cislo) { skoc(cislo); e.preventDefault(); return; }
  if (e.key === 'r') { void obnov(); return; }
  if (e.key === '/') { hladajEl.focus(); hladajEl.select(); e.preventDefault(); return; }
  if (vDetaile) return;
  if (e.key === 'g') { zoskup(ZOSKUPENIA[(ZOSKUPENIA.indexOf(ui.zoskupit) + 1) % ZOSKUPENIA.length]!); return; }
  if (e.key === 'f') { dalsiaVerzia(); return; }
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
  if (LOKALNA) { location.reload(); return; }
  if (await nacitajStav()) kresli();
  else kresliVek();
}
function pouziHash() {
  const [cast, siet] = location.hash.slice(1).split('/');
  if (siet) ui.riadok = decodeURIComponent(siet);
  if (kat) {
    kresli();
    const s = SEKCIE.find((x) => x === cast);
    if (s) sekcia[s].scrollIntoView({ block: 'start' });
    aktivna();
  }
}
window.addEventListener('hashchange', pouziHash);
async function start() {
  await Promise.all([nacitajKatalog(), nacitajStav()]);
  pouziHash();
}
void start();
if (!LOKALNA) setInterval(() => void obnov(), 60_000);
let boloStare = false;
setInterval(() => {
  const stare = !!stav && Date.now() - stav.cas > STARE;
  if (stare !== boloStare) { boloStare = stare; kresli(); } else kresliVek();
}, 20_000);
