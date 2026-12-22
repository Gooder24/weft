# Maily: chcem a nechcem (Inbox Zero vo Wefte)

Návrh z 5. 12. 2026, prerobený 7. 12. podľa Karchiho (Claude Opus 5.5). **Stav: obe fázy postavené 7. 12. 2026 na Karchiho „full send“.** Hlavičky odhlásenia mosty nečítajú pri importe, ale až na O (`unsubscribe/headers`), takže archív sa nemení; kôš robí služba konektorov svojím frontom, nie čistenie v moste.
Klikateľná ukážka je [`ukazka.html`](ukazka.html) (`ukazka.html#2` otvorí krok 2). Keď ju Karchi schváli, je to špecifikácia: kód
preberá jej triedy, texty a klávesy.

## Prečo dnes maily vo Wefte nepíšeš

Nie je to pocit, kód to tak robí. Mailové vlákna Gmailu a Outlooku sú vo Wefte len kópie z archívu
(`archiveOnly`, iba na čítanie) a do inboxu sa dostanú len výnimočne:

- `BOXES` v `app/src/main/23-inbox-panels-shortcuts.ts`: zobrazenie „Maily“ je jediné miesto, kde sú všetky, a
  dostaneš sa doň len cez Ctrl+J → Zobraziť: Maily („never in the inbox“).
- `visibleEntries` ich do inboxu pustí len v troch prípadoch: čaká v nich koncept (`weft draft`), sú v Odložených,
  alebo je celá adresa označená „Práca: do inboxu“ (`workMailNew`; len takýto mail svieti ako neprečítaný a dá sa
  archivovať).
- Všetkým ostatným `archiveFixed` zakáže Archivovať (Ctrl+E) a ručné „Označiť ako neprečítané“; samé od seba
  nesvietia. Pripomenúť (Ctrl+L) sa im dá uložiť a v zobrazení Maily ich potom rozsvieti, do inboxu ich však
  nedostane, lebo `chatEntries` ich vyradí.

Mail teda nie je v slučke, ktorou Karchi prechádza správy. Nevidí, že prišiel, preto naň vo Wefte neodpíše.

Koľko mailov to je (archív na asuse, posledných 30 dní k 5. 12. 2026, len súčty):

| | vlákna | odosielatelia | vlákna od ľudí, s ktorými si si už písal | vlákna, kde si odpísal |
|---|---:|---:|---:|---:|
| Gmail | 512 | 157 | 17 | 3 |
| Outlook | 744 | 34 | 17 | 10 |

Z ~1 250 vlákien za mesiac je od ľudí, s ktorými si korešpondoval, asi 34, teda jedno denne. Zvyšok sú
väčšinou automaty, newslettre a noví odosielatelia. Weft ich z inboxu vynecháva všetky (okrem výnimiek vyššie), a preto s nimi zmizlo aj to jedno
denne, na ktoré treba odpísať.

## Čo je Inbox Zero naozaj

- Merlin Mann, 43 Folders, 2006, a jeho prednáška v Google 2007. Ku každému mailu jedno rozhodnutie:
  **zmazať, delegovať, odpovedať, odložiť, urobiť**. Potom mail z inboxu odchádza (archív, nie kôš).
- „Nula“ nie je počet mailov. Je to čas, ktorý ti v inboxe trávi hlava. Mann v roku 2020 (Wired; podľa
  Wikipédie) povedal, že vlastný inbox prázdny nemá a že ľudia to pochopili príliš doslova: nejde o kontrolu každú hodinu, ani o
  archivovanie každého mailu hneď. Ide o poradie: najprv dôležité, mail v pevných časoch dňa, plánované chvíle
  offline. Kniha „Inbox Zero“ (ohlásená 2009) nikdy nevyšla, v roku 2011 ju zrušil.
- Výskum (Univerzita v Sussexe, 2023, prehľad 62 štúdií za 25 rokov o pracovnom maile) odporúča štyri veci,
  ktoré znižujú stres: povedať, kedy na mail nie si, **pravidelne inbox prejsť (zmazať, roztriediť,
  preusporiadať)**, pracovný mail len na prácu a slušnosť. Prázdny inbox ako cieľ neodporúča.
- Cal Newport (A World Without Email): osobné návyky ako „mail dvakrát denne“ nepomôžu, kým je mail hlavný
  spôsob, ako sa ľudia dohadujú. Pomáha menej nečakaných správ, nie rýchlejšie upratovanie.
