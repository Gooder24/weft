// The hand-written half of weft.dvoriste.xyz: every network against one checklist, Weft's own protocol on top and the
// market around it. Change it here, then `tools/prehlad/deploy.sh`. The live half (logins, services, Beeper's status,
// bridge roadmaps, market news) comes from zber.ts. A cell left out means „nevieme“: nobody has tried it here.
import { BANY } from "./bany.ts";
import { dalsie, METODY, metodaPreSiet, mostZaznamu, webZaznamu } from "./metody.ts";
import { PLATFORMY } from "./platformy.ts";
import { tosPreSiet } from "./tos.ts";
import type { Bod, BodId, Ciele, Hrac, Katalog, Odpoved, Protokol, Siet } from "./typy.ts";
import { WEBY } from "./weby.ts";
import O_SEBE from "./znacky/o-sebe.json";

const ano = (pozn?: string): Odpoved => ({ h: "ano", pozn });
const cast = (pozn: string): Odpoved => ({ h: "ciastocne", pozn });
const nie = (pozn?: string): Odpoved => ({ h: "nie", pozn });
const neda = (pozn?: string): Odpoved => ({ h: "neda-sa", pozn });

export const BODY: Bod[] = [
  { id: "text", meno: "Text", skupina: "spravy" },
  { id: "formatovanie", meno: "Formátovanie", skupina: "spravy" },
  { id: "subory", meno: "Fotky a súbory", skupina: "spravy" },
  { id: "hlasovky", meno: "Hlasovky", skupina: "spravy" },
  { id: "odpovede", meno: "Odpoveď na správu", skupina: "spravy" },
  { id: "upravy", meno: "Úprava", skupina: "spravy" },
  { id: "mazanie", meno: "Zmazanie", skupina: "spravy" },
  { id: "reakcie", meno: "Reakcie", skupina: "spravy" },
  { id: "ankety", meno: "Ankety", skupina: "spravy" },
  { id: "poloha", meno: "Poloha", skupina: "spravy" },
  { id: "precitane", meno: "Prečítané", skupina: "ludia" },
  { id: "dorucene", meno: "Doručené", skupina: "ludia" },
  { id: "pise", meno: "Píše…", skupina: "ludia" },
  { id: "profil", meno: "Profil človeka", skupina: "ludia" },
  { id: "skupiny", meno: "Skupiny", skupina: "ludia" },
  { id: "nove-chaty", meno: "Nový chat z Weftu", skupina: "spojenie" },
  { id: "historia", meno: "Stará história", skupina: "spojenie" },
  { id: "hovory", meno: "Hovory", skupina: "spojenie" },
  { id: "terminy", meno: "Kalendár", skupina: "spojenie" },
  { id: "sifrovanie", meno: "Šifrovanie", skupina: "spojenie" },
];

const vsetko = (o: Odpoved): Record<BodId, Odpoved> =>
  Object.fromEntries(BODY.map((b) => [b.id, o])) as Record<BodId, Odpoved>;

export const PROTOKOL: Protokol = {
  veta:
    "Weft hovorí Matrixom (otvorený protokol, každú vec opisuje udalosť) s vlastnými rozšíreniami sk.karchi.*. Každá sieť sa do neho prekladá; čo sieť nevie, Weft nevymýšľa, ale povie to pri správe. Cieľ: na každom riadku najlepšia odpoveď, akú má niektorá sieť, plus to, čo nemá žiadna.",
  body: {
    ...vsetko(ano()),
    formatovanie: ano("Markdown aj HTML; sieť bez formátovania dostane čistý text"),
    subory: ano("do 25 MB, fotky a videá v prehliadači so zväčšením; súbory aj v zariadení offline"),
    ankety: ano("MSC3381; ankety Discordu a WhatsAppu s hlasmi"),
    poloha: ano("m.location aj živá poloha (MSC3489) zo všetkých sietí na jednej mape"),
    precitane: ano("tváre ľudí pri poslednej správe, ktorú prečítali; reakcia sa ráta ako prečítanie"),
    dorucene: ano("päť stupňov: na ceste, na serveri, sieť prevzala, doručené do zariadenia, prečítané"),
    pise: ano("odchádza ako na Beeperi; jediná bežiaca animácia Weftu"),
    profil: ano("jeden človek naprieč sieťami: všetky fotky, bio, statusy, mapa ľudí"),
    "nove-chaty": ano("Ctrl+N: siete hore, ľudia zo všetkých sietí, hľadanie mimo kontaktov"),
    historia: ano("archív (exporty, staré maily, celé chaty) v zariadení aj offline; patrí človeku, nie sieti"),
    hovory: cast("dnes okno siete (Messenger, Instagram, Teams); vlastné hovory v HOVORY-PLAN.md"),
    terminy: ano("termín v správe ponúkne „Pridať do kalendára“ a rozozná videohovor, hovor a osobne; kalendár spája rozvrh, udalosti, odbery .ics a rezervácie"),
    sifrovanie: ano("Matrix šifruje (Megolm); Priamo je šifrované od konca po koniec. Most správu musí prečítať, preto beží u človeka, nie u nás"),
  },
  navyse: [
    { meno: "Okná na čítanie", popis: "správy neprídu kedykoľvek, ale v 1 až 8 oknách denne; Práca a „Na chvíľu“ sú jediné výnimky. Pozornosť riadi človek, nie sieť." },
    { meno: "Jeden človek, nie päť chatov", popis: "zlúčené chaty, spoločná farba a profil, mapa ľudí; odpoveď ide tou sieťou, ktorú si vybral, inak tou, ktorou písal on." },
    { meno: "História patrí tebe", popis: "archív, exporty, kópia v zariadení; keď most padne alebo sieť zanikne, správy ostanú." },
    { meno: "Kalendár a rezervácie (ako cal.com)", popis: "odkaz ukáže len časy, keď máš v celom kalendári voľno; kto si čas vyberie, čaká na tvoje Potvrdiť, kým to pri odkaze nevypneš (potom sa zapíše hneď). Pri videohovore vie Weft vytvoriť Teams stretnutie a dať jeho odkaz do udalosti. Čo ešte chýba, je v Cieli." },
    { meno: "Inbox zero", popis: "Odložiť s konceptom, Maily po odosielateľoch, Nechcem (odhlási), zásielky ako stav, nie ako správy." },
    { meno: "Agenti ako ľudia v tíme", popis: "`weft` dáva agentom čítanie, hľadanie a koncepty; koncept od agenta čaká na teba, nikdy neodíde sám." },
    { meno: "Skupina pre človeka bez účtu", popis: "kópia skupiny na sieť, ktorú ten človek má, s menami autorov a jeho odpoveďami späť." },
  ],
  buducnost: [
    { meno: "Kto napísal", popis: "každá správa ponesie, či ju napísal človek, jeho agent, alebo rozhranie za neho (diktát, okuliare, mozog). Sieť to dnes nerozlišuje, Weft áno." },
    { meno: "Rozpočet pozornosti", popis: "čím priamejšie rozhranie (hodinky, okuliare, implantát), tým dôležitejší filter: správa rovno do hlavy bez okna na čítanie je horšia ako dnešná notifikácia. Okná, priority a Práca sú jadro, nie doplnok." },
    { meno: "Úmysel pred odoslaním", popis: "pri rozhraní, ktoré číta myšlienku, sa odosiela až potvrdený úmysel; koncept je predvolený stav, odoslanie výnimka (ako dnes koncept od agenta)." },
    { meno: "Súhlas a čítanie", popis: "prečítané, poloha a „píše…“ sú dnes prepínače siete; pri neurálnom rozhraní musia byť súhlasom človeka zvlášť pre každého." },
    { meno: "Agent hovorí s agentom", popis: "keď si dva agenty dohadujú termín, Weft im dá vlastný kanál (rezervácie, kalendár) a človeku ukáže len výsledok." },
    { meno: "Otvorený protokol pod tým", popis: "rozhranie sa zmení, Matrix ostane: identita, šifrovanie a história nesmú patriť rozhraniu ani sieti." },
  ],
};

