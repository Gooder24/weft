// The rest of the platforms beside siete.ts's 33: what research found on 18. 12. 2026 about each one's way into
// Weft (its API, its mails, the phone's notifications, a bridge), none tried here yet unless it says so. A cell left
// out means „nevieme“. Order: chats, social networks, work, matching, school, games, mail, shops and delivery.
import type { Odpoved, Siet } from "./typy.ts";

const ano = (pozn?: string): Odpoved => ({ h: "ano", pozn });
const cast = (pozn: string): Odpoved => ({ h: "ciastocne", pozn });
const nie = (pozn?: string): Odpoved => ({ h: "nie", pozn });
const neda = (pozn?: string): Odpoved => ({ h: "neda-sa", pozn });

type Zaklad = Pick<Siet, "id" | "meno" | "skupina" | "spojenie" | "oficialne" | "historia" | "preco"> & Partial<Siet>;

/** A platform reached by its own API (a token or OAuth of the person): nothing against its terms. */
const sApi = (s: Zaklad): Siet => ({ stav: "mozne", cesta: "oficialne", riziko: "T1", body: {}, problemy: [], ...s });

/** A platform whose mails Weft would read from the archive, like Vinted, Packeta or Co-Founder Matching today:
 *  one chat per thing (an order, a parcel, a person), its state as a card, the platform never asked. */
const zMailov = (s: Zaklad & { odpovedMailom?: boolean }): Siet => ({
  stav: "mozne", cesta: "maily", riziko: "T0", sluzby: ["matrix-spike-connect"],
  ...s,
  body: {
    text: cast("text z mailu"),
    subory: cast("prílohy mailu"),
    odpovede: s.odpovedMailom ? cast("odpoveď odíde mailom ako odpoveď na jej mail") : neda("na jej maily sa neodpovedá"),
    historia: ano("každý jej mail v archíve, aj starý"),
    "nove-chaty": neda("chat vznikne z jej mailu"),
    upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(), dorucene: neda(), pise: neda(), hovory: neda(),
    sifrovanie: neda("mail"),
    ...s.body,
  },
  problemy: [
    { co: "Konektor pre ňu ešte nie je.", kto: "my", riesenie: "jeden súbor v server/connect/connectors/ podľa jej mailov z archívu (ako vinted.ts)" },
    ...(s.problemy ?? []),
  ],
});

/** A mailbox reached over IMAP and SMTP: the Gmail bridge's code with another server and an app password. */
const imap = (s: Omit<Zaklad, "skupina"> & Partial<Siet>): Siet => ({
  stav: "mozne", cesta: "oficialne", riziko: "T1", skupina: "mail",
  ...s,
  body: {
    text: ano(), formatovanie: ano("HTML mail"), subory: ano(), odpovede: ano(), historia: ano("celá schránka cez IMAP"),
    "nove-chaty": ano("nový mail"), upravy: neda(), mazanie: cast("do koša"), reakcie: neda(), precitane: neda(), pise: neda(), hovory: neda(),
    ...s.body,
  },
  problemy: [
    { co: "Most matrix-gmail pozná len Google (OAuth alebo heslo aplikácie Googlu).", kto: "my", riesenie: "všeobecné IMAP prihlásenie (server, meno, heslo aplikácie) v tom istom moste" },
    ...(s.problemy ?? []),
  ],
});

/** Through Weft Telefón (Android's notifications), when nothing better exists: like siete.ts's zTelefonu. */
const telefon = (s: Zaklad): Siet => ({
  stav: "mozne", cesta: "zariadenie", riziko: "T0", sluzby: ["matrix-spike-connect"],
  ...s,
  body: {
    text: cast("útržok z notifikácie"), odpovede: cast("cez tlačidlo Odpovedať, ak ho appka v notifikácii má"),
    historia: neda("notifikácia nesie len novú vec"), upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(),
    dorucene: neda(), pise: neda(), hovory: neda(), "nove-chaty": neda("len odpoveď na prijatú správu"),
    ...s.body,
  },
  problemy: [
    { co: "Weft Telefón ešte nebeží na skutočnom telefóne.", kto: "my", riesenie: "vybrať appku v Nastaveniach Weft Telefónu a doladiť, ako píše notifikácie" },
    ...(s.problemy ?? []),
  ],
});