- Ľudia na Hacker News (jednotlivé skúsenosti, nie prieskum): viacerí „inbox zero“ ľudia **nemažú, archivujú
  všetko a spoliehajú sa na vyhľadávanie**; inbox je zoznam toho, čo ešte treba spraviť, nie sklad.

Pre Weft z toho plynie: cieľ nie je nula mailov, ale aby v inboxe bolo len to, na čom je Karchi na ťahu, a
aby všetko ostatné malo svoje miesto, kde ho nájde. Weft už má polovicu: Archivovať (Ctrl+E), Pripomenúť
(Ctrl+L), Odložiť (Ctrl+S), okná čítania (dávkovanie podľa Newporta). Chýba prvý krok: **kto smie do inboxu**.

## Ako to riešia iní

| Appka | Ako rozhodne, čo je v inboxe | Čo ľudia chvália | Čo kritizujú |
|---|---|---|---|
| **HEY** (37signals, platená, uzavretá) | **Screener**: prvý mail od nového odosielateľa čaká, kým raz povieš áno/nie. Áno ide do **Imbox** (ľudia), **The Feed** (newslettre, už otvorené, len scrolluješ) alebo **Paper Trail** (účtenky, potvrdenia). Ďalej **Reply Later**, **Set Aside**, **Bubble Up** (vráti sa neskôr). Imbox delí „nové“ a „predtým videné“. | Screener je dôvod, prečo ho ľudia platia; „už sa nebojím otvoriť mail“; po roku 30–40 vecí denne → menej než 10 (Bryan Clark). Kto odišiel, Screener si postavil inde (pravidlami vo Fastmaile) | rozhodovanie stojí čas, keď píše veľa nových ľudí („Screener ma stojí veľa času“, HN); The Feed sa zle číta; slabé vyhľadávanie; bez IMAP; pravidlá sú po odosielateľoch (jednotlivý mail sa dá presunúť len ručne); cena 99 $ ročne |
| **Inbox by Gmail** (Google, 2014–2019) | **Bundles**: automaty zoskupené podľa témy (Nákupy, Cestovanie, Propagácie), jeden riadok za skupinu, celá skupina sa dala zametať naraz; **Done** namiesto archivovania, **Snooze**, **Pin** | ľudia za ním smútia dodnes: kombinácia Bundles + Done + Snooze ako jeden postup; Gmail prevzal Snooze, Nudges a Smart Reply, Bundles nie | Google ho zrušil; kritici: odovzdáš kontrolu nad triedením stroju |
| **Superhuman** (platená, uzavretá) | **Split Inbox**: inbox rozdelený na pruhy (Dôležité, Ostatné, vlastné podľa odosielateľa); **E** = Hotovo, **H** = pripomenúť, aj „len ak neodpíše“ | rýchlosť, klávesnica, pripomienka „ak neodpíše“ je podľa Computerworldu jedna z najužitočnejších funkcií | 30 $ mesačne; pruhy treba nastaviť ručne podľa adries |
| **Spark** | **Smart Inbox**: Ľudia / Upozornenia / Newslettre, **Gatekeeper** (pustiť nového odosielateľa) | lacný, zadarmo základ | AI a cenníky sa menia |
| **Shortwave** (len Gmail) | **Bundles** ako Inbox by Gmail + AI zhrnutia | pre ľudí, čo Inbox chýbal | AI zhrnutia; len Gmail |
| **Outlook** | **Focused / Other**: Microsoft sám rozhodne, ktoré maily sú „Focused“ (Graph `inferenceClassification`) | nič nenastavuješ | občas skryje dôležité, ľudia nevedia prečo |
| **Gmail: Spravovať odbery** (Google, od júla 2025, postupne) | zoznam odosielateľov podľa toho, koľko posielajú, s počtom mailov za posledné týždne; klik na odosielateľa ukáže jeho maily; **Odhlásiť** pošle žiadosť za teba alebo otvorí ich stránku | jedno miesto na všetky odbery | ďalšie maily idú do spamu a odhlásenie môže trvať pár dní (Google sám); blokovanie odosielateľa neodhlási; zatiaľ nie všade |
| **Beeper** (vzor Weftu pre chaty) | aktívny chat = neprečítaný alebo nearchivovaný; **Archive** je len v Beeperi a chat sa vráti s novou správou; **Low Priority** stlmí natrvalo; **Remind Me** | jednoduché, rovnaké pre všetky siete | mail nemá |
| **Inbox Zero** (open source, elie222, AGPL) | AI pravidlá písané po slovensky/anglicky, **Reply Zero** (na čo máš odpísať a čo čaká na odpoveď), blokovanie studených mailov, hromadné odhlásenie | open source, dá sa hostiť sám | posiela maily do AI modelu; recenzie len zo spustenia (Product Hunt) |