// Phone networks: Weft Telefón reads their notifications (Android's MessagingStyle) and answers through its Reply.
const zTelefonu = (s: Pick<Siet, "id" | "meno" | "skupina" | "preco"> & Partial<Siet>): Siet => ({
  stav: "cez-telefon",
  cesta: "zariadenie",
  spojenie: "Weft Telefón číta notifikácie appky v Androide: jeden chat na človeka, odpoveď cez tlačidlo Odpovedať.",
  oficialne: "žiadne API na správy",
  riziko: "T0",
  sluzby: ["matrix-spike-connect"],
  historia: "Žiadna: notifikácia nesie len novú správu. Starú históriu dá len export siete, ak ho má.",
  ...s,
  body: {
    text: cast("útržok z notifikácie"),
    subory: neda("notifikácia nesie len text, nie súbor"),
    odpovede: cast("cez tlačidlo Odpovedať, kým je notifikácia v telefóne"),
    profil: cast("obrázok z notifikácie"),
    skupiny: cast("skupina, ak ju appka v notifikácii pomenuje"),
    historia: neda(),
    precitane: neda(),
    dorucene: neda(),
    pise: neda(),
    upravy: neda(),
    mazanie: neda(),
    reakcie: neda(),
    hovory: neda(),
    sifrovanie: neda("nič neprechádza sieťou mimo telefónu"),
    "nove-chaty": neda("len odpoveď na prijatú správu"),
    ...s.body,
  },
  problemy: [
    { co: "Nikto ešte nevidel, ako appka píše notifikácie na skutočnom telefóne.", kto: "my", riesenie: "nainštalovať Weft Telefón a doladiť server/connect/connectors/phone.ts podľa skutočných notifikácií" },
    ...(s.problemy ?? []),
  ],
  overene: ["zabavne-siete-z-telefonu", ...(s.overene ?? [])],
});

