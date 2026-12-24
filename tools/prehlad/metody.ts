// How each network's messages come into a Matrix room and go back out (Karchi, 2026-12-23: „ktorá platforma používa
// cez matrix tú metódu získavania dát alebo posielania messages“). METODY says what each method is, what Weft has of it
// and what to build next; metody-data.json holds the research platform by platform: both directions, the easiest step,
// the pages it stands on. A record whose id the hand-written catalog (siete.ts, platformy.ts) does not have becomes a
// network of its own here (DALSIE). Beeper's cloud is never a way: Weft runs every bridge itself.
import data from "./metody-data.json";
import type { BodId, Cesta, Metoda, MetodaId, MetodaPopis, Odpoved, Riziko, Siet, StavVoWefte } from "./typy.ts";

/** One researched platform, as metody-data.json keeps it. */
export type Zaznam = {
  id: string;
  meno: string;
  web: string;
  skupina: Siet["skupina"];
  co: string;
  prijem: { m: MetodaId; ako: string };
  posielanie: { m: MetodaId; ako: string };
  most: string | null;
  oficialne: string;
  historia: string;
  krok: string;
  riziko: Riziko;
  stav: StavVoWefte;
  istota: "zdroj" | "odhad";
  zdroje: { url: string; co: string }[];
  cas: string;
};
const ZAZNAMY = data as Zaznam[];