Spoločné u všetkých, čo fungujú:

1. **Rozhoduje sa o odosielateľovi, nie o každom maile.** Raz a natrvalo (HEY, Superhuman, Spark).
2. **Automaty majú vlastné miesto, kde ich nájdeš, a nesvietia** (Feed, Paper Trail, Bundles).
3. **Hotovo nie je zmazanie** a vlákno sa vráti, keď niekto odpíše (Beeper, Inbox by Gmail).
4. **Odložiť s návratom**, ideálne „len ak neodpíše“ (Superhuman, HEY Bubble Up).
5. Kde to zlyháva: rozhodovanie stojí čas (HEY), stroj skryje dôležité bez vysvetlenia (Outlook Focused, Inbox
   by Gmail), čítanie newslettrov v nekonečnom zozname (The Feed).

## Návrh pre Weft (podľa ukážky)

Karchi 7. 12. 2026 odmietol prvú verziu (štyri kopy, Weft navrhuje, kam odosielateľ patrí) a chce jednoduchšie:
otvorí si všetko, čo prišlo, a pri každom type mailu povie, či ho chce, alebo nechce. Videné sa už neukáže,
v nastaveniach si pozrie všetky alebo len nové a môže zrušiť odber; čo príde aj potom, ide rovno do koša.

### 1. Maily: všetko, čo prišlo

Dnešné zobrazenie „Maily“ (Ctrl+J → Zobraziť: Maily, a nové tlačidlo „Maily · N nových“ v hlavičke inboxu) sa
stane miestom, kde je všetka nová pošta od odosielateľov, o ktorých Karchi ešte nerozhodol:

- jeden riadok je jeden **odosielateľ (adresa)**, nie jeden mail: „typ správ“ je adresa, z ktorej chodí. E-shop
  posiela novinky z `novinky@` a objednávky z `objednavky@`, sú to dva riadky a každý sa rozhodne zvlášť;
- riadok ukazuje počet nových mailov a predmet najnovšieho, panel vpravo všetky jeho nové maily a jednu vetu,
  čo Weft o odosielateľovi vie („človek · odpísal si mu 12. 11.“, „hromadný mail · odhlásenie jedným klikom“,
  „noreply · odhlásenie neponúkajú“); poradie je podľa času, nič sa nepreskupuje;
- **videné zmizne**: keď Karchi odíde z odosielateľa (šípka, klik, späť do inboxu) alebo stlačí Videné
  (Ctrl+E), jeho maily sú videné a v „Len nové“ sa už neukážu.
  Od 22. 12. je videný aj každý mail, ktorý kdekoľvek otvorí (Ctrl+é, Ctrl+K, aj mimo okna): do inboxu už nepríde. Keď od neho príde niečo nové, riadok sa vráti.

### 2. Chcem a nechcem

| Kláves | Čo | Čo sa stane |
|---|---|---|
| **C** | Chcem v inboxe | jeho nové maily idú do inboxu medzi chaty (riadok s predmetom a ikonou mailu), ďalšie pôjdu rovno tam, neprečítané ako chat |
| **N** (aj **O**) | Nechcem | jeho maily sa už neukážu ani v inboxe, ani v Mailoch; Weft sa od neho odhlási (nižšie) a jeho maily idú do koša, od 22. 12. aj staré; kópia ostane v archíve a vo vyhľadávaní |
| **Ctrl+E** | Videné | nič nerozhodne, len zmizne, kým nepríde niečo nové |

Rozhodnutie platí pre adresu na všetkých zariadeniach. Mail v inboxe hovorí, prečo tam je („maily
od … chceš od 2. 12.“). Adresy „Práca: do inboxu“ (`sk.karchi.work`) sú Chcem bez pýtania, ako dnes.

### 3. Nechcem sa aj odhlási (13. 12. 2026)