export const SIETE: Siet[] = [
  // ——— in Weft today ———
  {
    id: "whatsapp", meno: "WhatsApp", skupina: "chat", stav: "vo-wefte", cesta: "neoficialne", riziko: "T2",
    spojenie: "mautrix-whatsapp ako prepojené zariadenie (ako WhatsApp Web), vlastné záplaty na profil a statusy.",
    oficialne: "DMA: chaty tretích strán v EÚ (jeden na jedného od 11/2025, skupiny do 20 ľudí od 4. 12. 2026), zmluva s Metou a šifrovanie ako Signal; Business API len pre firmy",
    most: "mautrix/whatsapp", beeper: "WhatsApp", sluzby: ["matrix-spike-whatsapp", "matrix-spike-whatsapp-guests"],
    body: {
      text: ano(), formatovanie: ano(), subory: ano(), hlasovky: ano(), odpovede: ano(), upravy: ano(), mazanie: ano(),
      reakcie: ano(), ankety: ano("aj hlasy"), poloha: cast("poloha áno; živá poloha len ako oznam, beží len v appke"),
      precitane: ano(), dorucene: ano("len chaty jeden na jedného"), pise: ano(), profil: ano("„about“ a statusy z posledného dňa (vlastná záplata)"),
      skupiny: ano("aj nová skupina z Weftu"), "nove-chaty": ano("podľa čísla, 0900… ako +421"),
      historia: cast("pri prepojení telefón pošle posledných 50 správ na chat; viac len export chatu"),
      hovory: nie("most ukáže len oznam o hovore"), terminy: ano("termín v správe → „Pridať do kalendára“ aj so spôsobom; v skupine, kde je okrem teba najviac 8 ľudí"), sifrovanie: cast("šifrované až po most; most dešifruje na tvojom serveri"),
    },
    historia: "Telefón je hlavné zariadenie a server WhatsAppu históriu nedrží: pri prepojení ju pošle telefón (história sync), u nás 50 správ na chat. Staršie: v telefóne „Exportovať chat“ (zip s textom a médiami) a import do archívu.",
    preco: "Šifrovanie od konca po koniec a telefón ako zdroj pravdy: Weft je len ďalšie prepojené zariadenie. Keď telefón 14 dní nie je online, WhatsApp prepojené zariadenia odhlási.",
    svoje: "Statusy (24 h), komunity, „about“; Weft ukáže statusy v profile a nikdy ich nevidí ako „videné“.",
    problemy: [
      { co: "Hovory sa nedajú preniesť.", kto: "siet", riesenie: "DMA hovory pre WhatsApp prídu najskôr 2027–2028; dovtedy oznam a hovor v telefóne" },
      { co: "Neoficiálny klient, riziko odhlásenia.", kto: "my", riesenie: "pri Cloude požiadať Metu o DMA prepojenie (zmluva, len EÚ); dovtedy most z domácej adresy a bez hromadného sťahovania" },
      { co: "Živá poloha beží len v appke.", kto: "siet", riesenie: "prvá poloha z oznamu (čaká na Karchiho áno, návrh polohy)" },
    ],
    overene: ["chat-otvori-a-posle", "poloha-ludi", "skupina-pre-cloveka-bez-uctu"],
  },
  {
    id: "messenger", meno: "Messenger", skupina: "chat", stav: "vo-wefte", cesta: "neoficialne", riziko: "T4",
    spojenie: "mautrix-meta v režime Messenger cez prihlásenie v okne desktopovej appky (cookies), vlastné záplaty na hovory, profil a zmazané prílohy.",
    oficialne: "DMA ukladá Mete otvoriť Messenger (skupiny 9/2025, hovory 9/2027), spustenie som nenašiel; Messenger Platform len pre stránky firiem",
    most: "mautrix/meta", beeper: "Facebook", sluzby: ["matrix-spike-messenger", "matrix-spike-messenger-guests"],
    body: {
      text: ano(), formatovanie: cast("Messenger má len časť formátovania"), subory: ano(), hlasovky: ano(), odpovede: ano(),
      upravy: ano(), mazanie: ano(), reakcie: ano(), ankety: cast("ankety z Messengera neprídu celé"), poloha: ano(),
      precitane: ano(), dorucene: cast("len šifrované chaty jeden na jedného"), pise: ano(), profil: ano("riadok z vyhľadávania Facebooku (mesto, škola, spoločný priateľ)"),
      skupiny: ano(), "nove-chaty": ano("hľadanie podľa mena"), historia: ano("most stránkuje pri posúvaní nahor; celé cez export"),
      hovory: cast("okno siete v desktopovej appke"), terminy: ano("termín v správe → „Pridať do kalendára“ aj so spôsobom; v skupine, kde je okrem teba najviac 8 ľudí"), sifrovanie: cast("šifrované chaty dešifruje most"),
    },
    historia: "Server Mety históriu drží (aj šifrovanú cez zálohu chatov), most ju stránkuje, keď posúvaš nahor (bez hromadného sťahovania). Celú naraz: „Stiahnuť tvoje informácie“ v Accounts Center → import do archívu.",
    preco: "Účet Facebooku, nie telefón: most sa správa ako webový prehliadač s tvojimi cookies. Meta pozná podpis klienta, preto je riziko skutočné a nedá sa odstrániť.",
    problemy: [
      { co: "Riziko banu (T4).", kto: "siet", riesenie: "DMA prepojenie Messengera; dovtedy z domácej adresy, nikdy heslo cez most, žiadne hromadné sťahovanie" },
      { co: "Prílohy, ktoré Meta zmazala, sa nedajú stiahnuť.", kto: "siet", riesenie: "Weft ich ukáže ako zmazané (vlastná záplata), nič viac sa nedá" },
    ],
    overene: ["chat-otvori-a-posle", "ludia-mimo-kontaktov"],
  },
  {
    id: "instagram", meno: "Instagram", skupina: "chat", stav: "vo-wefte", cesta: "neoficialne", riziko: "T4",
    spojenie: "mautrix-meta v režime Instagram cez prihlásenie v okne desktopovej appky, vlastné záplaty: karusely, otvorenie starého vlákna, profil.",
    oficialne: "žiadna DMA povinnosť (Instagram nie je určený ako služba správ); Instagram Messaging API len pre firemné účty",
    most: "mautrix/meta", beeper: "Instagram", sluzby: ["matrix-spike-instagram", "matrix-spike-instagram-guests"],
    body: {
      text: ano(), formatovanie: neda(), subory: ano("aj karusely, reely a príbehy ako video"), hlasovky: ano(), odpovede: ano(),
      upravy: ano(), mazanie: ano(), reakcie: ano(), poloha: ano(), precitane: ano(), pise: ano(),
      profil: ano("@meno a koho z tvojich sledovaných sleduje"), skupiny: ano(), "nove-chaty": ano("hľadanie podľa mena, staré vlákno z exportu rovno"),
      historia: cast("len prvá strana inboxu a 50 správ na chat; staršie cez export"), hovory: cast("okno siete"),
      dorucene: neda(), terminy: ano("termín v správe → „Pridať do kalendára“ aj so spôsobom; v skupine, kde je okrem teba najviac 8 ľudí"), sifrovanie: neda("Instagram správy nešifruje od konca po koniec"),
    },
    historia: "Most synchronizuje len prvú stranu inboxu; starý chat príde, až keď v ňom niekto napíše. Celé: export z Accounts Center → import; číslo priečinka v exporte je id vlákna, takže Weft ho otvorí rovno.",
    preco: "Ako Messenger (ten istý most, účet Mety), ale inbox je stránkovaný a príspevky prichádzajú len ako odkaz, ktorý treba doplniť.",
    svoje: "Zdieľané reely, príbehy, karusely; Weft ich ukáže ako video či galériu bez sledovacích parametrov.",
    problemy: [
      { co: "Žiadna oficiálna cesta pre osobné účty.", kto: "siet", riesenie: "nič na obzore; ostáva most s pravidlami proti banu" },
      { co: "Sledovanie a žiadosti o priateľstvo nemajú API.", kto: "siet", riesenie: "okno profilu v desktopovej appke, klikne človek sám" },
    ],
    overene: ["stary-chat-rovno-pisat", "ludia-mimo-kontaktov", "odkaz-len-video"],
  },
  {
    id: "discord", meno: "Discord", skupina: "chat", stav: "vo-wefte", cesta: "neoficialne", riziko: "T4",
    spojenie: "legacy mautrix-discord 0.7.7 s používateľským tokenom a vlastnými záplatami (ankety, priatelia, profil).",
    oficialne: "Bot API len na serveroch, kam bota pridajú; súkromné správy nie",
    most: "mautrix/discord", beeper: "Discord", sluzby: ["matrix-spike-discord", "matrix-spike-discord-guests"],
    body: {
      text: ano(), formatovanie: ano(), subory: ano("staré súbory archív stiahne na požiadanie"), hlasovky: cast("prídu ako súbor"),
      odpovede: ano(), upravy: ano(), mazanie: ano(), reakcie: cast("vlastné emoji len čiastočne"), ankety: ano("vlastná záplata"),
      precitane: cast("len v DM"), pise: cast("v DM, až keď v ňom píšeš"), profil: ano("bio, zámená, banner, spoloční servery"),
      skupiny: ano("servery zapínaš po jednom"), "nove-chaty": ano("priatelia"), historia: cast("50 v DM, v kanáloch nič; archív cez zber (len čítanie)"),
      hovory: nie(), poloha: neda(), dorucene: neda(), terminy: cast("v súkromných chatoch a malých skupinách; v kanáloch serverov nie"), sifrovanie: neda("Discord správy nešifruje"),
    },
    historia: "Server Discordu drží všetko, ale kanály sú obrovské: most berie 50 správ v DM a v kanáloch nič. Archív si starú históriu zberie len čítaním (GET), prílohy až keď ich otvoríš.",
    preco: "Discord je hlavne servery a kanály, nie chaty ľudí; súkromné správy oficiálne API nepustí, preto používateľský token, čo podmienky zakazujú.",
    problemy: [
      { co: "Používateľský token je proti podmienkam (T4).", kto: "siet", riesenie: "nič oficiálne na DM; most bez hromadných akcií" },
      { co: "Legacy most (Python éra mautrix-discord), nie bridgev2.", kto: "my", riesenie: "prejsť na bridgev2 verziu, keď ju mautrix vydá, a poslať naše záplaty hore" },
    ],
  },
  {
    id: "teams", meno: "Teams", skupina: "praca", stav: "vo-wefte", cesta: "oficialne", riziko: "T1",
    spojenie: "vlastný most matrix-microsoft (Go) cez Microsoft Graph, prihlásenie na stránke Microsoftu.",
    oficialne: "Microsoft Graph (oficiálne API); admin vie povoliť celej organizácii jedným odkazom",
    sluzby: ["matrix-spike-microsoft"],
    body: {
      text: ano(), formatovanie: ano(), subory: ano(), odpovede: ano(), upravy: ano(), mazanie: ano(), reakcie: ano(),
      precitane: ano("„videné“, až keď si dočítal"), skupiny: ano("skupinové chaty, schôdzky a zapnuté kanály tímov"), "nove-chaty": ano("adresár školy či práce"),
      historia: ano("posledných 20 hneď, staršie stránkuje archív"), hovory: cast("hovor príde ako riadok s dĺžkou; schôdzku vie Weft vytvoriť"),
      pise: nie("Graph posiela zmeny každých 20 s"), poloha: neda(), terminy: cast("termín v správe áno; Teams stretnutie k videohovoru čaká na súhlas správcu, obsadené časy Weft nevidí"), sifrovanie: neda("dáta sú v Microsoft 365"),
    },
    historia: "Všetko drží Microsoft 365: most zoberie posledných 20 správ na chat, archív zvyšok stránkuje cez Graph.",
    preco: "Firemný systém s oficiálnym API: čo smie, rozhoduje admin organizácie, nie sieť.",
    svoje: "Stretnutia s odkazom: Weft ho vie vytvoriť pri novom videohovore aj pri potvrdení rezervácie a „Pripojiť sa“ je v detaile udalosti.",
    problemy: [
      { co: "Teams stretnutie sa naživo nevytvorí: účet nemá povolený kalendár a stretnutia.", kto: "my", riesenie: "správca Microsoftu 365 otvorí odkaz z `weft ms-consent`; dovtedy Weft ponúkne potvrdiť rezerváciu bez Teams" },
      { co: "Rezervácie nevidia, kedy si obsadený v Teams.", kto: "my", riesenie: "čítanie obsadenosti cez Graph v matrix-microsoft (to isté povolenie); dovtedy odber kalendára ako .ics" },
      { co: "Kanály tímov čakajú na súhlas správcu.", kto: "my", riesenie: "ten istý odkaz z `weft ms-consent`; potom sa zapínajú v Účty → Teams → Kanály" },
    ],
    overene: ["kalendar-sposob", "rezervacie"],
  },
  {
    id: "outlook", meno: "Outlook", skupina: "mail", stav: "vo-wefte", cesta: "oficialne", riziko: "T1",
    spojenie: "matrix-microsoft cez Graph: všetka pošta do archívu len čítaním, odosielanie cez Graph.",
    oficialne: "Microsoft Graph", sluzby: ["matrix-spike-microsoft"],
    body: {
      text: ano(), formatovanie: ano(), subory: ano("do 20 MB"), odpovede: ano("Odpovedať mailom"), mazanie: cast("zmazané v Outlooku zmizne z inboxu, v archíve ostane"),
      "nove-chaty": ano("Nový mail"), historia: ano("celá schránka"), upravy: neda(), reakcie: neda(), pise: neda(), hovory: neda(), poloha: neda(),
      skupiny: neda(), terminy: cast("kalendár Outlooku len ako odber .ics; sám obsadené časy nečíta"), sifrovanie: neda(),
    },
    historia: "Celá schránka do archívu (len čítanie), nová pošta každých 30 s.",
    preco: "Mail nemá chat ani prečítané pre druhú stranu; Weft ho triedi po odosielateľoch a pustí do inboxu len to, čo chceš.",
    problemy: [
      { co: "Rezervácie nevidia obsadené časy z kalendára Outlooku.", kto: "my", riesenie: "čítanie obsadenosti cez Graph v matrix-microsoft, keď správca povolí kalendár; dovtedy odber .ics" },
    ],
    overene: ["maily-po-odosielateloch", "maily-v-okne", "maily-zrusit-odber"],
  },
  {
    id: "gmail", meno: "Gmail", skupina: "mail", stav: "vo-wefte", cesta: "oficialne", riziko: "T1",
    spojenie: "vlastný most matrix-gmail (Go): IMAP s prihlásením cez Google alebo heslom aplikácie, SMTP na odosielanie.",
    oficialne: "IMAP a OAuth; bez overenia Googlom najviac 100 nových používateľov na jeden klient",
    sluzby: ["matrix-spike-gmail", "matrix-spike-gmail-import"],
    body: {
      text: ano(), formatovanie: ano(), subory: ano("do 25 MB"), odpovede: ano(), mazanie: cast("Kôš a Spam zmiznú z inboxu"),
      "nove-chaty": ano("Nový mail"), historia: ano("celá All Mail"), upravy: neda(), reakcie: neda(), pise: neda(), hovory: neda(),
      poloha: neda(), skupiny: neda(), terminy: cast("kalendár Googlu len ako odber .ics"), sifrovanie: neda(),
    },
    historia: "All Mail celý do archívu po dávkach od najnovšej, potom každých 5 minút.",
    preco: "Ako Outlook; navyše jednorazové kódy a prihlasovacie odkazy do rohového okna do pár sekúnd (IMAP IDLE).",
    problemy: [
      { co: "Strop 100 ľudí pri prihlásení cez Google.", kto: "my", riesenie: "každá inštancia vlastný Google klient alebo heslo aplikácie" },
    ],
    overene: ["maily-po-odosielateloch", "maily-zrusit-odber"],
  },
  {
    id: "edupage", meno: "EduPage", skupina: "skola", stav: "vo-wefte", cesta: "neoficialne", riziko: "T4",
    spojenie: "vlastný most matrix-edupage (Go, bridgev2) cez web EduPage s heslom.",
    oficialne: "žiadne verejné API", sluzby: ["matrix-spike-edupage"],
    body: {
      text: ano(), subory: ano("do 25 MB, prílohy úloh aj správ"), odpovede: ano("„Len autor / Všetkým“"),
      precitane: cast("dôležitá správa sa potvrdí, keď vlákno otvoríš"), skupiny: ano("triedy, skupiny, s rodičmi či bez"),
      "nove-chaty": ano("zoznam Komu podľa tvojej roly"), historia: ano("celý školský rok"),
      upravy: neda(), reakcie: neda(), pise: neda(), hovory: neda(), poloha: neda(), sifrovanie: neda(), terminy: ano("rozvrh, suplovanie a testy sú v kalendári samy; hodiny blokujú rezervácie, odpadnuté a celodenné udalosti nie"), ankety: cast("prihlasovanie ukáže, podpis ostáva na EduPage"),
    },
    historia: "Most číta celý školský rok: správy, oznamy, úlohy, známky (známky ostávajú v dátach účtu, nie ako správy).",
    preco: "Školský portál, nie chat: oznamy, známky, úlohy a suplovanie; Weft ich skladá do jednej miestnosti a testy dáva do kalendára.",
    svoje: "Známky, úlohy s termínom, prihlasovanie, testy v kalendári, suplovanie.",
    problemy: [
      { co: "Most drží heslo, lebo EduPage nemá prihlásenie pre aplikácie.", kto: "siet", riesenie: "nič na obzore" },
    ],
    overene: ["edupage-sprava-odide-sama"],
  },
  {
    id: "matrix", meno: "Matrix (iné servery)", skupina: "otvorene", stav: "vo-wefte", cesta: "oficialne", riziko: "T1",
    spojenie: "vlastný most matrix-matrix (Go, bridgev2, šifrovanie goolm): jeden účet na inom serveri (napríklad matrix.org).",
    oficialne: "otvorený protokol", sluzby: ["matrix-spike-matrix"],
    body: {
      ...vsetko(ano()),
      historia: nie("most neťahá starú históriu"), hovory: nie(), skupiny: cast("pridanie sa cez #alias; pozvánky neprijíma"),
      sifrovanie: ano("vlastné zariadenie „Weft“"),
    },
    historia: "Bez spätného sťahovania: od prihlásenia ďalej.",
    preco: "Federovaná sieť: história je na serveroch miestností. Weftov vlastný server federáciu nemá, preto ide cez most ako ďalší účet.",
    problemy: [
      { co: "Bez starej histórie.", kto: "my", riesenie: "spätné sťahovanie v moste (Matrix ho dovoľuje oficiálne)" },
    ],
  },
  {
    id: "priamo", meno: "Priamo", skupina: "otvorene", stav: "vo-wefte", cesta: "oficialne", riziko: "T0",
    spojenie: "Matrix medzi dvoma vlastnými servermi ľudí cez Yggdrasil, bez verejnej IP a domény (Weftov návrh, rozpracované MSC).",
    oficialne: "vlastný protokol na Matrixe", sluzby: ["matrix-spike-priamo", "matrix-spike-matrix"],
    body: { ...vsetko(ano()), hovory: nie(), historia: ano("je na oboch serveroch"), sifrovanie: ano("oba servery držia len šifru") },
    historia: "Je na oboch serveroch od začiatku.",
    preco: "Nikto tretí: dva domáce servery, kontakty povolené v firewalle, šifrované od konca po koniec.",
    problemy: [{ co: "Funguje len medzi ľuďmi s vlastným Weftom.", kto: "my", riesenie: "inštalátor; potom je Priamo predvolená cesta medzi zákazníkmi" }],
  },
  {
    id: "sms", meno: "SMS", skupina: "telefon", stav: "cez-telefon", cesta: "zariadenie", riziko: "T0",
    spojenie: "Weft Telefón (Android) posiela SMS oboma smermi; jeden chat na číslo.",
    oficialne: "Android SMS API (appka Weft Telefón)", sluzby: ["matrix-spike-connect"],
    body: {
      text: ano("beta, na skutočnom telefóne neskúšané"), "nove-chaty": cast("odpoveď áno, nové číslo nevieme"), subory: nie("MMS"),
      odpovede: neda(), upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(), pise: neda(), hovory: neda(), sifrovanie: neda("SMS nie je šifrovaná"),
    },
    historia: "SMS sú len v telefóne; operátor ich nedrží. Staré by musel poslať telefón (zatiaľ nie).",
    preco: "Žiadny server, len telefón a operátor; preto ide cez appku v telefóne.",
    problemy: [{ co: "Neskúšané na skutočnom telefóne.", kto: "my", riesenie: "nainštalovať Weft Telefón (pri vydaní do obchodu)" }],
  },
  zTelefonu({
    id: "snapchat", meno: "Snapchat", skupina: "zabavne",
    historia: "Žiadna z notifikácie; export údajov Snapchatu má len uložené správy.",
    preco: "Správy a snapy miznú. Snap zamyká účty za cudzie klienty, preto nikdy most.",
    oficialne: "Snap Kit len na prihlásenie a Bitmoji, žiadne správy",
    svoje: "Snapy, streaky, Bitmoji, Snap Map; Weft ukáže Bitmoji ako obrázok človeka.",
    beeper: undefined,
    problemy: [{ co: "Fotky a reakcie sa cez notifikáciu nedajú preniesť.", kto: "siet", riesenie: "text a odpoveď cez Weft Telefón, zvyšok otvoriť na webe Snapchatu; iná bezpečná cesta dnes nie je" }],
  }),
  zTelefonu({ id: "tiktok", meno: "TikTok", skupina: "zabavne", oficialne: "Data Portability API: vlastné správy na čítanie aj opakovane (EHP a UK), appku TikTok schvaľuje 3–4 týždne; DM API len pre firemné účty a nie v EÚ", historia: "Z notifikácie žiadna; Data Portability API vydá celú históriu správ (kto, kedy, čo).", preco: "Správy sú hlavne zdieľané videá; odkazy už číta Weft (karty odkazov)." }),
  zTelefonu({ id: "threads", meno: "Threads", skupina: "zabavne", oficialne: "Threads API bez správ", preco: "Správy od 7/2025, len medzi sledujúcimi, nešifrované; Meta → nikdy heslo cez most." }),
  zTelefonu({ id: "bump", meno: "Bump", skupina: "zabavne", preco: "Hlavne poloha (mapa, batéria, rýchlosť), ale aj chat s textom, fotkami a videami; poloha patrí do Polohy ľudí, správy z notifikácií." }),
  zTelefonu({ id: "bereal", meno: "BeReal", skupina: "zabavne", preco: "Dvojitá fotka raz denne; podmienky zakazujú boty a automatický prístup." }),
  zTelefonu({ id: "locket", meno: "Locket", skupina: "zabavne", preco: "Fotka priamo vo widgete na ploche priateľov; žiadne API." }),
  zTelefonu({
    id: "viber", meno: "Viber", skupina: "chat", stav: "mozne",
    spojenie: "Zatiaľ nič; Weft Telefón by ho vedel brať z notifikácií rovnako ako Snapchat.",
    preco: "Telefón ako hlavné zariadenie, šifrované; udržiavaný most neexistuje.", oficialne: "Viber Bots API len pre verejné účty",
    problemy: [{ co: "Nie je v zozname appiek Weft Telefónu.", kto: "my", riesenie: "pridať do zoznamu sietí telefónu (riadok v MERGE_APPS a ikona)" }],
  }),
  zTelefonu({
    id: "line", meno: "LINE", skupina: "chat", stav: "mozne",
    spojenie: "Zatiaľ nič; z notifikácií by išiel ako Viber.", preco: "Šifrované (Letter Sealing). Otvorený most beeper/line sa dá spustiť na vlastnom serveri, ale vydáva sa za rozšírenie LINE do Chromu a naraz smie bežať len jedno (T4).",
    oficialne: "Messaging API len pre oficiálne účty",
    problemy: [{ co: "Nie je v zozname appiek Weft Telefónu.", kto: "my", riesenie: "pridať do zoznamu sietí telefónu" }],
  }),
  zTelefonu({
    id: "wechat", meno: "WeChat", skupina: "chat", stav: "mozne",
    spojenie: "Zatiaľ nič; existuje len most cez agenta vo Windows s WeChatom (neudržiavaný), z notifikácií by išiel.",
    preco: "Superappka s platbami a mini-appkami; účty zamyká prísne.", oficialne: "Official Account API len pre firmy; pre botov má Tencent vlastné prihlásenie QR kódom",
    problemy: [{ co: "Most cez Windows je krehký a riskantný.", kto: "siet", riesenie: "len notifikácie z telefónu" }],
  }),

  // ——— in Weft from the mails a platform sends (server/connect/connectors), and in Feed ———
  ...([
    {
      id: "vinted", meno: "Vinted", skupina: "nakupy",
      spojenie: "Konektor číta maily Vintedu z archívu: chat ku každej veci (nákup, ponuka, nová správa) a stav zásielky ako karta.",
      historia: "Každý mail Vintedu, ktorý je v archíve Gmailu, aj starý.",
      preco: "Správy s predávajúcim sú vo Vinted appke; mail povie len, že prišla správa, preto chat ukazuje stav a odkaz do Vintedu, nie rozhovor.",
      body: { odpovede: neda("odpovedá sa vo Vinted appke") },
      problemy: [{ co: "Samotné správy s predávajúcim nie sú v maile celé.", kto: "siet", riesenie: "notifikácie Vinted appky cez Weft Telefón" }],
    },
    {
      id: "packeta", meno: "Packeta", skupina: "nakupy",
      spojenie: "Konektor číta maily Packety: chat ku každej zásielke s Z-BOXom, lehotou a kódom na vyzdvihnutie, stav ako karta.",
      historia: "Každý mail Packety v archíve.", preco: "Nie je to rozhovor, ale stav: Weft ukáže, kde zásielka je a čo treba spraviť, nie zoznam mailov.",
      body: { odpovede: neda("zásielke sa neodpovedá") }, problemy: [],
    },
    {
      id: "orders", meno: "Objednávky (AliExpress, e-shopy, SPS)", skupina: "nakupy",
      spojenie: "Konektor Objednávky: AliExpress chat ku každej veci, iné e-shopy ku každému číslu objednávky, kuriér SPS podľa čísla zásielky; maily, ktoré už prišli do chatu, idú do koša.",
      historia: "Mesiac mailov sa prečíta znova pri každej zmene pravidiel; staršie podľa archívu.",
      preco: "Každý e-shop píše inak; konektor z toho spraví jeden stav (objednané, odoslané, na ceste, na vyzdvihnutie) a mail, ktorému nerozumie, nechá v inboxe.",
      body: { odpovede: neda("objednávke sa neodpovedá") }, problemy: [],
    },
    {
      id: "cofounder", meno: "YC Co-Founder Matching", skupina: "matching",
      spojenie: "Konektor číta maily YC: chat ku každému človeku s jeho profilom; čo mu napíšeš, odíde ako odpoveď na mail od YC na jeho Reply-To.",
      historia: "Všetky maily YC v archíve vrátane „Past messages“ v novších mailoch, bez dvojitých správ.",
      preco: "YC posiela každú správu mailom a odpoveď mailom prijme, preto je to jediný konektor s písaním. Kto ťa len pozval, nemá Reply-To: chat povie, že treba prijať na stránke.",
      body: { odpovede: ano("ako odpoveď na mail od YC"), profil: ano("profil z mailu navrchu chatu"), "nove-chaty": neda("chat vznikne z mailu od YC") },
      problemy: [{ co: "Prijatie pozvánky nepríde mailom.", kto: "siet", riesenie: "odkaz na pozvánku na stránke YC (už je v chate)" }],
      overene: ["cofounder-z-mailov"],
    },
  ] satisfies (Pick<Siet, "id" | "meno" | "skupina" | "spojenie" | "historia" | "preco" | "body" | "problemy"> & Partial<Siet>)[]).map((s): Siet => ({
    stav: "vo-wefte", cesta: "maily", riziko: "T0", oficialne: "žiadne API na správy; maily, ktoré platforma posiela", sluzby: ["matrix-spike-connect"],
    overene: ["zasielky-stav"],
    ...s,
    body: {
      text: cast("z mailu"), subory: neda(), upravy: neda(), mazanie: neda(), reakcie: neda(), precitane: neda(), dorucene: neda(), pise: neda(),
      hovory: neda(), skupiny: neda(), historia: ano("každý mail v archíve"), "nove-chaty": neda("chat vznikne z mailu"), sifrovanie: neda("mail"),
      ...s.body,
    },
  })),
  {
    id: "youtube", meno: "YouTube", skupina: "socialne", stav: "vo-feede", cesta: "oficialne", riziko: "T3",
    spojenie: "Feed: RSS kanálov (oficiálne) a zvonček notifikácií cez tvoju reláciu YouTube (youtubei, len čítanie), aj neverejné streamy.",
    oficialne: "RSS kanálov; YouTube Data API bez správ",
    sluzby: ["matrix-spike-weft-api"],
    body: { text: neda("nové priame správy (v Európe od 3/2026, od 18 rokov) nemajú žiadne API"), historia: cast("Feed drží, čo prečítal, zvonček týždeň") },
    historia: "Feed číta posledné videá kanálov z RSS a zvonček; staršie len na YouTube.",
    preco: "Nie je to chat, ale zdroj: Weft ho ukáže v okne na čítanie medzi ostatnými zdrojmi, nie kedykoľvek.",
    problemy: [{ co: "Zvonček stojí na neoficiálnom volaní webu YouTube.", kto: "siet", riesenie: "keď sa zmení, Feed ukáže chybu a nechá, čo už prečítal" }],
    overene: ["feed-youtube-notifikacie", "feed-rychle-obnovenie"],
  },
  // ——— ready on asus, switched off ———
  {
    id: "telegram", meno: "Telegram", skupina: "chat", stav: "pripravene", cesta: "oficialne", riziko: "T2",
    spojenie: "Klient Weftu aj mautrix-telegram v26.12 (Go, bridgev2) na asuse sú pripravené; chýbajú len kľúče api_id a api_hash z my.telegram.org.",
    oficialne: "MTProto s vlastným api_id z my.telegram.org (Telegram ho dáva oficiálne)", most: "mautrix/telegram", beeper: "Telegram",
    body: {
      text: ano(), formatovanie: ano(), subory: ano(), hlasovky: ano(), odpovede: ano(), upravy: ano(), mazanie: ano(), reakcie: ano(),
      precitane: ano(), pise: ano(), skupiny: ano(), "nove-chaty": ano(), ankety: nie("podľa roadmapy mostu"),
      historia: ano("Telegram drží všetko na serveri"), hovory: nie(), sifrovanie: cast("bežné chaty šifruje len k serveru; tajné chaty most nevie"),
    },
    historia: "Cloud: všetko je na serveri Telegramu, most ju vie stiahnuť (backfill je vypnutý bez Karchiho áno).",
    preco: "Jediná veľká sieť, ktorá cudzích klientov oficiálne dovoľuje: vlastný api_id je legálny.",
    problemy: [{ co: "Chýbajú kľúče api_id a api_hash.", kto: "my", riesenie: "Karchi ich vytvorí na my.telegram.org/apps a vloží do karty; potom sa zapne matrix-spike-telegram" }],
    overene: ["telegram-spravy"],
  },

  // ——— a maintained bridge exists, never tried here ———
  {
    id: "signal", meno: "Signal", skupina: "chat", stav: "mozne", cesta: "neoficialne", riziko: "T2",
    spojenie: "mautrix-signal ako prepojené zariadenie (ako Signal Desktop).", oficialne: "žiadne API; Signal nie je pod DMA",
    most: "mautrix/signal", beeper: "Signal",
    body: { text: ano(), subory: ano(), hlasovky: ano(), odpovede: ano(), upravy: ano(), mazanie: ano(), reakcie: ano(), precitane: ano(), pise: ano(), skupiny: ano(), dorucene: nie("podľa roadmapy sa nedajú dobre preniesť"), historia: neda("server nedrží nič"), sifrovanie: cast("dešifruje most") },
    historia: "Server Signalu nedrží nič; prepojené zariadenie dostane len nové správy (prenos histórie z telefónu len do Signal Desktop).",
    preco: "Najprísnejšie súkromie: server nevie skoro nič, preto ani história.",
    problemy: [{ co: "Nikto ho tu neskúšal.", kto: "my", riesenie: "nasadiť most ako ostatné bridgev2 (unit, appservice, MemoryMax) a prejsť checklist" }],
  },
  {
    id: "gmessages", meno: "Google Messages (RCS)", skupina: "telefon", stav: "mozne", cesta: "neoficialne", riziko: "T2",
    spojenie: "mautrix-gmessages sa spáruje ako messages.google.com (web), telefón ostáva zdrojom.",
    oficialne: "Android nedáva RCS iným appkám; RCS ide len cez Google Messages", most: "mautrix/gmessages", beeper: "Google Messages (SMS/RCS)",
    body: { text: ano(), subory: ano(), odpovede: ano(), reakcie: ano(), precitane: ano(), pise: ano(), skupiny: ano(), historia: cast("posledné správy z telefónu") },
    historia: "Párovanie ako web: posledné správy z telefónu; telefón musí byť online.",
    preco: "SMS a RCS žijú v telefóne; Google Messages Web je jediná cesta von. Riešenie aj pre Weft Telefón pri RCS, ktoré Android nepustí.",
    problemy: [{ co: "Nikto ho tu neskúšal.", kto: "my", riesenie: "nasadiť, ak Weft Telefón pri RCS nestačí" }],
  },
  {
    id: "googlechat", meno: "Google Chat", skupina: "praca", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Firemný účet (Workspace) cez oficiálne Chat API: číta aj píše za človeka. Osobný účet len cez mautrix-googlechat s cookies (T4).", oficialne: "Google Chat API s prihlásením človeka, len pre účty Google Workspace",
    most: "mautrix/googlechat", beeper: "Google Chat",
    body: { text: ano(), subory: cast("podľa roadmapy mostu nie všetky"), hlasovky: nie(), pise: nie(), skupiny: cast("pozvánky nevie"), poloha: nie() },
    historia: "API stránkuje správy každého priestoru.", preco: "Firemný chat Google Workspace; osobné gmail účty oficiálne API nemajú.",
    problemy: [{ co: "Osobný účet nemá oficiálnu cestu.", kto: "siet", riesenie: "most s cookies, ktorý sa takmer nemení; firemný účet cez oficiálne API" }],
  },
  {
    id: "gvoice", meno: "Google Voice", skupina: "telefon", stav: "mozne", cesta: "neoficialne", riziko: "T4",
    spojenie: "mautrix-gvoice cez cookies.", oficialne: "žiadne; Google Voice nie je dostupný v SR", most: "mautrix/gvoice", beeper: "Google Voice",
    body: { text: ano(), "nove-chaty": nie(), hovory: nie() },
    historia: "Podľa mostu.", preco: "Americké číslo v cloude; pre slovenských ľudí bez významu.", problemy: [],
  },
  {
    id: "slack", meno: "Slack", skupina: "praca", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Vlastná interná appka v danom Slacku s tokenom človeka: číta aj píše jeho správy oficiálne. Most mautrix-slack vie len token s cookie (T4) alebo písať ako bot.", oficialne: "Slack Web API s tokenom človeka; appku si člen pridá sám, kým firma nezapne schvaľovanie",
    most: "mautrix/slack", beeper: "Slack",
    body: { text: ano(), formatovanie: ano(), subory: ano(), odpovede: ano(), upravy: ano(), mazanie: ano(), reakcie: ano(), precitane: ano(), pise: ano(), skupiny: ano(), historia: ano("Slack drží históriu podľa plánu firmy") },
    historia: "Server drží všetko (bezplatný Slack len 90 dní); most ju vie stiahnuť.",
    preco: "Pracovný priestor firmy: admin rozhoduje, či smieš appku.",
    problemy: [{ co: "Hotový most oficiálny token človeka nevie.", kto: "my", riesenie: "doplniť do mautrix-slack prihlásenie vlastnou appkou alebo spraviť konektor" }],
  },
  {
    id: "linkedin", meno: "LinkedIn", skupina: "praca", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Čítanie cez oficiálne API na prenos údajov (DMA, len EHP a Švajčiarsko): celá schránka naraz a potom nové správy. Písať sa ním nedá; most mautrix-linkedin cez cookies píše, ale hrozí zablokovaním (T4).", oficialne: "Member Data Portability API: vlastné správy s vlastnou appkou, len čítanie; API na písanie len pre partnerov LinkedInu", most: "mautrix/linkedin", beeper: "LinkedIn",
    body: { text: cast("číta oficiálne API, písať sa ním nedá"), historia: ano("celá schránka naraz"), "nove-chaty": neda("API len číta") },
    historia: "Celá: oficiálne API dá všetky prijaté aj odoslané správy naraz (doména INBOX), potom zmeny za posledných 28 dní.",
    preco: "Pracovná sieť s prísnou ochranou pred automatizáciou, ale v EÚ musí človeku vydať jeho vlastné správy.",
    problemy: [{ co: "Oficiálne API správy nepošle.", kto: "siet", riesenie: "odpoveď v okne LinkedInu; token platí 60 dní a treba ho obnoviť ručne" }],
  },
  {
    id: "x", meno: "X (Twitter)", skupina: "socialne", stav: "vo-wefte", cesta: "neoficialne", riziko: "T4",
    spojenie: "Príspevky profilov sú vo Feede (verejné API FxTwitter, bez prihlásenia); správy idú cez mautrix-twitter s cookies v prihlasovacom okne desktopu cez asus (beta).", oficialne: "X Chat API v mene človeka, platí sa za správu (prijatá 0,010 $, odoslaná 0,015 $)", most: "mautrix/twitter", beeper: "X (Twitter)", sluzby: ["matrix-spike-twitter"],
    body: { text: ano(), formatovanie: neda(), subory: ano(), reakcie: ano(), pise: nie(), precitane: nie(), historia: nie("ani pri vytvorení chatu") },
    historia: "Most nevie stiahnuť starú históriu; oficiálne X Chat API ju stránkuje.", preco: "Sieť príspevkov; správy sú vedľajšie. Od 1. 1. 2027 sa chaty jeden na jedného menia na šifrovaný X Chat, ktorý most vie od verzie 26.03.",
    problemy: [{ co: "Bez histórie a prečítaných.", kto: "siet", riesenie: "sledovať roadmapu" },
      { co: "Cookies sú proti podmienkam (T4).", kto: "my", riesenie: "konektor na X Chat API s vlastnou appkou a kreditom; zatiaľ len chaty jeden na jedného" }],
    overene: ["x-spravy"],
  },
  {
    id: "bluesky", meno: "Bluesky", skupina: "socialne", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "mautrix-bluesky cez oficiálne chat API (heslo aplikácie).", oficialne: "chat.bsky API (oficiálne)", most: "mautrix/bluesky",
    body: { text: ano(), reakcie: ano() },
    historia: "Podľa mostu.", preco: "Otvorený protokol AT pre príspevky, ale správy idú cez centrálnu službu Bluesky, nie federovane.",
    problemy: [{ co: "Nikto ho tu neskúšal; v okruhu sa nepoužíva.", kto: "my", riesenie: "nasadiť, keď ho bude niekto chcieť (oficiálne, bez rizika)" }],
  },
  {
    id: "imessage", meno: "iMessage", skupina: "chat", stav: "mozne", cesta: "neoficialne", riziko: "T4",
    spojenie: "mautrix-imessage potrebuje Mac, ktorý stále beží s tvojím Apple ID; novšie mosty nad rustpush ho chcú len raz na kľúč a potom na obnovu registrácie.", oficialne: "žiadne; Apple nie je pod DMA pre iMessage",
    most: "mautrix/imessage", beeper: "iMessage",
    body: { historia: cast("z Macu") },
    historia: "Z databázy správ na Macu.", preco: "Len na zariadeniach Apple; Apple v roku 2023 odstavil Beeper Mini, keď to skúsil bez Macu.",
    problemy: [{ co: "Bez Macu sa nezačne.", kto: "siet", riesenie: "raz požičaný Mac na kľúč (jasonlaguidice/imessage), alebo Mac mini u človeka doma" }],
  },
  {
    id: "irc", meno: "IRC", skupina: "otvorene", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "mautrix-irc (otvorený protokol).", oficialne: "otvorený protokol", most: "mautrix/irc",
    body: { text: ano(), historia: nie("chathistory zatiaľ nie") },
    historia: "IRC históriu nedrží (len servery s chathistory).", preco: "Najstarší otvorený chat; nič nedrží, nič neskrýva.", problemy: [],
  },
  {
    id: "zulip", meno: "Zulip", skupina: "praca", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "mautrix-zulip (oficiálne API), most je v začiatkoch.", oficialne: "Zulip API", most: "mautrix/zulip",
    body: { text: ano(), reakcie: nie(), precitane: nie() },
    historia: "Podľa mostu.", preco: "Otvorený pracovný chat s témami; API je verejné.", problemy: [],
  },
  {
    id: "mail-imap", meno: "Iný mail (IMAP)", skupina: "mail", stav: "mozne", cesta: "oficialne", riziko: "T1",
    spojenie: "Weft má dnes Gmail a Outlook; iné schránky (Seznam, Centrum, firemné) by išli tým istým IMAP kódom.",
    oficialne: "IMAP a SMTP", body: {},
    historia: "Celá schránka cez IMAP ako Gmail.", preco: "Mail je otvorený; chýba len prihlásenie pre iných poskytovateľov.",
    problemy: [{ co: "Most matrix-gmail pozná len Google.", kto: "my", riesenie: "všeobecné IMAP prihlásenie (server, meno, heslo) v tom istom moste" }],
  },
];

