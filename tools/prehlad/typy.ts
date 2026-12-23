// The shapes behind weft.dvoriste.xyz („Prehľad sietí“): the catalog written by hand in siete.ts (siete.json on the
// page) and what the collector on asus measures every few minutes (stav.json). The page reads both; nothing else.

/** One line of the checklist every network is judged by. Weft's own protocol answers the same lines first. */
export type BodId =
  | "text" | "formatovanie" | "subory" | "hlasovky" | "odpovede" | "upravy" | "mazanie" | "reakcie"
  | "precitane" | "dorucene" | "pise" | "skupiny" | "nove-chaty" | "historia" | "hovory" | "poloha"
  | "ankety" | "sifrovanie" | "profil" | "terminy";

/** ano = works, ciastocne = partly (the note says what), nie = not built yet, neda-sa = the network has no such
 *  thing or refuses it, nevieme = nobody has tried it here. */
export type Hodnota = "ano" | "ciastocne" | "nie" | "neda-sa" | "nevieme";

export type Odpoved = { h: Hodnota; pozn?: string };

/** How a network reaches Weft, from the safest: maily (the mails it already sends the person, read from the
 *  archive: the platform is never asked), oficialne (its own API), zakon (opened by law, the EU's DMA), zariadenie
 *  (the person's own phone or computer: notifications, an export), neoficialne (a bridge acting as one more client of
 *  the person's account, against the network's terms), nic (no way yet). */
export type Cesta = "maily" | "oficialne" | "zakon" | "zariadenie" | "neoficialne" | "nic";

/** How one message gets from a network into a Matrix room, or back out of it. The words and what Weft has of each are
 *  in metody.ts:
 *  protokol (its open protocol), api (its official API as the person), bot (its official API, but only as a bot, a
 *  company or a page), zariadenie (one more linked device), relacia (the web client's session and private API), appka
 *  (its own app or daemon running at ours), imap (a whole mailbox), mail (the mails it sends, answered by mail),
 *  notifikacia (Android's notification and its Reply button), sms, export (a one-time copy of the data), rss, okno
 *  (only sending: Weft opens its page and the person writes there), nic. */
export type MetodaId =
  | "protokol" | "api" | "imap" | "mail" | "notifikacia" | "sms" | "bot" | "appka" | "zariadenie" | "relacia"
  | "rss" | "export" | "okno" | "nic";

export type Smer = { m: MetodaId; ako: string };

/** How a network's messages are read and sent through Matrix (metody-data.json, researched platform by platform). */
export type Metoda = {
  prijem: Smer;
  posielanie: Smer;
  /** The easiest step that brings it into Weft by itself. */
  krok: string;
  /** zdroj: both directions stand on a page somebody opened (zdroje); odhad: nobody found one, it is a judgement. */
  istota: "zdroj" | "odhad";
  zdroje: { url: string; co: string }[];
  /** The day it was looked up. */
  cas: string;
};

/** One method on the page: what it is, what Weft already has of it and what to build next. */
export type MetodaPopis = {
  id: MetodaId;
  meno: string;
  /** How a message comes in and how it goes out this way. */
  prijem: string;
  posielanie: string;
  riziko: Riziko;
  /** What runs in Weft today. */
  mame: string;
  /** The next thing to build or do so that more networks come this way by themselves. */
  dalej: string;
};

/** Where it is in Weft: vo-wefte (runs for Karchi), vo-feede (its posts are read in Feed, no messages),
 *  cez-telefon (only through Weft Telefón's notifications), pripravene (built or downloaded, switched off), mozne (a
 *  way exists: a bridge, its mails or an API, never tried here), nie (no way today). */
export type StavVoWefte = "vo-wefte" | "vo-feede" | "cez-telefon" | "pripravene" | "mozne" | "nie";

/** Ban risk as in docs/navrhy/2026-11-konektory: T0 nothing asks the network … T4 the network locks accounts for it. */
export type Riziko = "T0" | "T1" | "T2" | "T3" | "T4";