Pôvodne boli Nechcem (N) a Zrušiť odber (O, okno a Enter) dve voľby. Karchi ich 13. 12. spojil do jednej, ako to robia
iné nástroje: Gmail (Spravovať odbery: odhlási a ďalšie maily pošle do spamu), Superhuman (Ctrl+U: odhlási, ďalšie do
spamu), Clean Email (Unsubscriber: odhlási a ďalšie do koša), Inbox Zero (odhlási a ďalšie archivuje, bez odkazu
„Block“), Leave Me Alone (odhlási a blokuje). Všetky odhlasujú len cez hlavičku `List-Unsubscribe`; stránky, kde
treba klikať, riešia buď vôbec (Superhuman), alebo agentom s prehliadačom a modelom (gmail-ai-unsub), čo je krehké.

Nechcem teda urobí všetko naraz, bez okna. Služba konektorov na asuse ho vezme o 2 minúty (Chcem dovtedy nič nepošle)
a podľa hlavičky najnovšieho mailu:

- **jedným klikom** (`List-Unsubscribe-Post`, RFC 8058): pošle žiadosť sama;
- **mailom** (`mailto:`): pošle krátky mail z toho istého účtu;
- **skupina** (Google Groups, Mailman, Sympa): neodíde, lebo by prestali chodiť maily všetkých ľudí zo skupiny, nielen
  od tohto odosielateľa (Karchiho WCA odosielatelia píšu cez skupinu delegátov). V Nastaveniach je „Odísť zo skupiny“;
- **len stránka**: nič neotvára; v Nastaveniach je „Otvoriť ich stránku“;
- **neponúkajú**: nič.

Vo všetkých prípadoch: čo od tej adresy príde po Nechcem, Weft presunie v Gmaile do koša (Outlook: Odstránené
položky). Archív Weftu si kópiu nechá, takže to nájde vo vyhľadávaní. Odhlásenie môže trvať pár dní (Google od
hromadných odosielateľov žiada vybaviť ho do 48 hodín); kôš pokryje aj tie dni.

Od 22. 12. 2026 (Karchi: „vymazávať automaticky tie predošlé emaily“) idú do koša aj maily spred Nechcem, raz pre každé
rozhodnutie. V schránke ostanú maily s prílohou, objednávky a faktúry a ľudia, ktorí píšu cez skupinu.

### 4. Nastavenia → Maily

- **Samo od seba** (22. 12. 2026): „Maily s kódom do koša“ (overovacie kódy a prihlasovacie odkazy hodinu po príchode;
  kód zásielky, karty či eSIM nie) a „Automaticky preposielať“ (od adresy alebo @domény, prípadne so slovami v predmete,
  na e-mail; každý mail raz, mail s kódom nikdy).

- **Zobrazenie Maily ukazuje: Len nové / Všetky.** Všetky ukáže aj videné maily nerozhodnutých odosielateľov
  (sivou), napríklad keď Karchi niečo hľadá.
- **Odosielatelia**: zoznam všetkých s filtrom Všetci / Chcem / Nechcem / Nerozhodnutí (klávesy 1–4), pri každom
  stav s dátumom a počet mailov; pri Nechcem aj ako odhlásenie dopadlo a „2 maily → kôš“. Vybraný riadok ukáže
  najnovšie maily, Enter všetky. C / N rozhodnutie zmení (aj späť z Nechcem na Chcem). Odhlásenie sa vrátiť nedá
  (žiadosť už odišla), Chcem len prestane posielať maily do koša.

### 5. Prvé spustenie

Ako „nové“ sa ráta pošta posledných 7 dní; staršia je rovno videná (inak by Karchi začínal s ~1 250 vláknami za
mesiac). Ľudí, s ktorými si písal, Weft sám nerozhodne, len to povie v ich riadku.

## Čo treba postaviť

1. **Account data**
   - `sk.karchi.mail.senders`: `{ "<adresa>": { kind: "want" | "hide" | "unsub", since, unsubAt?, how? } }`.
   - `sk.karchi.mail.seen`: `{ "<adresa>": <čas posledného videného mailu> }`. Jedno číslo na adresu, nie zoznam mailov.
   - `sk.karchi.mail`: `{ show: "new" | "all" }`.
2. **Klient** (`app/src/main/`)
   - Zobrazenie Maily po odosielateľoch s klávesmi z ukážky.
   - Tlačidlo v hlavičke inboxu.
   - Mail od „want“ v inboxe ako dnes `workMailNew`, teda neprečítaný, archivovateľný a s Odpovedať.
   - `archiveFixed`, `chatEntries` a `visibleEntries` pustia aj tieto maily.
   - Nastavenia → Maily.