// In the order worth building them: what opens the most platforms for the least work and risk stands first, and the
// page counts what waits on each.
export const METODY: MetodaPopis[] = [
  {
    id: "mail", meno: "Z mailov platformy", riziko: "T0",
    prijem: "Platforma človeku sama posiela mail o každej správe. Weft ho prečíta v archíve a spraví z neho riadok v chate; platforma nič nevidí.",
    posielanie: "Odpoveď ide mailom na Reply-To, ak ju platforma prijíma; inak Weft otvorí jej stránku.",
    mame: "Vinted, Packeta, Objednávky a YC Co-Founder. Odpovedanie mailom už funguje pri YC Co-Founder.",
    dalej: "Jeden všeobecný konektor namiesto konektora na platformu: mail, na ktorý sa dá odpovedať, sa stane chatom, odpoveď ide na jeho Reply-To. Platí aj na podporu na weboch, lebo helpdesky píšu mailom podľa tých istých znakov.",
  },
  {
    id: "notifikacia", meno: "Notifikácia v telefóne", riziko: "T0",
    prijem: "Appka v Androide ukáže notifikáciu a Weft Telefón z nej prečíta, kto a čo napísal. Platforma nič nevidí.",
    posielanie: "Tlačidlom Odpovedať v tej istej notifikácii, takže správu odošle sama appka. Nový rozhovor sa tak začať nedá.",
    mame: "Weft Telefón (beta) a pravidlá pre Snapchat, TikTok, Threads, Bump, BeReal a Locket.",
    dalej: "Vyskúšať ho na skutočnom telefóne. Potom je každá ďalšia appka jeden riadok v zozname.",
  },
  {
    id: "imap", meno: "Celá schránka", riziko: "T1",
    prijem: "Schránka sa číta celá cez IMAP, JMAP alebo Graph, nová pošta príde do minúty.",
    posielanie: "Cez SMTP alebo Graph z tej istej adresy, odoslané ostane v schránke.",
    mame: "Gmail cez IMAP a Outlook cez Graph.",
    dalej: "Všeobecné prihlásenie do mosta matrix-gmail (server, meno, heslo aplikácie). Otvorí naraz skoro všetky ostatné schránky.",
  },
  {
    id: "zariadenie", meno: "Prepojené zariadenie", riziko: "T2",
    prijem: "Most sa spáruje QR kódom ako ďalší počítač účtu, ako WhatsApp Web, a správy mu chodia rovno zo siete.",
    posielanie: "Ako z ktoréhokoľvek zariadenia účtu.",
    mame: "WhatsApp cez mautrix-whatsapp.",
    dalej: "Signal, Telegram a Google Messages majú hotové mosty mautrix, stačí ich nasadiť a spárovať.",
  },
  {
    id: "api", meno: "Oficiálne API", riziko: "T1",
    prijem: "Človek povolí Weftu prístup (OAuth alebo osobný token) a most sa pýta priamo API siete, čo je nové.",
    posielanie: "To isté API pošle správu menom človeka.",
    mame: "Teams a Outlook cez Microsoft Graph.",
    dalej: "Každá sieť je vlastný konektor, preto po jednej. Najprv tie, čo otvoria veľa serverov naraz (Discourse pre fóra, Mastodon a príbuzné) a kde stačí osobný token. LinkedIn a TikTok musia v EÚ vydať správy na čítanie.",
  },
  {
    id: "protokol", meno: "Otvorený protokol", riziko: "T1",
    prijem: "Sieť má verejný protokol, ktorým sa smie pripojiť každý klient; most ním hovorí rovno.",
    posielanie: "Tým istým protokolom, ako každý iný klient.",
    mame: "Matrix (matrix-matrix) a Priamo.",
    dalej: "Jeden most na protokol otvorí všetky jeho servery naraz: XMPP, IRC, ActivityPub, Nostr.",
  },
  {
    id: "sms", meno: "SMS", riziko: "T0",
    prijem: "Weft Telefón číta SMS z telefónu, jeden chat na číslo.",
    posielanie: "Telefón odošle SMS sám.",
    mame: "Weft Telefón (beta), obidva smery.",
    dalej: "To isté: skutočný telefón.",
  },
  {
    id: "bot", meno: "API len pre bota alebo firmu", riziko: "T1",
    prijem: "Sieť pustí k správam len bota, stránku firmy alebo schváleného partnera. Weft vidí, čo príde jemu, nie osobné chaty.",
    posielanie: "Píše bot alebo firma, nie človek, a druhá strana to vidí.",
    mame: "Vlastný bot na Discorde.",
    dalej: "Hodí sa na oznámenia a na firmy. Na osobné správy až vtedy, keď sieť otvorí API ľuďom.",
  },
  {
    id: "appka", meno: "Appka siete u nás", riziko: "T1",
    prijem: "Na našom počítači beží oficiálna appka alebo jej démon a most sa pýta jej.",
    posielanie: "Cez tú istú appku.",
    mame: "Zatiaľ nič.",
    dalej: "Každá je ďalšia služba na serveri; väčšinou s vlastnou identitou, nie s tou z telefónu.",
  },
  {
    id: "rss", meno: "RSS", riziko: "T0",
    prijem: "Verejné príspevky číta Feed, nie sú to súkromné správy.",
    posielanie: "Neposiela sa.",
    mame: "Feed: RSS, YouTube a X.",
    dalej: "Netreba nič stavať, zdroj sa pridá vo Feede.",
  },
  {
    id: "export", meno: "Export údajov", riziko: "T0",
    prijem: "Človek si vypýta kópiu svojich údajov (GDPR) a Weft ju raz naimportuje. Nové správy tak nechodia.",
    posielanie: "Neposiela sa.",
    mame: "Import Messengera a Instagramu do archívu.",
    dalej: "Dobré na starú históriu popri inej metóde. Facebook a Instagram vedia export posielať samy každý deň.",
  },
  {
    id: "relacia", meno: "Webová relácia", riziko: "T4",
    prijem: "Most drží prihlásenie z prehliadača a volá súkromné API webu siete, akoby bol jej stránka.",
    posielanie: "Tým istým súkromným API. Sieť to môže spoznať a účet odhlásiť, stíšiť alebo zamknúť.",
    mame: "Messenger, Instagram, Discord a X cez mosty mautrix, EduPage cez vlastný most.",
    dalej: "Nepridávať ďalšie, kým má sieť inú cestu. Tam, kde sa medzitým otvorila oficiálna, prejsť na ňu.",
  },
  {
    id: "okno", meno: "Otvoriť ich stránku", riziko: "T0",
    prijem: "Takto sa nečíta.",
    posielanie: "Weft otvorí rozhovor na stránke alebo v appke siete a človek odpíše tam.",
    mame: "Odkaz „Otvoriť vo…“ pri chatoch z mailov.",
    dalej: "Východisko všade, kde sa odpovedať inak nedá.",
  },
  {
    id: "nic", meno: "Nedá sa", riziko: "T0",
    prijem: "Sieť nedáva správy von žiadnou cestou, ktorú by sme vedeli použiť.",
    posielanie: "Nedá sa.",
    mame: "Nič.",
    dalej: "Čakať na API alebo na zákon.",
  },
];