/** Release track for a network:
 *  - stable: Stonebridge (100% legal: T0 zero-contact, T1 official API, open protocol, or signed DMA agreement)
 *  - fringe: Ropebridge (everything in Stonebridge + unofficial bridges / ToS grey-zone used daily without mass bans)
 *  - zatial-nie: no usable path today */
export type Kanal = "stable" | "fringe" | "zatial-nie";

/** Terms of Service posture for how Weft reaches the platform today. */
export type TosVerdikt = "bez-kontaktu" | "legalne" | "siva-zona" | "porusuje-tolerovane" | "porusuje-prisne";

export type TosInfo = {
  kanal: Kanal;
  verdikt: TosVerdikt;
  /** Shadowban / reach or DM throttling risk. */
  shadowban: string;
  /** Temporary lock, checkpoint, CAPTCHA, or forced re-verification risk. */
  docasnyBan: string;
  /** Permanent ban / account disablement risk. */
  trvalyBan: string;
  /** Which Terms of Service rule applies (or why none is touched). */
  pravidlo: string;
  /** How (or whether) this network can move into Stonebridge legally. */
  dohoda: string;
  /** Rules people follow to avoid triggering anti-abuse filters. */
  ochrana?: string;
  /** Official Terms of Service or OpenTermsArchive page. */
  tosUrl?: string;
  /** OpenTermsArchive service name(s) matched by zber.ts for live ToS change tracking. */
  otaMena?: string[];
};

export type BanZasah = "ban" | "docasny" | "shadowban" | "odpojenie";
export type BanStavPriciny = "znama" | "neista" | "neznama";
export type OslovenieStav = "na-oslovenie" | "oslovene" | "odpovedal" | "netreba";

/** One publicly reported account ban, lock, shadowban, or forced logout tied to a bridge or unofficial client. */
export type BanPripad = {
  id: string;
  siet: string;
  zasah: BanZasah;
  nastroj: string;
  datum: string;
  autor: string;
  zdrojMeno: string;
  odkaz: string;
  kontaktUrl?: string;
  coSaStalo: string;
  pricina: string;
  stavPriciny: BanStavPriciny;
  zmenaMosta?: { popis: string; odkaz: string };
  oslovenie: OslovenieStav;
  otazky?: string[];
  odpoved?: string;
};

export type Problem = {
  co: string;
  /** Who can solve it: the Matrix protocol (an MSC), the network itself, or us. */
  kto: "matrix" | "siet" | "my";
  riesenie: string;
};

export type Siet = {
  id: string;
  meno: string;
  /** chat: messaging apps; socialne: networks of posts; zabavne: the circle's photo and location apps; nakupy:
   *  shops, couriers, food and travel, mostly information; matching: co-founders, jobs, dating; hry: games' chats;
   *  podpora: the help chats and tickets of other people's web sites; urady: the state, banks and health; komunity:
   *  forums, mailing lists, clubs and family. */
  skupina: "chat" | "socialne" | "praca" | "mail" | "podpora" | "skola" | "urady" | "komunity" | "zabavne" | "nakupy" | "matching" | "hry" | "otvorene" | "telefon";
  stav: StavVoWefte;
  cesta: Cesta;
  /** How it is connected today (or would be), in one sentence. */
  spojenie: string;
  /** The official or legal way in, when there is one. */
  oficialne: string;
  riziko: Riziko;
  /** The bridge's repository on GitHub (owner/name): its ROADMAP.md is read every few hours. */
  most?: string;
  /** The component's name on beeperstatus.com, when Beeper runs the same network. */
  beeper?: string;
  /** The systemd units on asus that carry it. */
  sluzby?: string[];
  body: Partial<Record<BodId, Odpoved>>;
  /** How the past gets in: what the bridge fetches by itself and what an export gives. */
  historia: string;
  /** Why this network works differently from the others (its logic), in plain words. */
  preco: string;
  /** What it has that no other network has, and what Weft does with it. */
  svoje?: string;
  problemy: Problem[];
  /** Weft's runnable checks (features/<name>.md) that prove it, when there are any. */
  overene?: string[];
  /** Its own web site (weby.ts). */
  web?: string;
  /** How it describes itself on that site, word for word (znacky/o-sebe.json, read by znacky.ts). */
  oSebe?: { text: string; kde: string; zdroj: string; jazyk?: string; cas: string };
  /** Terms of Service posture and Stonebridge / Ropebridge track (tos.ts). */
  tos?: TosInfo;
  /** How its messages come in and go out through Matrix. */
  metoda?: Metoda;
};