export const TRH: Hrac[] = [
  {
    meno: "mautrix (Tulir, Beeper)", skupina: "mosty", odkaz: "https://github.com/mautrix",
    postoj: "Všetky mosty prechádzajú na bridgev2 v Go a menia sa takmer denne; udržiavajú ich ľudia z Beeperu. K AI: mosty samé nič, AI rieši Beeper nad nimi (18. 12. 2026).",
    sledovat: "Či ostanú otvorené pri presune Beeperu do zariadenia; či prijmú naše záplaty (profil, karusely, otvorenie vlákna); nový most Discordu na bridgev2.",
  },
  {
    meno: "Beeper (Automattic)", skupina: "mosty", odkaz: "https://www.beeper.com",
    postoj: "Od 7/2025 mosty v zariadení („On-Device Connections“), cloud podľa siete; Plus 9,99 $ mesačne. Snapchat len v ich uzavretom cloude.",
    sledovat: "Či cloud skončí; ceny; či uzavrie ďalšie konektory.",
  },
  {
    meno: "Beeper Desktop API a MCP", skupina: "ai-agenti", odkaz: "https://developers.beeper.com/desktop-api/mcp",
    postoj: "Od 9/2025 má Beeper Desktop vstavaný MCP server na localhoste: Claude, Cursor a iní agenti čítajú a píšu správy zo všetkých sietí. Len v zariadení a „na osobné použitie“.",
    sledovat: "Či pustia agentov aj z cloudu; aké oprávnenia dajú agentovi (čítať, písať, len koncept). Weft má to isté cez `weft` a koncepty, ktoré neodídu samé.",
  },
  {
    meno: "OpenClaw", skupina: "ai-agenti", odkaz: "https://docs.openclaw.ai",
    postoj: "Vlastný server, ktorý pripája WhatsApp, Telegram, Discord, iMessage a ďalšie k AI agentom: agent je kontakt, ktorému píšeš. Opačný smer ako Weft (Weft: agent pomáha človeku so správami ľudí).",
    sledovat: "Ako rieši bany a súhlas ľudí, ktorým agent odpovedá; či sa z toho stane štandard „agent v chate“.",
  },
  {
    meno: "Meta a AI na WhatsAppe", skupina: "ai-agenti", odkaz: "https://digital-strategy.ec.europa.eu/en/news/commission-opens-antitrust-investigation-metas-new-policy-regarding-ai-providers-access-whatsapp",
    postoj: "Meta od 2026 zakázala vo WhatsApp Business API chatboty, ktorých hlavná služba je AI; Komisia EÚ otvorila 12/2025 vyšetrovanie a 2/2026 navrhla dočasné opatrenia. Vlastnú Meta AI má vo všetkých appkách.",
    sledovat: "Výsledok vyšetrovania: rozhodne, či smú cudzí agenti do WhatsAppu oficiálne.",
  },
  {
    meno: "Matrix.org a Element", skupina: "matrix-dma", odkaz: "https://matrix.org/category/dma/",
    postoj: "Ponúkajú Matrix ako protokol pre prepojenie podľa DMA; kritizovali podmienky WhatsAppu (zmluva pre každý server zvlášť, len EÚ, človek si musí prepojenie zapnúť).",
    sledovat: "Prvé prepojenie WhatsAppu cez Matrix; či podmienky dovolia jedného poskytovateľa pre veľa serverov (dôležité pre Weft Cloud).",
  },
  {
    meno: "WhatsApp: chaty tretích strán (DMA)", skupina: "matrix-dma", odkaz: "https://www.macrumors.com/2026/12/04/whatsapp-group-chats-balsio-europe/",
    postoj: "Jeden na jedného od 11/2025 (BirdyChat, dnes Balsio, a Haiket), skupiny do 20 ľudí od 4. 12. 2026 len s Balsio. Druhá strana si musí chaty tretích strán zapnúť.",
    sledovat: "Hovory (2027–2028), ďalší partneri, podmienky pre malého poskytovateľa.",
  },
  {
    meno: "Messenger (DMA)", skupina: "matrix-dma", odkaz: "https://developers.facebook.com/m/messaging-interoperability",
    postoj: "Meta je strážca brány aj pre Messenger (skupiny mali byť 9/2025, hovory 9/2027), spustenie som k 18. 12. 2026 nenašiel.",
    sledovat: "Prvý partner Messengera; to by bola prvá legálna cesta k Messengeru.",
  },
  {
    meno: "Umbrel", skupina: "domace", odkaz: "https://umbrel.com",
    postoj: "Domáci server ako spotrebič (Umbrel Home, Pro) s obchodom 300+ aplikácií vrátane Ollama a Home Assistant.",
    sledovat: "Kanál pre Weft bez vlastného marketingu: Weft ako aplikácia v ich obchode.",
  },
  {
    meno: "Olares", skupina: "domace", odkaz: "https://github.com/beclab/Olares",
    postoj: "Olares One (12/2025): domáce zariadenie na vlastnú AI pre bežných ľudí; stavia na tom, že modely sa zmenšujú.",
    sledovat: "Či sa domáca AI krabička ujme u bežných ľudí; ich obchod aplikácií.",
  },
  {
    meno: "Home Assistant", skupina: "domace", odkaz: "https://www.home-assistant.io",
    postoj: "Najväčšia komunita domácich serverov; od 2025.8 AI Tasks a lokálne modely cez Ollama na mini PC.",
    sledovat: "Doplnky (add-ons) ako cesta k ľuďom, ktorí už doma server majú.",
  },
];