export const PLATFORMY: Siet[] = [
  // ——— chats ———
  telefon({
    id: "kakaotalk", meno: "KakaoTalk", skupina: "chat", riziko: "T0",
    spojenie: "Cez notifikácie Weft Telefónu; most libhwang50/kakaobridge (od 11/2026, jeden autor) sa prihlási ako ďalšie zariadenie a účet môže stratiť.",
    oficialne: "bot API len pre partnerov a len skupiny; na osobné chaty nič",
    historia: "Žiadna: notifikácie nesú len nové správy.",
    preco: "Kórejský messenger; jeho pravidlá zakazujú programy, ktoré volajú protokol bez povolenia, a účet za to natrvalo obmedzia.",
  }),
  telefon({
    id: "zalo", meno: "Zalo", skupina: "chat",
    spojenie: "Cez notifikácie Weft Telefónu; neoficiálna knižnica zca-js a nový most kud3n013/mautrix-zalo (12/2026) predstierajú webového klienta a účet môžu stratiť.",
    oficialne: "Zalo OA a Bot API len pre oficiálne účty a boty",
    historia: "Žiadna.", preco: "Vietnamský messenger; osobný účet sa dá ovládať len simuláciou prehliadača, jeden poslucháč na účet.",
  }),
  telefon({
    id: "threema", meno: "Threema", skupina: "chat",
    spojenie: "Cez notifikácie Weft Telefónu; Threema Gateway posiela len z firemnej identity, nie z tvojej.",
    oficialne: "Threema Gateway (platené API pre firmy), na osobný účet nič",
    historia: "Server nič nedrží: správa sa po doručení zmaže, históriu má len telefón (vlastná záloha appky).",
    preco: "Švajčiarsky messenger bez telefónneho čísla, šifrovaný od konca po koniec; server po doručení nič nemá.",
  }),
  {
    id: "session", meno: "Session", skupina: "chat", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Sieť je otvorená: komunitná knižnica session.js prijíma aj posiela správy ako vlastný klient; hotový most do Matrixu nie je.", oficialne: "otvorená sieť; otvorené skupiny majú API (SOGS)",
    body: {}, historia: "Žiadna na serveri; účet obnoví len fráza na obnovu.",
    preco: "Účet je len pár kľúčov bez čísla a mailu; správy idú decentralizovanou sieťou uzlov, nie cez server.",
    problemy: [{ co: "Most ešte nie je.", kto: "my", riesenie: "napísať ho nad session.js, ak ho bude niekto potrebovať" }],
  },
  {
    id: "wire", meno: "Wire", skupina: "chat", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Oficiálne Wire Apps SDK: appka v tíme číta aj píše v konverzáciách, kam ju pridajú. Osobný účet by išiel len vlastným klientom (T3); most do Matrixu nie je.", oficialne: "bot API (roman) a API klienta, použitie s vlastným účtom sme v podmienkach neoverili",
    body: { sifrovanie: cast("MLS a Proteus, most by dešifroval u teba") }, historia: "Podľa API klienta.",
    preco: "Šifrovaný firemný messenger s otvoreným kódom; nový chat jeden na jedného potrebuje prijaté spojenie.", problemy: [],
  },
  sApi({
    id: "simplex", meno: "SimpleX Chat", skupina: "chat",
    spojenie: "Most tricked-dev/mautrix-simplex (bridgev2) ovláda oficiálnu appku simplex-chat cez jej WebSocket API ako tvoj profil.",
    oficialne: "WebSocket API oficiálneho klienta (simplex-chat)",
    body: { text: ano("cez most"), sifrovanie: ano("od konca po koniec až po appku u teba") },
    historia: "Správy sú len v miestnej databáze appky; most vidí, čo appka má.",
    preco: "Žiadne mená ani čísla: kontakt sa pridá odkazom na pozvánku a správy idú cez relé, ktoré nevedia, kto s kým píše.",
  }),
  {
    id: "briar", meno: "Briar", skupina: "chat", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Oficiálny briar-headless na serveri má REST API aj WebSocket. Je to ale nová identita, kontakty z telefónu si ju musia pridať.", oficialne: "briar-headless (REST a WebSocket)",
    body: {}, historia: "Len v zariadení.", preco: "Bez serverov, funguje aj bez internetu; obe zariadenia musia byť naraz dostupné (alebo Briar Mailbox).", problemy: [],
  },
  sApi({
    id: "deltachat", meno: "Delta Chat", skupina: "chat",
    spojenie: "Chat cez obyčajný mail: správy sú v tvojej IMAP schránke, šifrované OpenPGP; deltachat-rpc-server dá JSON-RPC pre boty a mosty.",
    oficialne: "otvorený kód, deltachat-rpc-server (JSON-RPC)",
    body: { text: ano("každá správa je mail"), historia: ano("celá v schránke"), sifrovanie: ano("OpenPGP (Autocrypt) medzi ľuďmi Delta Chatu") },
    historia: "Celá história je v mailovej schránke; Weft ju už má v archíve, ak je schránka pripojená, len zašifrovanú.",
    preco: "Doprava je mail: konverzácia je vlákno mailov, kľúče idú v hlavičkách Autocrypt. Weft by stačilo vedieť dešifrovať a zoskupiť.",
  }),
  sApi({
    id: "xmpp", meno: "XMPP (Jabber)", skupina: "otvorene",
    spojenie: "Otvorený federovaný protokol: most plauderparty/mautrix-xmpp sa prihlási tvojím účtom (skupiny, OMEMO, archív servera); je nový, tu ho nikto neskúšal.",
    most: "plauderparty/mautrix-xmpp", oficialne: "otvorený protokol (IETF a XSF)",
    body: { text: ano(), skupiny: ano("MUC"), sifrovanie: cast("OMEMO je voliteľné") },
    historia: "Podľa archívu servera (MAM), ak ho má.", preco: "Najstarší otvorený chat s vlastnými servermi; ľubovoľný klient sa pripojí tými istými údajmi.",
  }),
  telefon({
    id: "kik", meno: "Kik", skupina: "chat",
    spojenie: "Cez notifikácie Weft Telefónu; o API sme nič nenašli.", oficialne: "nevieme",
    historia: "Žiadna.", preco: "Appka MediaLab, ktorá prežila ohlásené zrušenie v roku 2019; v roku 2026 beží, stránka pre vývojárov už nie.",
  }),
  {
    id: "skype", meno: "Skype", skupina: "chat", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Skype skončil 5. 5. 2025; účty prešli do Teams Free.", oficialne: "žiadne, služba zanikla",
    body: {}, historia: "Export skončil: Microsoft údaje od 1. 4. 2026 maže. Čo sa stihlo stiahnuť, ide do archívu.",
    preco: "Zaniknutá sieť: ukážka, prečo história musí patriť človeku, nie sieti.", problemy: [],
  },
  {
    id: "qq", meno: "QQ", skupina: "chat", stav: "nie", cesta: "oficialne", riziko: "T1",
    spojenie: "Oficiálne len vlastný bot QQ, nie ty; osobný účet len cez spätne rozobraných klientov (T4) alebo notifikácie.", oficialne: "QQ Bot API pre boty",
    body: {}, historia: "Nie je cesta.", preco: "Čínsky messenger Tencentu; Tencent hromadne zamyká účty.", problemy: [],
  },
  sApi({
    id: "olvid", meno: "Olvid", skupina: "chat",
    spojenie: "Oficiálny démon Olvidu (gRPC) s vlastnou identitou: ľudia píšu jej, nie tej z tvojho telefónu.",
    oficialne: "Olvid bot daemon a Python klient",
    body: { sifrovanie: ano("od konca po koniec až po démona u teba") },
    historia: "Nevieme.", preco: "Francúzsky šifrovaný messenger bez adresára: identity sa overia osobne alebo pozvánkou.",
  }),
  // ——— social networks ———
  sApi({
    id: "mastodon", meno: "Mastodon (fediverse)", skupina: "socialne",
    spojenie: "Príspevky ide čítať vo Feede cez RSS profilu (https://<server>/@<meno>.rss); priame správy sú príspevky s viditeľnosťou „direct“ a vlastný token ich číta aj posiela.",
    oficialne: "REST API servera s tvojím tokenom (conversations, statuses), bez schvaľovania",
    body: { text: ano("cez API"), odpovede: ano("cez API"), skupiny: neda("správa je príspevok pre vybraných ľudí") },
    historia: "API vráti konverzácie; archív účtu dá tvoje príspevky (priame správy v ňom nie sú isté).",
    preco: "Federácia ActivityPub: správa je len príspevok viditeľný pre menovaných, nie šifrovaný chat; každý server má vlastné pravidlá.",
  }),
  {
    id: "reddit", meno: "Reddit", skupina: "socialne", stav: "mozne", cesta: "zariadenie", riziko: "T0",
    spojenie: "Len notifikácie appky cez Weft Telefón. Reddit Chat vnútri beží na Matrixe, ale cudzí klient s cookies je proti podmienkam (T4).",
    oficialne: "nič: RSS skončilo 13. 11. 2026, nové žiadosti o API 31. 10. 2026 a verejné API končí v marci 2027",
    body: { text: cast("útržok z notifikácie") }, historia: "Žiadna oficiálna.",
    preco: "Reddit zatvára všetko, čím sa dalo čítať zvonka, a necháva len vlastné appky.",
    problemy: [{ co: "Žiadne API ani RSS.", kto: "siet", riesenie: "notifikácie z telefónu" }],
  },
  telefon({
    id: "pinterest", meno: "Pinterest", skupina: "socialne",
    spojenie: "Správy len v appke, API v5 ich nemá; cez notifikácie Weft Telefónu.", oficialne: "API v5 len nástenky a piny",
    historia: "Žiadna.", preco: "Nástenky a piny; správa je hlavne zdieľaný pin.",
  }),
  {
    id: "tumblr", meno: "Tumblr", skupina: "socialne", stav: "vo-feede", cesta: "oficialne", riziko: "T1",
    spojenie: "Feed ho číta už dnes cez RSS blogu (https://<blog>.tumblr.com/rss); priame správy API nemá.",
    oficialne: "API v2 (blogy, príspevky), bez správ",
    body: { text: neda("správy len neoficiálne") }, historia: "RSS dá posledné príspevky.",
    preco: "Sieť blogov; správy sú mimo zverejneného API.", problemy: [],
  },
  {
    id: "facebook", meno: "Facebook (skupiny, stránky, Marketplace)", skupina: "socialne", stav: "mozne", cesta: "neoficialne", riziko: "T4",
    spojenie: "Správy Marketplace sú v Messengeri, ktorý Weft už má; či ich most mautrix-meta prenesie, sme neskúšali. Príspevky skupín a stránok bez API.",
    oficialne: "Messenger Platform len pre stránky firiem; osobný Facebook nemá API",
    body: {}, historia: "Stiahnutie údajov Facebooku obsahuje správy a Meta ho vie posielať sama každý deň na úložisko (napríklad Dropbox); importuje sa ako Messenger.",
    preco: "Meta je pod DMA, ale otvoriť musí len Messenger a WhatsApp, nie Facebook samotný.",
    problemy: [{ co: "Skupiny a stránky nemajú cestu bez rizika.", kto: "siet", riesenie: "notifikácie appky Facebook cez Weft Telefón" }],
  },
  sApi({
    id: "twitch", meno: "Twitch", skupina: "socialne",
    spojenie: "Šepot (whispers) cez Helix a EventSub s tvojím tokenom: prijímanie aj posielanie; chat kanálov cez IRC.",
    oficialne: "Twitch Helix API a EventSub (user:read:whispers, user:manage:whispers)",
    body: { text: ano("cez API"), skupiny: cast("chat kanála cez IRC") },
    historia: "Šepot len od pripojenia (API minulosť nedá).",
    preco: "Šepot má limity: 40 nových ľudí denne a overené číslo; chat kanála je verejný prúd, nie rozhovor.",
  }),
  telefon({ id: "lemon8", meno: "Lemon8", skupina: "socialne", spojenie: "Správy len v appke, žiadne API.", oficialne: "žiadne", historia: "Žiadna.", preco: "Lifestylová sesterská appka TikToku (ByteDance)." }),
  {
    id: "vk", meno: "VK", skupina: "socialne", stav: "nie", cesta: "nic", riziko: "T4",
    spojenie: "API správ je pre boty komunít; osobný token len prijíma a posielanie VK obmedzuje.", oficialne: "API pre komunity",
    body: {}, historia: "Nie je cesta.", preco: "Ruská sieť s vlastným API postaveným na botoch komunít.", problemy: [],
  },
  sApi({
    id: "nostr", meno: "Nostr", skupina: "otvorene", riziko: "T0",
    spojenie: "Otvorený protokol: priame správy NIP-17 na relé, čítané tvojím kľúčom; mostov je viac, žiaden sme neskúšali.",
    oficialne: "otvorený protokol (NIP), žiadna platforma",
    body: { sifrovanie: ano("NIP-17 skrýva aj odosielateľa a čas") },
    historia: "Udalosti sú na relé ako podpísaný JSON; vrátia ich tvojím kľúčom.",
    preco: "Kľúče namiesto účtov: nikto ťa nemôže zabanovať, relé môžu len odmietnuť udalosti.",
  }),
  {
    id: "farcaster", meno: "Farcaster", skupina: "socialne", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Priame správy (direct casts) ešte nie sú v protokole; klient Farcaster má API na posielanie s tvojím kľúčom, čítanie len z notifikácie.",
    oficialne: "Direct Cast API len na posielanie", body: {}, historia: "Nevieme.",
    preco: "Decentralizovaná sieť na „hub“ serveroch, ale správy zatiaľ beží firma za klientom Farcaster (predtým Warpcast).", problemy: [],
  },
  {
    id: "substack", meno: "Substack", skupina: "socialne", stav: "vo-feede", cesta: "oficialne", riziko: "T1",
    spojenie: "Feed ho číta už dnes cez RSS (https://<publikácia>.substack.com/feed); Chat a správy sú len v appke.",
    oficialne: "RSS publikácií; na správy nič",
    body: { text: neda("Chat a správy len v appke") }, historia: "RSS dá posledné články.",
    preco: "Newsletter je mail: odpoveď na newsletter príde autorovi do schránky; Chat je len v appke.", problemy: [],
  },
  telefon({
    id: "strava", meno: "Strava", skupina: "socialne", spojenie: "Správy len v mobilnej appke; API má aktivity, kluby a trasy.",
    oficialne: "Strava API bez správ (podmienky od 6/2026 držia dáta v API)", historia: "Hromadný export dá aktivity a komentáre, správy nie.",
    preco: "Sieť aktivít: rozhovor je hlavne kudos a komentár pod behom.",
  }),
  telefon({
    id: "spotify", meno: "Spotify (správy)", skupina: "socialne", spojenie: "Správy (od 8/2025) len v mobilnej appke; Web API ich nemá.",
    oficialne: "Web API bez správ", historia: "Stiahnutie údajov (JSON) má súbor so správami: dá sa importovať do archívu.",
    preco: "Správa je hlavne zdieľaná pieseň či podcast; skupiny do 10 priateľov.",
  }),
  {
    id: "quora", meno: "Quora", skupina: "socialne", stav: "mozne", cesta: "zariadenie", riziko: "T0",
    spojenie: "Súkromné správy len na webe a v appke, API ani export nie je; ostáva notifikácia cez Weft Telefón (neskúšané).", oficialne: "žiadne (Poe má API, ale je to iný produkt)",
    body: {}, historia: "Nie je cesta.", preco: "Verejné otázky a odpovede; správy sú vedľajšie.", problemy: [],
  },
  ...([
    ["medium", "Medium", "https://medium.com/feed/@<meno>", "API je zatvorené; RSS je jediná otvorená cesta a platené články v ňom nie sú celé."],
    ["letterboxd", "Letterboxd", "https://letterboxd.com/<meno>/rss/", "Denník filmov a zoznamy; plné API len na žiadosť."],
    ["github", "GitHub", "https://github.com/<meno>.atom", "Bez súkromných správ; notifikačný mail nesie text komentára a odpoveď mailom ho pridá do vlákna, API /notifications s osobným tokenom."],
    ["hacker-news", "Hacker News", "https://hnrss.org/threads?id=<meno>", "Všetko je verejné a bez prihlásenia (Firebase API, hnrss); súkromná schránka neexistuje."],
    ["product-hunt", "Product Hunt", "https://www.producthunt.com/feed", "Spustenia produktov a komentáre; GraphQL API s osobným tokenom na čítanie."],
    ["pixelfed", "Pixelfed", "https://<server>/users/<meno>.atom", "Fotky vo fediverse; priame správy má v API na čítanie aj písanie, konektor na ne ešte nie je."],
  ] as const).map(([id, meno, rss, preco]): Siet => ({
    id, meno, skupina: "socialne", stav: "vo-feede", cesta: "oficialne", riziko: "T0", preco,
    spojenie: `Feed ho číta už dnes: pridaj v Zdrojoch a filtroch ${rss}.`, oficialne: "RSS alebo Atom profilu", sluzby: ["matrix-spike-weft-api"],
    body: { text: id === "pixelfed" ? nie("správy má v API, konektor ešte nie je") : neda("príspevky, nie správy") }, historia: "Feed dá posledné príspevky zo zdroja.", problemy: [],
  })),
  ...([
    ["yubo", "Yubo", "Živé vysielania a chat pre tínedžerov; správy v appke sú moderované."],
    ["vero", "Vero", "Chronologický feed bez reklám s chatom v tej istej appke."],
  ] as const).map(([id, meno, preco]) => telefon({
    id, meno, skupina: "zabavne", preco, spojenie: "Správy len v appke; cez notifikácie Weft Telefónu.", oficialne: "žiadne", historia: "Žiadna.",
  })),
  {
    id: "lapse", meno: "Lapse", skupina: "zabavne", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Appka je len pre iPhone a Weft Telefón je na Androide.", oficialne: "žiadne", body: {}, historia: "Žiadna.",
    preco: "Fotky z „jednorazového fotoaparátu“, ktoré sa vyvolajú neskôr, len pre priateľov.", problemy: [],
  },
  {
    id: "ngl", meno: "NGL", skupina: "zabavne", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Anonymná schránka cez odkaz na Instagrame; odpovedá sa príspevkom, nie odosielateľovi.", oficialne: "žiadne",
    body: {}, historia: "Kópia údajov na požiadanie mailom.", preco: "Odosielateľ je skrytý, takže niet komu odpísať: rozhovor tu nevzniká.", problemy: [],
  },

  // ——— work ———
  sApi({
    id: "mattermost", meno: "Mattermost", skupina: "praca",
    spojenie: "Vlastný server firmy; osobný token volá REST API v4 ako ty. Komunitný most aiku/mautrix-mattermost je na bridgev2.",
    oficialne: "REST API v4 s osobným tokenom (zapína ho správca) alebo OAuth",
    body: { text: ano("cez API"), subory: ano("cez API"), skupiny: ano("kanály"), historia: ano("API stránkuje celú históriu") },
    historia: "API vráti celé kanály a DM od začiatku; správca vie exportovať všetko do JSONL (mmctl).",
    preco: "Self-hosted Slack: server patrí firme, takže prístup je oficiálny, len ho musí povoliť správca.",
    problemy: [{ co: "Osobné tokeny zapína správca servera.", kto: "siet", riesenie: "požiadať správcu; inak most s prihlásením ako webový klient" }],
  }),
  sApi({
    id: "rocketchat", meno: "Rocket.Chat", skupina: "praca",
    spojenie: "Osobný token (X-Auth-Token) na REST API; most do Matrixu nie je, Rocket.Chat má vlastnú federáciu cez Matrix.",
    oficialne: "REST API s osobným tokenom; odpoveď na notifikačný mail sa pošle späť do miestnosti (Email Direct Reply)",
    body: { text: ano("cez API"), odpovede: cast("aj mailom, ak to server zapne") },
    historia: "API vráti celé miestnosti; export len pre správcu.",
    preco: "Open-source chat firiem; od verzie 6 hovorí aj Matrixom, takže miestnosti môžu prísť rovno federáciou.",
    problemy: [{ co: "Žiadny most; federácia Matrixu je na serveri firmy vypnutá alebo zapnutá.", kto: "siet", riesenie: "ak je federácia zapnutá, pripojiť sa z Weftu ako Matrix; inak vlastný most na API" }],
  }),
  sApi({
    id: "webex", meno: "Webex", skupina: "praca",
    spojenie: "OAuth integrácia Cisca číta a píše správy ako ty (Messaging API).",
    oficialne: "Webex Messaging API s OAuth (osobný token z portálu platí 12 h, len na skúšku)",
    historia: "API stránkuje správy priestorov aj priamych chatov.", preco: "Cisco spája hovory, stretnutia a chat; v Európe skôr vo veľkých firmách.",
  }),
  sApi({
    id: "zoomchat", meno: "Zoom Team Chat", skupina: "praca",
    spojenie: "OAuth appka používateľa s rozsahmi chat_message; správca účtu určuje, čo smie.",
    oficialne: "Zoom Team Chat API (OAuth)",
    historia: "API vráti správy podľa nastavenia uchovávania účtu.",
    preco: "Chat je pridaný k stretnutiam Zoomu; správca firmy riadi uchovávanie aj rozsahy.",
    problemy: [{ co: "Na fóre hlásia chyby rozsahov pri čítaní správ.", kto: "siet", riesenie: "skúsiť na skutočnom účte, až ho niekto bude potrebovať" }],
  }),
  sApi({
    id: "basecamp", meno: "Basecamp", skupina: "praca",
    spojenie: "Basecamp 4 API s OAuth: Campfire (chat projektu) a komentáre správ.", oficialne: "Basecamp 4 API (OAuth 2.0)",
    body: { text: ano("cez API"), skupiny: ano("Campfire každého projektu") },
    historia: "API vráti Campfire a komentáre každého projektu, kde si členom.", preco: "Chat patrí projektu; súkromné správy sú Pings a API ich číta aj píše.",
  }),
  sApi({
    id: "lark", meno: "Lark / Feishu", skupina: "praca",
    spojenie: "Open Platform s tokenom používateľa (user_access_token) číta chaty, ktoré už vidíš.",
    oficialne: "Lark Open Platform (OAuth); Feishu pre Čínu je samostatná platforma",
    historia: "API stránkuje správy chatu podľa jeho id.", preco: "Firemný balík ByteDance (dokumenty, kalendár, schvaľovanie); Lark a Feishu sú dva oddelené svety.",
    problemy: [{ co: "Oprávnenia appky schvaľuje správca firmy.", kto: "siet", riesenie: "požiadať správcu" }],
  }),
  {
    id: "dingtalk", meno: "DingTalk", skupina: "praca", stav: "mozne", cesta: "zariadenie", riziko: "T0",
    spojenie: "API dá boty a dáta firmy, nie tvoje osobné chaty; ostávajú notifikácie cez Weft Telefón (neskúšané).", oficialne: "Open platform pre boty, čítanie osobných chatov nie je",
    body: {}, historia: "Nie je cesta.", preco: "Firemný messenger Alibaby postavený na botoch a „ding“ (naliehavé správy); hlavne Čína.",
    problemy: [{ co: "Osobné chaty nemajú API.", kto: "siet", riesenie: "notifikácie z telefónu; neoficiálny klient by riskoval účet" }],
  },
  {
    id: "workplace", meno: "Workplace (Meta)", skupina: "praca", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Služba skončila: od 1. 9. 2025 len na čítanie, od 1. 6. 2026 vypnutá.", oficialne: "žiadne, služba zanikla",
    body: {}, historia: "Stiahnutie dát išlo do 31. 5. 2026.", preco: "Meta zrušila svoj firemný Slack; náhrada podľa nej je Workvivo od Zoomu.", problemy: [],
  },
  sApi({
    id: "notion", meno: "Notion", skupina: "praca",
    spojenie: "Osobný token koná ako človek: API číta aj píše komentáre; zmienky chodia aj mailom.",
    oficialne: "Notion API: Read comments a Insert comments (vypnuté, kým ich integrácia nezapne)",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily Notionu sú v archíve; API vráti otvorené komentáre stránok.", preco: "Nie je to chat: rozhovor patrí stránke alebo bloku a končí vyriešením.",
  }),
  sApi({
    id: "linear", meno: "Linear", skupina: "praca",
    spojenie: "Osobný kľúč GraphQL API číta notifikácie a komentáre a píše ich ako ty.", oficialne: "GraphQL API s osobným kľúčom alebo OAuth",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily v archíve; API vráti celé issues s komentármi.", preco: "Issue tracker: rozhovor patrí úlohe, človek je len autor komentára.",
  }),
  sApi({
    id: "jira", meno: "Jira", skupina: "praca",
    spojenie: "API token človeka číta aj píše komentáre úloh. Notifikačný mail nesie text tiež, odpoveď mailom ide len tam, kde ju správca zapol.",
    oficialne: "REST API v3 s API tokenom alebo OAuth 2.0",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily v archíve; API vráti každú úlohu s komentármi.", preco: "Rozhovor patrí úlohe, nie človeku.",
  }),
  sApi({
    id: "asana", meno: "Asana", skupina: "praca",
    spojenie: "Osobný token číta aj píše komentáre úloh; odpoveď na notifikačný mail sa tiež stane komentárom.", oficialne: "Asana API (osobný token alebo OAuth, notifications:read)",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily v archíve; API vráti príbehy a komentáre úloh.", preco: "Úlohy a Inbox; notifikácie nie sú zoskupené do vlákien.",
  }),
  sApi({
    id: "trello", meno: "Trello", skupina: "praca",
    spojenie: "REST API s kľúčom a tokenom človeka číta aj píše komentáre kariet.", oficialne: "Trello REST API",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily v archíve; API vráti akcie kariet.", preco: "Nástenka a karty; komentáre patria karte.",
  }),
  sApi({
    id: "clickup", meno: "ClickUp", skupina: "praca",
    spojenie: "Jeden osobný token volá API ako ty: komentáre úloh aj Chat s kanálmi a priamymi správami.", oficialne: "ClickUp API s osobným tokenom",
    body: { text: ano("komentáre cez API"), historia: ano("cez API") },
    historia: "Maily v archíve; API vráti komentáre úloh a správy kanálov.", preco: "Všetko v jednom (úlohy, dokumenty, chat); chat má kanály aj priame správy.",
  }),
  zMailov({
    id: "upwork", meno: "Upwork", skupina: "praca", odpovedMailom: true,
    spojenie: "O správe príde mail (predvolene do 15 minút) a odpoveď na ten mail sa zapíše do miestnosti na Upworku. GraphQL API vie to isté, ale kľúč schvaľuje Upwork.",
    oficialne: "Upwork GraphQL API (OAuth 2.0, kľúč z API Center)",
    historia: "Maily v archíve; API vráti miestnosti zmlúv.", preco: "Správa patrí zmluve alebo ponuke, nie človeku; mimo platformy sa písať nesmie.",
  }),
  sApi({
    id: "fiverr", meno: "Fiverr", skupina: "praca", riziko: "T1",
    spojenie: "Oficiálny MCP server Fiverru (mcp.fiverr.com, prihlásenie človeka) vie vypísať schránku, prečítať rozhovor aj poslať správu.",
    oficialne: "oficiálny MCP server a REST API na žiadosť",
    historia: "Rozhovory cez MCP server; ako ďaleko do minulosti, nevieme.", preco: "Inbox patrí objednávke; neoficiálne nástroje padajú na ochrane Cloudflare.",
  }),
  sApi({
    id: "freelancer", meno: "Freelancer.com", skupina: "praca",
    spojenie: "OAuth cez ich portál pre vývojárov; správy dvoch ľudí v rámci projektu.", oficialne: "Freelancer API (OAuth)",
    historia: "API vráti vlákna aj staré správy.", preco: "Súťaže a ponuky na projekty; správy patria projektu.",
  }),

  // ——— matching: co-founders, jobs, dating, people ———
  zMailov({
    id: "cofounderslab", meno: "CoFoundersLab", skupina: "matching",
    spojenie: "O správe príde mail; či nesie celý text, sme neoverili. API nemá.", oficialne: "žiadne",
    historia: "Maily v archíve; GDPR kópia osobných údajov na požiadanie (správy v nej nie sú zaručené).",
    preco: "Odpoveď na mail sa podľa recenzie vracia ako nedoručená, preto sa odpisuje v službe.",
  }),
  zMailov({
    id: "wellfound", meno: "Wellfound (AngelList)", skupina: "matching",
    spojenie: "Po zhode príde mail obom stranám; či nesú celý text aj ďalšie správy, sme neoverili.", oficialne: "žiadne verejné API (len pre partnerov)",
    historia: "Maily v archíve.", preco: "Startupové pracovné ponuky; keď firma používa vlastný ATS, píše z neho, nie z Wellfoundu.",
  }),
  zMailov({
    id: "startupjobs", meno: "StartupJobs.cz", skupina: "matching",
    spojenie: "Odpovede firiem chodia mailom; API je len pre firmy (zoznam uchádzačov), nie pre uchádzača.", oficialne: "API len pre firmy",
    historia: "Maily v archíve.", preco: "Česká burza práce v startupoch; rozhovor ide mailom medzi firmou a uchádzačom.",
  }),
  zMailov({
    id: "profesia", meno: "Profesia.sk", skupina: "matching", odpovedMailom: true,
    spojenie: "Odpoveď zamestnávateľa ide predvolene mailom personalistu, takže je to obyčajný mail s človekom.", oficialne: "API len pre zamestnávateľov (export konaní, import ponúk)",
    historia: "Maily v archíve.", preco: "Slovenská burza práce: platforma len spojí, ďalej sa píše mailom.",
  }),
  zMailov({
    id: "indeed", meno: "Indeed", skupina: "matching", odpovedMailom: true,
    spojenie: "Správa od zamestnávateľa príde aj mailom z adresy @indeedemail.com a odpoveď na ňu sa mu doručí (podľa pomocníka).", oficialne: "API len pre partnerov ATS, bez správ",
    historia: "Maily v archíve.", preco: "Vlákno je jeden uchádzač a jedna ponuka; firma odpovedá zo skupinovej adresy.",
  }),
  {
    id: "glassdoor", meno: "Glassdoor", skupina: "matching", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Správy píšu len firmy (Candidate Messaging); súkromné správy ľudí nie sú.", oficialne: "žiadne", body: {},
    historia: "Nie je čo.", preco: "Recenzie firiem a platov; diskusie („bowls“) sú verejné príspevky, nie chaty.", problemy: [],
  },
  zMailov({
    id: "meetup", meno: "Meetup", skupina: "matching", odpovedMailom: true,
    spojenie: "Správa od člena príde z messages@meetup.com a odpoveď na ten mail sa zapíše do rozhovoru. GraphQL API dá skupiny a udalosti, správy nie.", oficialne: "Meetup GraphQL API (OAuth2), bez správ",
    historia: "Maily v archíve; staršie správy len na webe.", preco: "Skupiny podľa záujmov a stretnutia; rozhovor nie je jej hlavná vec, udalosť áno.",
  }),
  zMailov({
    id: "eventbrite", meno: "Eventbrite", skupina: "matching", odpovedMailom: true,
    spojenie: "Organizátor píše účastníkom mailom a odpoveď ide na jeho Reply-To: chat ku každej udalosti s lístkom.", oficialne: "API v3 pre organizátorov",
    historia: "Maily v archíve.", preco: "Lístky na udalosti; ľudia spolu nepíšu, len organizátor účastníkom.",
  }),
  zMailov({
    id: "couchsurfing", meno: "Couchsurfing", skupina: "matching",
    spojenie: "Upozornenia na chaty sa dajú zapnúť aj mailom; či nesú celý text, sme neoverili. Chaty sú v appke aj na webe.", oficialne: "žiadne",
    historia: "Export dá profil a fotky, správy nie.", preco: "Ubytovanie zadarmo a stretnutia; rozhovor sa začína na profile.",
  }),
  ...([
    ["tinder", "Tinder", "Chat sa otvorí len so zhodou (swipe); podmienky zakazujú boty, scrapery aj API bez písomného súhlasu."],
    ["bumble", "Bumble", "Prvá správa podľa pravidiel appky; podmienky zakazujú automatický prístup mimo zverejnených rozhraní."],
    ["hinge", "Hinge", "Sesterská appka Tinderu (Match Group); zakazuje aj automaticky generovaný obsah."],
    ["badoo", "Badoo", "Zoznamka Bumble Inc.; podmienky sa nám nepodarilo načítať."],
    ["grindr", "Grindr", "Podľa vzdialenosti; chat vidno len prihlásený a podmienky zakazujú nástroje tretích strán."],
    ["feeld", "Feeld", "Chaty len v appke; pravidlá zakazujú crawlery a spätné rozoberanie."],
  ] as const).map(([id, meno, preco]) => telefon({
    id, meno, skupina: "matching", preco,
    spojenie: "Len cez notifikácie Weft Telefónu: appka nemá API a podmienky zakazujú iných klientov.", oficialne: "žiadne",
    historia: "Žiadna; GDPR kópia na požiadanie (či obsahuje chaty, nie je isté).",
    problemy: [{ co: "Neoficiálny klient = zablokovaný účet.", kto: "siet", riesenie: "nič iné ako notifikácie; zoznamka si drží chaty v appke zámerne" }],
  })),

  // ——— school ———
  sApi({
    id: "google-classroom", meno: "Google Classroom", skupina: "skola",
    spojenie: "Classroom API s OAuth: oznamy, úlohy a tvoje odovzdania. Komentáre v API nie sú, ale prídu mailom a dá sa na ne odpovedať priamo z neho.", oficialne: "Google Classroom API (stačia rozsahy len na čítanie)",
    body: { text: cast("oznamy a úlohy"), "nove-chaty": neda() },
    historia: "API vráti celý stream triedy a úlohy.", preco: "Trieda ako nástenka učiteľa, nie chat; úlohy by išli do kalendára ako pri EduPage.",
    problemy: [{ co: "Škola (Workspace) môže appky tretích strán zakázať.", kto: "siet", riesenie: "požiadať správcu školy" }],
  }),
  sApi({
    id: "moodle", meno: "Moodle", skupina: "skola",
    spojenie: "Webové služby REST s tokenom používateľa, ak ich škola zapne; súkromné správy, skupiny a notifikácie.", oficialne: "Moodle web services (zapína správca stránky)",
    body: { text: cast("ak škola zapne webové služby"), odpovede: cast("súkromná správa cez webovú službu, odpoveď mailom len na fórum") },
    historia: "Podľa webových služieb školy.", preco: "Každá škola má vlastný Moodle a sama rozhodne, čo smie ísť von; na každej škole to môže byť inak.",
  }),
  {
    id: "bakalari", meno: "Bakaláři", skupina: "skola", stav: "mozne", cesta: "neoficialne", riziko: "T3",
    spojenie: "Komunitne zdokumentované REST API v3 (token), ktoré používa oficiálna appka; správy sú v Komens.", oficialne: "žiadne verejné, API slúži appke",
    body: {}, historia: "Komens cez API.", preco: "Český školský systém: známky, rozvrh a správy v jednom API, ako EduPage na Slovensku.",
    problemy: [{ co: "Neoficiálne API, podmienky školy a výrobcu sme neoverili.", kto: "my", riesenie: "most ako matrix-edupage, keď bude používateľ z českej školy" }],
  },
  zMailov({
    id: "edookit", meno: "Edookit", skupina: "skola",
    spojenie: "Upozornenia mailom, ak ich škola zapne; čo v nich naozaj je, sme neoverili.", oficialne: "žiadne",
    historia: "Maily v archíve.", preco: "Česká školská appka s jedným prihlásením pre všetky deti (Plus4U); vlastné API nemá.",
  }),
  sApi({
    id: "teams-edu", meno: "Teams pre školy (úlohy)", skupina: "skola",
    spojenie: "Microsoft Graph EduAssignments.ReadBasic: žiak vidí svoje úlohy; chaty Teams už nesie most matrix-microsoft.", oficialne: "Microsoft Graph Education API",
    sluzby: ["matrix-spike-microsoft"], body: { text: cast("úlohy, nie chat") },
    historia: "Úlohy každej triedy cez Graph.", preco: "Úlohy sú položky triedy s termínom a hodnotením; patria do kalendára ako Testy z EduPage.",
    problemy: [{ co: "Most Microsoftu úlohy zatiaľ nečíta.", kto: "my", riesenie: "pridať čítanie úloh do matrix-microsoft a dať ich do kalendára" }],
  }),

  // ——— games ———
  telefon({
    id: "steam", meno: "Steam", skupina: "hry", most: "jasonlaguidice/matrix-steam-bridge",
    spojenie: "Cez notifikácie Weft Telefónu; Steam Web API chat nemá. Udržiavaný most existuje, ale podmienky zakazujú napodobňovať protokol Valve, takže riskuje účet (T4).", oficialne: "žiadne pre chat",
    historia: "Žiadna; súkromný panel Valve dá dáta v HTML, správy v ňom nie sú isté.", preco: "Chat priateľov a skupín v klientovi Steamu; otvorené knižnice (node-steam-user) protokol vedia, ale účet riskujú.",
  }),
  telefon({
    id: "xbox", meno: "Xbox", skupina: "hry", most: "312-dev/matrix-xbox-bridge",
    spojenie: "Cez notifikácie appky Xbox; REST Xbox Live má inbox, ale len pre programy vývojárov. Neoficiálny most je od augusta 2026, mladý a riskuje účet (T4).", oficialne: "Xbox Live REST pre vývojárov hier",
    historia: "Žiadna.", preco: "Správy a party chat konzoly; oficiálne cesty patria hrám, nie človeku.",
  }),
  telefon({
    id: "playstation", meno: "PlayStation", skupina: "hry",
    spojenie: "Cez notifikácie appky PlayStation; neoficiálna knižnica psnawp vie správy čítať aj posielať, ale riskuje účet (T4).", oficialne: "žiadne",
    historia: "Žiadna.", preco: "Správy na konzole, v appke aj na webe; v Británii a Írsku od 2026 s overením veku.",
  }),
  telefon({
    id: "epic", meno: "Epic Games", skupina: "hry",
    spojenie: "Cez notifikácie; API priateľov (EOS) vráti len priateľov, správy nie.", oficialne: "Epic Online Services, bez správ",
    historia: "Žiadna.", preco: "Správy a skupiny sa synchronizujú medzi Fortnite, launcherom a obchodom.",
  }),
  telefon({
    id: "battlenet", meno: "Battle.net", skupina: "hry",
    spojenie: "Cez notifikácie appky Battle.net pre Android; API Blizzardu dáva údaje o hrách, nie chat.", oficialne: "Blizzard API, bez správ",
    historia: "Žiadna.", preco: "Priatelia a skupiny majú chat aj mimo hier; šepot vo WoW ide cez ten istý účet.",
  }),
  telefon({
    id: "roblox", meno: "Roblox", skupina: "hry",
    spojenie: "Cez notifikácie: karta Chat hlási správy priateľov na mobil; API na správy nie je.", oficialne: "žiadne",
    historia: "Žiadna.", preco: "S priateľmi sa píše v karte Chat, vyžaduje overený vek; chat v hrách ostáva v hrách.",
  }),
  ...([
    ["nintendo", "Nintendo Switch", "GameChat je hlas a video na konzole; napísaný text konzola prečíta nahlas, textové správy nie sú."],
  ] as const).map(([id, meno, preco]): Siet => ({
    id, meno, skupina: "hry", stav: "nie", cesta: "nic", riziko: "T4", preco,
    spojenie: "Žiadna cesta: správy sú len vo vnútri konzoly či hry.", oficialne: "žiadne", body: {}, historia: "Žiadna.", problemy: [],
  })),

  // ——— mail ———
  imap({
    id: "proton", meno: "Proton Mail", stav: "mozne", riziko: "T1",
    spojenie: "Proton Bridge dešifruje poštu v tvojom počítači a dá ju ako IMAP a SMTP; Bridge musí bežať (na serveri Weftu).",
    oficialne: "Proton Bridge, len platené plány", historia: "Celá schránka cez IMAP Bridge.",
    preco: "Šifrovaný mail od konca po koniec: server Protonu ho nevie prečítať, preto treba Bridge, ktorý ho dešifruje u teba.",
    problemy: [{ co: "Bezplatný plán IMAP nemá.", kto: "siet", riesenie: "platený plán; inak len appka Protonu" }],
  }),
  imap({ id: "icloud", meno: "iCloud Mail", spojenie: "IMAP imap.mail.me.com s heslom pre appku (dvojfaktorové overenie je podmienka).", oficialne: "IMAP a SMTP s heslom pre appku", historia: "Celá schránka cez IMAP.", preco: "Apple nemá API na mail, len IMAP; aliasy Skryť môj e-mail prídu ako ďalšie adresy." }),
  imap({ id: "yahoo", meno: "Yahoo Mail", spojenie: "IMAP s heslom pre appku alebo OAuth2.", oficialne: "IMAP a SMTP (heslo pre appku, OAuth2)", historia: "Celá schránka cez IMAP.", preco: "Bežný IMAP; nové klienty sa prihlasujú cez OAuth2." }),
  imap({ id: "seznam", meno: "Seznam.cz", spojenie: "IMAP imap.seznam.cz je zapnutý vždy (vypnúť sa nedá), pri dvojfaktore heslo pre appku.", oficialne: "IMAP a SMTP", historia: "Celá schránka cez IMAP.", preco: "Český portál; tie isté servery slúžia aj email.cz." }),
  imap({ id: "azet-centrum", meno: "Azet.sk a Centrum.sk", spojenie: "IMAP imap.azet.sk a imap.centrum.sk (aj atlas.sk, pobox.sk) s celou adresou ako menom.", oficialne: "IMAP a SMTP", historia: "Celá schránka cez IMAP.", preco: "Slovenské portály; nepoužívaný účet môžu po rokoch zrušiť." }),
  imap({ id: "fastmail", meno: "Fastmail", spojenie: "JMAP (JSON cez HTTP) s API tokenom alebo IMAP s heslom pre appku; plán Basic ani jedno nemá.", oficialne: "JMAP a IMAP, platené plány", historia: "Celá schránka cez JMAP alebo IMAP.", preco: "JMAP je nástupca IMAPu pre appky: jeden token, zmeny prídu hneď." }),
  imap({ id: "zoho", meno: "Zoho Mail", spojenie: "IMAP imap.zoho.com (zapína sa pre účet), pri dvojfaktore heslo pre appku; aj REST API s OAuth.", oficialne: "IMAP, SMTP a Zoho Mail API", historia: "Celá schránka cez IMAP.", preco: "Súčasť balíka Zoho; neobvyklý IMAP vie prístup na čas zamknúť." }),
  {
    id: "tuta", meno: "Tuta (Tutanota)", skupina: "mail", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "IMAP ani API nemá: podľa Tuty by IMAP rozbil šifrovanie. Neoficiálne SDK v Ruste vie čítať aj posielať, je však úplne nové a Tuta ho nepodporuje.", oficialne: "žiadne, len ich appky",
    body: {}, historia: "Len v ich appke.", preco: "Mail sa dešifruje len v appkách Tuty.",
    problemy: [{ co: "Žiadny prístup pre iné programy.", kto: "siet", riesenie: "nič; preposielanie do inej schránky" }],
  },

  // ——— shops and delivery: Weft already has Vinted, Packeta and Objednávky (siete.ts) ———
  ...([
    ["slovenska-posta", "Slovenská pošta", "Verejné API nie je, len formulár na posta.sk a appka.", "Mail či SMS nesie podacie číslo; appka hlási zmenu stavu, uloženie a BalíkoBOX."],
    ["dpd", "DPD", "Nástroje pre vývojárov len pre zmluvné e-shopy.", "Mail alebo SMS s číslom balíka a odkazom na presmerovanie doručenia."],
    ["gls", "GLS", "Track and trace API len pre firemných zákazníkov cez obchodníka.", "Verejná stránka sledovania stačí s číslom balíka; maily o stave sme nenašli opísané."],
    ["dhl", "DHL", "Unified Tracking API zadarmo (250 dotazov denne), kľúč môže chcieť meno firmy.", "Jediný kuriér s bezplatným API len podľa čísla zásielky."],
    ["ups", "UPS", "Tracking API po prihlásení do UPS a registrácii appky (OAuth).", "API ide len s účtom UPS; inak mail."],
    ["fedex", "FedEx", "Track API na developer portáli, stačí číslo zásielky; čo je zadarmo, nepíšu.", "API ide s registráciou; inak mail."],
    ["inpost", "InPost", "ShipX API len cez účet obchodníka.", "Na Slovensku podľa poľského článku (10/2026) chodí cez výdajné miesta Packety; neoverené."],
      ] as const).map(([id, meno, oficialne, preco]) => zMailov({
    id, meno, skupina: "nakupy", oficialne, preco,
    spojenie: "Stav balíka z mailu či SMS kuriéra, zložený do karty zásielky ako pri SPS v Objednávkach (track.ts); kuriér sa nikdy nepýta.",
    historia: "Každý jeho mail v archíve.",
  })),
  ...([
    ["17track", "17TRACK", "API s kľúčom, podľa ich stránky 3 500+ kuriérov; či ho má aj plán zadarmo (50 zásielok mesačne), sme neoverili."],
    ["aftership", "AfterShip", "Tracking API s kľúčom; plán zadarmo podľa všetkého bez API, Pro okolo 99–119 USD mesačne."],
  ] as const).map(([id, meno, oficialne]): Siet => ({
    id, meno, skupina: "nakupy", stav: "mozne", cesta: "oficialne", riziko: "T1", oficialne,
    spojenie: "Agregátor: podľa čísla zásielky sa pýta kuriérov za nás. Pomohol by tam, kde kuriér mail neposiela; platený.",
    body: { text: neda("len stav zásielky") }, historia: "Len zásielky, ktoré mu dáme.",
    preco: "Nečíta maily, pýta sa kuriérov; slovenských kuriérov v ich zozname sme neoverili.", problemy: [],
  })),
  ...([
    ["amazon", "Amazon", "Pre kupujúceho API nie je (SP-API je pre predajcov).", "Správy s predajcom sú v Message Center, predajcovi chodia aj mailom z adresy @marketplace.amazon.com; či kupujúci smie odpovedať mailom, sme neoverili."],
    ["temu", "Temu", "Pre kupujúceho API nie je.", "Okrem mailov je len appka; export údajov vraj príde mailom ako zip (neoverené)."],
    ["shein", "Shein", "Pre kupujúceho API nie je.", "Overená je len žiadosť o údaje cez Privacy Center s overením mailom."],
    ["alza", "Alza.sk", "Pre zákazníka API nie je.", "Stránky pomoci aj ochrany údajov odmietli prieskum (403); ostávajú maily objednávok."],
    ["notino", "Notino.sk", "Pre zákazníka API nie je.", "notino.sk odmietol každé čítanie (403); ostávajú maily objednávok."],
    ["mall", "Mall.sk", "API by bolo cez Allegro (len pre firmy).", "mall.sk presmeruje na obchod MALLShop-sk na Allegre."],
  ] as const).map(([id, meno, oficialne, preco]) => zMailov({
    id, meno, skupina: "nakupy", oficialne, preco,
    spojenie: "Objednávky (siete.ts) ju môžu chytiť už dnes, ak predmet mailu nesie číslo objednávky a stav; pre ňu to nikto neskúsil.",
    historia: "Každý jej mail v archíve; export údajov na požiadanie.",
  })),
  sApi({
    id: "ebay", meno: "eBay", skupina: "nakupy",
    spojenie: "Oficiálne Message API číta rozhovory aj posiela správy tvojím menom, aj za kupujúceho; objednávky z mailov.",
    oficialne: "Message API (scope commerce.message), treba vývojársky účet eBay",
    body: { text: ano(), subory: ano("najviac 5 príloh na správu"), "nove-chaty": ano("podľa mena používateľa"), historia: ano("rozhovory po stranách") },
    historia: "Rozhovory cez Message API, maily objednávok v archíve.", preco: "Bazár s vlastnou schránkou; na jeho maily sa dá aj odpovedať, takže bez API ide aspoň mail.",
  }),
  sApi({
    id: "allegro", meno: "Allegro.sk", skupina: "nakupy",
    spojenie: "Oficiálne API má Centrum správ (čítať aj písať); či ho pustí aj kupujúcemu, sme neoverili. Objednávky z mailov.",
    oficialne: "REST API so scope allegro:api:messaging, treba registrovať appku",
    body: { text: ano(), subory: ano(), historia: ano("vlákna po stranách") },
    historia: "Vlákna cez API, maily objednávok v archíve.", preco: "Správy s predajcom sú v Centre správ Allegra; návod ho opisuje pre predajcu.",
  }),
  {
    id: "123kurier", meno: "123kuriér", skupina: "nakupy", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Doručovanie na Slovensku pozastavil 23. 11. 2023 a jeho doména neodpovedá.", oficialne: "nič", body: {}, historia: "Staré maily v archíve.",
    preco: "Dnes nedoručuje.", problemy: [],
  },
  zMailov({
    id: "bazos", meno: "Bazoš.sk", skupina: "nakupy", odpovedMailom: true,
    oficialne: "API nie je; import inzerátov len pre realitky a priame použitie chce súhlas Bazošu",
    spojenie: "Záujemca píše predajcovi mailom alebo volá na číslo z inzerátu, takže rozhovor je obyčajný mail v Gmaile či Outlooku, ktorý Weft už má.",
    historia: "Maily v archíve; inzeráty Bazoš maže po 6 mesiacoch.",
    preco: "Bazoš nemá vlastný chat ani objednávky: je to len nástenka s kontaktom.",
    problemy: [{ co: "Či chodia ponuky cez formulár Bazošu ako mail s odpoveďou na záujemcu, sme neskúšali.", kto: "my", riesenie: "pozrieť jeden mail z Bazošu v archíve" }],
  }),
  {
    id: "facebook-marketplace", meno: "Facebook Marketplace", skupina: "nakupy", stav: "mozne", cesta: "neoficialne", riziko: "T4", most: "mautrix/meta",
    spojenie: "Rozhovory s predajcom sú v Messengeri, ktorý Weft už má cez mautrix-meta; či ich most prenesie, sme neskúšali.",
    oficialne: "Messenger Platform len pre stránky firiem",
    body: {}, historia: "Ako Messenger: stiahnutie údajov Facebooku.",
    preco: "Marketplace nie je samostatná sieť, ale vlákna Messengera; podmienky Meta zakazujú automatický prístup.", problemy: [],
  },
  ...([
    ["wolt", "Wolt", "Order API len pre pokladne partnerov.", "Chat s kuriérom v appke až keď objednávku vyzdvihne; od 2022 patrí DoorDashu.", "Kópia údajov na požiadanie (appka alebo mail)."],
    ["bolt-food", "Bolt Food", "Food a Stores API len pre partnerov.", "Chat s kuriérom v appke; chaty drží 30 dní.", "Export ako ZIP (CSV, JSON, PDF): objednávky, chaty s kuriérom, hovory."],
    ["bolt", "Bolt (jazdy)", "API len pre Food, Stores a Fleet partnerov.", "Chat s vodičom v appke, Bolt ho drží 3 mesiace po jazde; účtenka mailom.", "Kópia údajov cez podporu v appke alebo formulár."],
    ["uber", "Uber a Uber Eats", "Riders a Eats API len so schválením Uberu.", "Chat s vodičom v appke bez čísel; účtenka mailom.", "myprivacy.uber.com do 24 h: časy, miesta, vzdialenosti, bez cien a správ."],
  ] as const).map(([id, meno, oficialne, preco, historia]) => zMailov({ id, meno, skupina: "nakupy", oficialne, preco, historia,
    spojenie: "Účtenka a stav objednávky z mailov; chat s kuriérom či vodičom ostáva v appke (notifikácie cez Weft Telefón).",
  })),
  {
    id: "foodora", meno: "Foodora", skupina: "nakupy", stav: "nie", cesta: "nic", riziko: "T0",
    spojenie: "Zo Slovenska odišla 4. 4. 2024.", oficialne: "nič pre nás", body: {}, historia: "Staré maily v archíve.",
    preco: "Na Slovensku nefunguje.", problemy: [],
  },
  zMailov({
    id: "airbnb", meno: "Airbnb", skupina: "nakupy", odpovedMailom: true,
    oficialne: "API len pre partnerov (organizácia, NDA, bezpečnostná previerka)",
    spojenie: "Správa príde mailom celá a jej Reply-To je adresa rozhovoru (@reply.airbnb.com), takže odpoveď môže ísť mailom ako pri Co-Founder Matching.",
    historia: "Každý jej mail v archíve.", preco: "Rozhovor hosťa s hostiteľom; mail je doložený z mailov hostiteľa, odoslanie sme neskúšali.",
  }),
  zMailov({
    id: "booking", meno: "Booking.com", skupina: "nakupy", odpovedMailom: true,
    oficialne: "Messaging API len pre affiliate a connectivity partnerov",
    spojenie: "Každá rezervácia má mailový alias (@property.booking.com): správa ubytovania príde z neho a odpoveď naň mu ju prepošle.",
    historia: "Každý jej mail v archíve.", preco: "Chat s ubytovaním je v appke aj v maile, prílohy do 15 MB.",
  }),
  ...([
    ["ryanair", "Ryanair", "API nie je.", "Rozhovor neexistuje, len oznámenia: zmena letu mailom, push alebo SMS."],
    ["wizz-air", "Wizz Air", "API nie je.", "Oznámenia o meškaní nad 5 hodín mailom kontaktu rezervácie; raz rozoslal falošné meškania."],
  ] as const).map(([id, meno, oficialne, preco]) => zMailov({ id, meno, skupina: "nakupy", oficialne, preco,
    spojenie: "Rezervácia a jej zmeny z mailov, jeden chat na rezerváciu či let ako zásielka.",
    historia: "Každý jej mail v archíve.",
  })),
  telefon({
    id: "revolut", meno: "Revolut", skupina: "nakupy",
    spojenie: "Platby cez notifikácie Weft Telefónu; Open Banking API je len pre licencované firmy (TPP s certifikátom eIDAS).",
    oficialne: "Open Banking API len pre regulované firmy", historia: "Výpis v appke (CSV, PDF), neoverené.",
    preco: "Banka: rozhovor nie je, len platby s poznámkou.",
  }),
];