export type Bod = { id: BodId; meno: string; skupina: "spravy" | "ludia" | "spojenie" };

/** Weft's own protocol on top: the best answer to every line, and what comes next. */
export type Protokol = {
  veta: string;
  body: Record<BodId, Odpoved>;
  /** What only Weft adds above all networks (attention, identity, history, agents). */
  navyse: { meno: string; popis: string }[];
  /** How it has to hold up later: agents, glasses, a brain–computer interface. */
  buducnost: { meno: string; popis: string }[];
};

/** A player of the market watched for its direction (bridges, Matrix and the law, home servers, AI agents). */
export type Hrac = {
  meno: string;
  skupina: "mosty" | "matrix-dma" | "domace" | "ai-agenti";
  /** Where it stands today, in two or three sentences, with the date it was read. */
  postoj: string;
  /** What to watch for next. */
  sledovat: string;
  odkaz: string;
};

/** One step before Weft needs other people to go on (Karchi: „kedy už budem musieť hľadať userov“). */
export type Ciel = {
  meno: string;
  stav: "hotove" | "rozpracovane" | "nezacate" | "na-rozhodnutie";
  /** Where it stands today, with numbers. */
  teraz: string;
  /** What comes next and what it waits for. */
  dalej: string;
};

export type Ciele = { veta: string; body: Ciel[]; /** Why people will want one place for their messages. */ preco: { meno: string; popis: string }[] };

export type Katalog = {
  aktualne: string;
  body: Bod[];
  protokol: Protokol;
  siete: Siet[];
  metody?: MetodaPopis[];
  trh: Hrac[];
  ciel?: Ciele;
  bany?: BanPripad[];
};

// ——— stav.json, written by tools/prehlad/zber.ts on asus ———

export type Polozka = { nazov: string; odkaz: string; cas: number };

/** od: when it last started (ms); restarty: how many times it restarted in the last 24 hours. */
export type Sluzba = { unit: string; aktivna: boolean; od?: number; pamatMB?: number; restarty?: number };

/** One login of one person in one bridge, as the bridge itself reports it. Guests are anonymised on the public page. */
export type Ucet = { siet: string; kto: string; vlastnik: boolean; stav: string; chyba?: string; meno?: string };

export type Roadmapa = { repo: string; hotove: number; chyba: number; chybajuce: string[]; zmena?: number; push?: number };

export type Zdroj = { id: string; meno: string; skupina: Hrac["skupina"]; odkaz: string; polozky: Polozka[]; chyba?: string };

/** One live ban/lock/checkpoint issue found on GitHub by zber.ts (continuously refreshed every few hours). */
export type ZivyBan = {
  id: string;
  siet: string;
  repo: string;
  cislo: number;
  nazov: string;
  autor: string;
  odkaz: string;
  vytvorene: number;
  upravene: number;
  stav: string;
  komentare: number;
  uryvok?: string;
  vZbierke?: boolean;
};

/** One live Terms of Service / Developer Terms / Policy commit from OpenTermsArchive matched to a catalog network. */
export type TosZmena = {
  siet: string;
  sluzba: string;
  dokument: string;
  odkaz: string;
  cas: number;
  repo: string;
};

export type Stav = {
  /** When the collector finished, ms since 1970. The page calls the data stale after 30 minutes. */
  cas: number;
  sluzby: Sluzba[];
  ucty: Ucet[];
  /** beeperstatus.com: name → OPERATIONAL | DEGRADEDPERFORMANCE | PARTIALOUTAGE | MAJOROUTAGE | UNDERMAINTENANCE */
  beeper: Record<string, string>;
  beeperIncidenty: Polozka[];
  mosty: Roadmapa[];
  trh: Zdroj[];
  chyby: string[];
  noveBany?: ZivyBan[];
  tosZmeny?: TosZmena[];
  banyZberCas?: number;
};