const SKUPINY: Siet["skupina"][] = ["chat", "socialne", "praca", "mail", "podpora", "skola", "urady", "komunity", "zabavne", "nakupy", "matching", "hry", "otvorene", "telefon"];
const STAVY: StavVoWefte[] = ["vo-wefte", "vo-feede", "cez-telefon", "pripravene", "mozne", "nie"];
/** What is wrong with one record, in words; empty when it may go on the page. */
export function chybyZaznamu(z: Partial<Zaznam>): string[] {
  const zle: string[] = [];
  const text = (k: "meno" | "co" | "oficialne" | "historia" | "krok", max: number) => {
    const v = z[k];
    if (typeof v !== "string" || !v.trim()) zle.push(`chýba ${k}`); else if (v.length > max) zle.push(`${k} má ${v.length} znakov, najviac ${max}`);
  };
  if (!/^[a-z0-9-]+$/.test(z.id ?? "")) zle.push("id smie mať len a-z, 0-9 a -");
  if (!/^https?:\/\//.test(z.web ?? "")) zle.push("web nie je adresa");
  text("meno", 60); text("co", 220); text("oficialne", 260); text("historia", 260); text("krok", 260);
  for (const s of ["prijem", "posielanie"] as const) {
    if (!METODY.some((m) => m.id === z[s]?.m)) zle.push(`${s}: neznáma metóda ${z[s]?.m}`);
    if (!z[s]?.ako?.trim()) zle.push(`${s}: chýba ako`);
  }
  if (z.prijem?.m === "okno") zle.push("okno je len odosielanie");
  if (z.posielanie && ["rss", "export"].includes(z.posielanie.m)) zle.push(`${z.posielanie.m} neposiela`);
  if (!SKUPINY.includes(z.skupina!)) zle.push(`neznáma skupina ${z.skupina}`);
  if (!STAVY.includes(z.stav!)) zle.push(`neznámy stav ${z.stav}`);
  if (!/^T[0-4]$/.test(z.riziko ?? "")) zle.push(`neznáme riziko ${z.riziko}`);
  if (z.istota === "zdroj" ? !z.zdroje?.length : z.istota !== "odhad") zle.push("istota zdroj potrebuje aspoň jeden zdroj");
  for (const s of z.zdroje ?? []) if (!/^https?:\/\//.test(s.url) || !s.co) zle.push(`zdroj bez adresy alebo popisu: ${s.url}`);
  if (z.most && !/^[\w.-]+\/[\w.-]+$/.test(z.most)) zle.push(`most má byť owner/repo: ${z.most}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(z.cas ?? "")) zle.push("cas má byť deň");
  if (/beeper/i.test(`${z.krok} ${z.prijem?.ako} ${z.posielanie?.ako}`)) zle.push("Beeper nie je cesta");
  return zle;
}

const metoda = (z: Zaznam): Metoda => ({ prijem: z.prijem, posielanie: z.posielanie, krok: z.krok, istota: z.istota, zdroje: z.zdroje, cas: z.cas });
const PODLA_ID = new Map(ZAZNAMY.map((z) => [z.id, z]));
/** The researched methods of one network, when it has a record. */
export const metodaPreSiet = (id: string): Metoda | undefined => { const z = PODLA_ID.get(id); return z && metoda(z); };
/** The addresses of the networks that have a record (weby.ts has the hand-written ones). */
export const webZaznamu = (id: string): string | undefined => PODLA_ID.get(id)?.web;
/** An open bridge somebody wrote for it, also where Weft would rather go another way. */
export const mostZaznamu = (id: string): string | undefined => PODLA_ID.get(id)?.most ?? undefined;

const CESTA: Record<MetodaId, Cesta> = {
  api: "oficialne", protokol: "oficialne", imap: "oficialne", bot: "oficialne", rss: "oficialne", mail: "maily",
  notifikacia: "zariadenie", sms: "zariadenie", export: "zariadenie", zariadenie: "neoficialne", appka: "oficialne",
  relacia: "neoficialne", okno: "nic", nic: "nic",
};

export const ano = (pozn?: string): Odpoved => ({ h: "ano", pozn });
export const cast = (pozn: string): Odpoved => ({ h: "ciastocne", pozn });
export const nie = (pozn?: string): Odpoved => ({ h: "nie", pozn });
export const neda = (pozn?: string): Odpoved => ({ h: "neda-sa", pozn });

/** What a method itself decides on the checklist, for a network nobody has tried: the rest stays „nevieme“. */
function body(z: Zaznam): Partial<Record<BodId, Odpoved>> {
  const { prijem: { m }, posielanie: { m: von } } = z;
  const bezOdpovede = von === "nic" || von === "okno" ? neda(von === "okno" ? "odpovie sa na ich stránke" : undefined) : undefined;
  if (m === "mail") return {
    text: cast("text z mailu"), subory: cast("prílohy mailu"), historia: ano("každý jej mail v archíve, aj starý"),
    odpovede: bezOdpovede ?? cast("odpoveď odíde mailom"), "nove-chaty": neda("chat vznikne z jej mailu"),
    upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(), dorucene: neda(), pise: neda(), hovory: neda(), sifrovanie: neda("mail"),
  };
  if (m === "notifikacia") return {
    text: cast("útržok z notifikácie"), odpovede: bezOdpovede ?? cast("tlačidlom Odpovedať, ak ho appka má"), historia: neda("notifikácia nesie len novú vec"),
    "nove-chaty": neda("len odpoveď na prijatú správu"), upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(), dorucene: neda(), pise: neda(), hovory: neda(),
  };
  if (m === "imap") return {
    text: ano(), formatovanie: ano("HTML mail"), subory: ano(), odpovede: ano(), historia: ano("celá schránka"), "nove-chaty": ano("nový mail"),
    upravy: neda(), mazanie: cast("do koša"), reakcie: neda(), precitane: neda(), pise: neda(), hovory: neda(),
  };
  if (m === "nic" || m === "rss" || m === "export") return bezOdpovede ? { odpovede: bezOdpovede } : {};
  return { text: ano(), ...(bezOdpovede ? { odpovede: bezOdpovede } : {}) };
}

const KTO_KROK: Record<Cesta, "my" | "siet"> = { maily: "my", oficialne: "my", zakon: "my", zariadenie: "my", neoficialne: "my", nic: "siet" };

/** The platforms the research added to the hand-written catalog. */
export const dalsie = (zname: Set<string>): Siet[] => ZAZNAMY.filter((z) => !zname.has(z.id)).map((z) => {
  const cesta = z.stav === "nie" ? "nic" : CESTA[z.prijem.m];
  return {
    id: z.id, meno: z.meno, skupina: z.skupina, stav: z.stav, cesta, riziko: z.riziko,
    spojenie: z.prijem.ako, oficialne: z.oficialne, historia: z.historia, preco: z.co,
    most: z.most ?? undefined, body: body(z),
    problemy: [{ co: z.stav === "nie" ? "Cesta do Weftu dnes nie je." : "Ešte nie je pripojená, nikto to tu neskúsil.", kto: KTO_KROK[cesta], riesenie: z.krok }],
  };
});