// Karchi, 18. 12. 2026: what must stand before he looks for people, because alone he can go no further.
export const CIEL: Ciele = {
  veta: "Kým toto nestojí, Weft rastie len Karchiho prácou. Keď stojí, ďalší krok sú ľudia: prví hostia, ktorí platia, a niekto, kto pomôže s mostami.",
  body: [
    {
      meno: "Prehľad o každom moste", stav: "rozpracovane",
      teraz: "Táto stránka: každá platforma proti jednému checklistu, ako sa pripája, ako ide stará história, čo jej chýba a kto to vyrieši; zdravie mostov každých 10 minút.",
      dalej: "Otestovať každú platformu, ktorá je „možná“, a prepísať „nevieme“ na skutočné odpovede; potom napísať mautrixu mailom s týmto prehľadom.",
    },
    {
      meno: "Každý most v jednej logike", stav: "na-rozhodnutie",
      teraz: "Dnes je päť logík: mosty mautrix na bridgev2 (WhatsApp, Meta, naše EduPage a Matrix), starý most Discordu, vlastné Go mosty mailu a Microsoftu, chaty z mailov (konektory) a notifikácie z telefónu. Spoločné majú len to, že každý výsledok je miestnosť Matrixu.",
      dalej: "Rozhodnúť: zmluva je Matrix (rovnaké udalosti a stavy sk.karchi.* pre každú sieť), kód nie. Nové mosty na bridgev2, aby mali rovnaké prihlásenie, stav a históriu; konektory a telefón ostanú zvlášť, lebo nie sú účty.",
    },
    {
      meno: "Celá história Discordu pre Thea", stav: "rozpracovane",
      teraz: "Archív má z Discordu 194 chatov a asi 107 tisíc správ od apríla 2021 (len GET, server, DM a vybrané kanály), prílohy na požiadanie; agent ich číta cez `weft search` a `weft read`.",
      dalej: "Stiahnuť aj ostatné servery a pripraviť ukážku: agent nájde a zhrnie, čo v Discorde čaká na odpoveď. To je Theov problém s inboxom Discordu.",
    },
    {
      meno: "Kalendár a rezervácie hrajú so všetkými sieťami", stav: "na-rozhodnutie",
      teraz: "Rezervačný odkaz, potvrdenie a spôsob (videohovor, hovor, osobne) sú vo Wefte od 15. 12. 2026; časy blokuje rozvrh z EduPage (bez odpadnutých hodín), vlastné udalosti aj odbery .ics, celodenné nie. Odkaz sa dnes otvorí len cez Tailscale.",
      dalej: "Karchi povie, či má byť stránka verejná (dvoriste.xyz/_calendar/book/…). Správca Microsoftu 365 povolí kalendár a stretnutia, aby Teams stretnutie vzniklo naozaj. Potom most matrix-microsoft prečíta obsadené časy z Outlooku a Teams. Každá ďalšia sieť s vlastnými hovormi či stretnutiami sa pripojí na ten istý Spôsob a „Pripojiť sa“.",
    },
    {
      meno: "Dve verzie: Stonebridge (legálne) a Ropebridge (aj neoficiálne mosty)", stav: "rozpracovane",
      teraz: "Každá platforma je rozdelená do Stonebridge (T0 maily a telefón, T1 oficiálne API, otvorené protokoly, DMA) alebo Ropebridge (mautrix mosty a sivá zóna). Stránka drží zbierku skutočných banov s príčinami aj zoznam prípadov na oslovenie a každých 6 h skenuje nové GitHub issues a zmeny ToS.",
      dalej: "Osloviť autorov prípadov s neznámou príčinou (Meta, WhatsApp, Discord, X), zapísať odpovede cez `bun tools/prehlad/bany-pridaj.ts odpoved` a oddeliť inštaláciu Stonebridge od Ropebridge v samotnom Wefte.",
    },
    {
      meno: "Stroj na hosting a ako ho ponúknem", stav: "nezacate",
      teraz: "Weft beží na asuse; hp ho neutiahne (bez SSE4.2, 1,9 GB). Hostia už majú každý vlastné dáta a vlastné mosty. Plány sú rozmyslené (Cloud: Individual, Duo, Family, Company; Managed selfhost; Selfhost), cena podľa toho, koľko kto zaplatí.",
      dalej: "Vybrať stroj (mini PC so 16 GB), spraviť z neho inštaláciu na jeden príkaz a jednu stránku s ponukou; prvého človeka pripojiť ako hosťa na asuse.",
    },
  ],
  preco: [
    { meno: "Každý má mail a ešte jednu sieť", popis: "nikto nepíše len na jednom mieste, takže jedno miesto je výhoda pre každého, nielen pre toho, kto má päť sietí." },
    { meno: "Poriadok, z ktorého sa nechce odísť", popis: "keď ich dáme na jedno miesto a pomôžeme im urobiť v tom poriadok (okná na čítanie, Maily, Odložiť), späť do piatich appiek sa nebudú chcieť vrátiť." },
    { meno: "História ostane ich", popis: "archív a kópia v zariadení prežijú most, ban aj koniec siete." },
  ],
};