3. **Mosty** (matrix-gmail, matrix-microsoft)
   - Pri importe uložiť `List-Unsubscribe` a `List-Unsubscribe-Post`. Gmail ich má v stiahnutom `BODY.PEEK[]`, Outlook cez Graph `internetMessageHeaders`.
   - Archív dnes drží len odosielateľa, predmet, čas, text a prílohy, žiadne hlavičky.
   - `POST /unsubscribe/<login>`: odošle jedným klikom (cez `public-net`, len verejné adresy) alebo `mailto:` cez SMTP/Graph. Pre stránku vráti adresu pre prehliadač.
   - **Kôš**: pravidlo „adresa → kôš“ v dnešnom čistení (`matrix-gmail cleanup` každých 5 minút, s auditom). Pre Outlook to isté cez Graph do Odstránených položiek. Nikdy vyprázdniť kôš.
   - Počet presunutých mailov pre Nastavenia.
4. **Testy** proti falošnému odosielateľovi: nič neodíde skutočnej firme ani človeku.

Fázy:

1. Klient a account data: Maily po odosielateľoch, Chcem, Nechcem, videné, Nastavenia.
2. Zrušiť odber a kôš v mostoch.

## Zdroje

- Merlin Mann: [Wikipedia](https://en.wikipedia.org/wiki/Merlin_Mann),
  [Wired 2020](https://www.wired.com/story/everything-you-thought-you-knew-about-inbox-zero-is-wrong/), jeho zhrnutie v
  [Observador](https://observador.pt/2020/01/12/afinal-ter-a-caixa-de-email-com-zero-mensagens-por-ler-pode-nao-ser-assim-tao-produtivo/)
  (pôvodne Wired), [MIT Sloan: Inbox Zero, is it worth the effort?](https://sloanreview.mit.edu/?p=17874)
- [Univerzita v Sussexe, 2023](https://www.sussex.ac.uk/news/research?id=61721)
- Cal Newport: [Scott H. Young o A World Without Email](https://www.scotthyoung.com/blog/2021/04/05/world-without-email/),
  [Art of Manliness #689](https://www.artofmanliness.com/career-wealth/career/podcast-689-email-is-making-us-miserable-heres-what-to-do-about-it/)
- HEY: [funkcie](https://hey.com/features/), [Bryan Clark: rok s HEY](https://world.hey.com/bryanjclark/a-year-ish-of-hey-3ab76688),
  [z HEY do Fastmailu](https://dev.to/borama/moving-from-hey-to-fastmail-phe),
  [The Sweet Setup](https://thesweetsetup.com/hey-email-disrupted-my-email-workflow/),
  [Salem Smith](https://salemsmith.substack.com/p/so-i-tried-hey-email),
  HN: [Saying Good Bye to Hey.com](https://news.ycombinator.com/item?id=27218295),
  [Basecamp's email rebellion](https://news.ycombinator.com/item?id=23527499)
- [Inbox by Gmail (Wikipedia)](https://en.wikipedia.org/wiki/Inbox_by_Gmail),
  [Google: čo z Inboxu prešlo do Gmailu](https://blog.google/products-and-platforms/products/gmail/inbox-signing-find-your-favorite-features-new-gmail/)
- Superhuman: [Computerworld](https://www.computerworld.com/article/1635565/superhuman-email-app.html),
  [Zapier](https://zapier.com/blog/superhuman-email)
- Spark a Shortwave: [Clean Email: Shortwave](https://clean.email/blog/email-clients/shortwave-review),
  [Clean Email: Spark](https://clean.email/blog/ai-for-work/spark-mail-ai-review)
- Gmail: [Spravovať odbery](https://support.google.com/mail/answer/15621070?hl=en),
  [Google blog, júl 2025](https://blog.google/products/gmail/new-manage-subscriptions-unsubscribe/),
  [pravidlá pre odosielateľov (48 hodín, jedným klikom)](https://support.google.com/mail/answer/15263077?hl=en),
  [RFC 8058: odhlásenie jedným klikom](https://www.rfc-editor.org/rfc/rfc8058)
- [Beeper: inbox](https://help.beeper.com/inbox-tips-and-tricks-all-apps-guide)
- [Inbox Zero (open source)](https://github.com/elie222/inbox-zero)
- HN o archivovaní: [Archive or Delete?](https://news.ycombinator.com/item?id=45826596),
  [Inbox Zero means everything is in Archive](https://news.ycombinator.com/item?id=31191237)