/** A network outside Weft with nothing written against it still has one problem: who takes the next step. */
const sKrokom = (s: Siet): Siet =>
  s.problemy.length || s.stav === "vo-wefte" || s.stav === "vo-feede" ? s : {
    ...s,
    problemy: [s.stav === "nie"
      ? { co: "Cesta do Weftu dnes nie je.", kto: "siet", riesenie: "čakať, kým sieť otvorí API, export alebo maily; dovtedy nič" }
      : { co: "Nikto to tu ešte neskúsil.", kto: "my", riesenie: "skúsiť cestu z „Ako je pripojená“ na vlastnom účte a „nevieme“ prepísať na skutočné odpovede" }],
  };

/** Its site, self-description and Terms of Service / Stonebridge-vs-Ropebridge classification. */
const sWebom = (s: Siet): Siet => {
  const o = (O_SEBE as Record<string, { text: string; kde: string; zdroj: string; jazyk?: string; cas: string }>)[s.id];
  return { ...s, most: s.most ?? mostZaznamu(s.id), web: WEBY[s.id] ?? webZaznamu(s.id), oSebe: o?.text ? { text: o.text, kde: o.kde, zdroj: o.zdroj, jazyk: o.jazyk, cas: o.cas } : undefined, tos: tosPreSiet(s), metoda: metodaPreSiet(s.id) };
};

const NAPISANE = [...SIETE, ...PLATFORMY];
const VSETKY = [...NAPISANE, ...dalsie(new Set(NAPISANE.map((s) => s.id)))];

export const KATALOG: Katalog = {
  aktualne: "2026-12-23", body: BODY, protokol: PROTOKOL, siete: VSETKY.map(sKrokom).map(sWebom), metody: METODY, trh: TRH, ciel: CIEL, bany: BANY,
};
