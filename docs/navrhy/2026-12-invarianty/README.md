# Rýchlejší archív cez pravidlá o dátach

Plán z 10. 12. 2026 (Claude Opus 5.5) na review. **Stav: A1 je postavené a nasadené (commit `020abb0`), A2 až A4 čakajú
na review.** Každé číslo tu sa dá zmerať znova: `meranie.ts` v tomto priečinku (návod na jeho prvých riadkoch) na kópii
archive.db z asusu; pokus k A4 `pokus-a4.ts`. Merané 10. 12. 2026 na asuse (Bun, kópia s 295 963 správami a 11 609 chatmi, najlepší z troch
behov po jednom zahriatí).

## Odkiaľ to je

Short „Lean vs $12 server?!“ (YouTube, @arjay_the_dev, 30. 10. 2026): súťaž o najrýchlejšie API pre malú sociálnu sieť
na serveri s 1 vCPU a 2 GB. Jeden účastník v Lean 4 dokázal, že príspevky už ležia v B-strome SQLite v poradí, aké
feed potrebuje. Feed potom číta najnovšie príspevky priamo zo stromu, bez dotazu a bez triedenia (16,7 → 5,4 µs).
Video samo hovorí, že rovnakú optimalizáciu sa dá napísať aj bez Leanu; Lean len dokazuje, že je pre jeho dáta
bezpečná.

Pre Weft z toho berieme postup, nie Lean:

1. **Zmerať** na kópii skutočných dát, nie na odhade (`meranie.ts`).
2. **Pozrieť plán dotazu** (`EXPLAIN QUERY PLAN`): hľadáme `SCAN` veľkej tabuľky, `USE TEMP B-TREE FOR ORDER BY`
   nad celou miestnosťou a `CORRELATED SCALAR SUBQUERY`, ktorý sa počíta pre každý riadok.
3. **Nájsť pravidlo o dátach**, vďaka ktorému sa časť práce dá preskočiť. Rozlišujeme dva druhy:
   - *prepis*: nový dotaz dáva z definície ten istý výsledok pre akékoľvek dáta (A1, A3, A2). Netreba nič
     predpokladať o dátach, stačí dôkaz rovnosti;
   - *predpoklad*: zmena platí len kým platí pravidlo o dátach (napr. „chat má správy zoradené podľa času“). Taký
     predpoklad musí strážiť test alebo kontrola pri zápise, inak ho tichý import raz poruší. V tomto pláne nie je
     žiadny; keď sa objaví, dostane vlastný test.
4. **Dokázať rovnosť** namiesto Leanu: (a) starý a nový kód na tej istej kópii živého archívu dajú bajt po bajte
   ten istý JSON; (b) test v `server/archive/archive.test.ts` s hraničnými prípadmi (rovnaký čas, viac chatov v
   miestnosti, prázdny chat, odkaz na živú miestnosť); (c) kde sa poradie rovnakých časov líšilo aj predtým, najprv
   doplniť jednoznačné poradie a až potom porovnávať.
5. **Nasadiť a zmerať znova** na živej kópii po `tools/deploy-api`.

## Čo sme zmerali

| ⚪ Kód | 🔵 Čo robí Karchi | 🟣 Teraz | 🟤 Príčina v pláne dotazu | 🟡 Návrh |
|---|---|---:|---|---|
| A1 | otvorí Weft, zoznam starých chatov (`/_archive/chats`, najviac raz za minútu) | 290 → **125 ms** | `reach()` prechádzal všetkých 296 tisíc správ | hotové, `020abb0` |
| A2 | posúva sa v dlhej histórii nahor (strana 200 správ) | 55 ms (Discord, 39 503 správ) | číta celú miestnosť a triedi ju (`TEMP B-TREE FOR ORDER BY`) | A2 nižšie |
| A3 | klikne na fotku človeka, karta so štatistikou (`/_archive/stats`) | **251 ms** (miestnosť s exportom z Instagramu, 14 606 správ); 44 ms bez exportu | `min(ts)` mosta sa počíta znova pre každú z 14 tisíc správ | A3 nižšie |
| A4 | Ctrl+K, napíše dve písmená (`/_archive/search`, limit 100) | 60–125 ms („ja“, „to“, „je“, „na“); 6 ms pri zriedkavom slove | vyhodnotí všetkých ~27 tisíc zhôd a až potom ich triedi | A4 nižšie |
| A5 | galéria miestnosti | 17 ms | triedi v JS | nerobiť |

Ďalšie, ktoré nestoja za zmenu: `exportEnds` 112 ms raz za 10 minút; vyhľadanie mailov odhláseného odosielateľa
36 ms; `exportCaps` 6 ms. Index `messages (chat, ts, id)` sme skúsili pre A1: +44 MB, zrýchlenie žiadne, preto nie.

Štatistika aj hľadanie bežia v jednom workeri (`server/archive/query-worker.ts`, „search with stats“), postupne.
Karta za 251 ms preto zdrží aj hľadanie, ktoré príde medzitým.

## A2: strana histórie bez triedenia celej miestnosti

Kde: `server/archive/index.ts` `messages()` (riadok 246, `page`), volaný z `olderMessages`.

Teraz: `WHERE COALESCE(c.room,'archive:'||c.id) = ? … ORDER BY m.ts DESC, m.id DESC LIMIT ?`. Miestnosť má 1 až
niekoľko chatov (napr. `history` + `matrix`), SQLite prečíta všetky ich správy cez `messages_chat_ts` a zotriedi ich.

Pravidlo: index `messages_chat_ts (chat, ts)` je v rámci jedného chatu už zoradený podľa času. Najnovších N správ
miestnosti je vždy medzi najnovšími N správami niektorého z jej chatov. Stačí teda pre každý chat miestnosti vziať
jeho N najnovších (index odzadu, `LIMIT N`) a zlúčiť ich. Je to *prepis*, nič nepredpokladá.

Zmena: najprv `SELECT id FROM chats WHERE COALESCE(room,'archive:'||id) = ?` (+ filter `source` podľa `where`),
potom ten istý dotaz po chatoch s `m.chat = ?` a `LIMIT N`, zlúčenie v TS podľa `(ts DESC, id DESC)`, prvých N.
`HISTORY_VISIBLE` a podmienky `where` ostávajú v dotaze po chatoch.

Dôkaz: stránkovanie celej najväčšej miestnosti a miestnosti s exportom od konca po začiatok (kurzor `before`+`id`
ako vo Wefte) dá starým aj novým kódom tú istú postupnosť id. Test: miestnosť s dvoma chatmi, ktorých správy sa
striedajú a dve majú rovnaký `ts`.

Cieľ: pod 5 ms na stranu pri 39 tisíc správach. Riziko: chat s mnohými rovnakými `ts` (import bez milisekúnd)
triedi len svoju skupinu rovnakých časov, nie celý chat.

## A3: karta človeka bez dotazu pre každý riadok

Kde: `server/archive/core.ts` `roomStats` (riadok 427).

Teraz: pre každú správu exportu sa vyhodnotí
`m.ts < COALESCE((SELECT min(n.ts) … WHERE nc.room = c.room AND nc.source IN ('matrix','bridge')), 1e18)`.
Vnútorný dotaz závisí len od `c.room`, no SQLite ho počíta pre každý riadok (`CORRELATED SCALAR SUBQUERY`):
14 106 riadkov exportu × ~500 správ mosta a Matrixu.

Pravidlo: `min(ts)` mosta a Matrixu je pre miestnosť jedno číslo. Je to *prepis*.

Zmena: spočítať ho raz pre každú miestnosť z `rooms` (alebo ako `WITH floor AS (SELECT nc.room, min(n.ts) … GROUP BY
nc.room)` a `LEFT JOIN`), v hlavnom dotaze porovnať s ním. Rovnako `exportCaps`, ktorý už presne toto počíta pre
všetky miestnosti naraz (6 ms).

Dôkaz: `roomStats` starým a novým kódom pre 30 najväčších miestností a pre zlúčené chaty (viac miestností naraz,
ako ich posiela Weft) dá ten istý JSON. Test: miestnosť bez mosta (`1e18`), miestnosť, kde most siaha pod koniec
exportu.

Cieľ: exportovaná miestnosť pod 30 ms. `NATIVE_DUPLICATE` (pre `messenger-export`) je tiež korelovaný, ale s
rozsahom jednej sekundy cez index, preto ostáva; ak meranie ukáže Messenger miestnosť nad 50 ms, rieši sa zvlášť.

## A4: hľadanie od najnovších, kým nie je 100 výsledkov

Kde: `server/archive/core.ts` `search` (riadok 490), volá ho Ctrl+K (`app/src/main/35-search-new-chat-menus.ts`
`serverSearch`, od dvoch písmen, `limit=100`).

Teraz: FTS nájde všetky zhody (pri „ja“ 27 164), každá sa spojí so správou a chatom, prejde `HISTORY_VISIBLE` a
`NATIVE_DUPLICATE`, potom sa všetky zotriedia podľa `ts` a kód z nich vezme prvých 100. Prerušenie po 100 (`iterate`
a `break`) nepomáha, lebo triedenie musí najprv vidieť všetko.

Pravidlo: výsledok je „100 najnovších zhôd, ktoré prejdú filtrami“. Keď sa správy čítajú v poradí času odzadu a
zhoda sa len overí (`m.rowid IN (SELECT rowid FROM messages_fts WHERE … MATCH ?)`, SQLite si množinu rowid postaví
raz s Bloom filtrom), filtre sa počítajú len po stotú zhodu. Je to *prepis*, potrebuje index `messages (ts)`.

Pokus na kópii (`pokus-a4.ts`: index `messages_ts (ts)`, +4,4 MB, dotaz s `INDEXED BY messages_ts`; ako `meranie.ts`, najlepší z troch
zahriatych behov):

| ⚪ Slovo | 🔵 Teraz | 🟣 Pokus | 🟤 Výsledok |
|---|---:|---:|---|
| ja | 60 ms | 14 ms | rovnaký |
| to | 125 ms | 22 ms | rovnaký |
| je | 67 ms | 14 ms | rovnaká množina, iné poradie dvoch mailov s rovnakým `ts` |
| na | 103 ms | 21 ms | rovnaký |
| zriedkavé (0 zhôd) | 6 ms | **18 ms** | rovnaký, ale pomalší: prejde celý index |

Zmena: (1) najprv jednoznačné poradie v starom kóde (`ORDER BY m.ts DESC, m.id DESC`), aby sa dalo porovnávať;
dnes je poradie rovnakých časov náhodné aj v starom dotaze („je“). (2) Index `messages (ts)` v `db.ts` (`CREATE INDEX
IF NOT EXISTS`, vytvorí sa pri štarte služby; na živom archíve ~2 s). (3) Výber cesty podľa počtu zhôd: `SELECT
count(*) FROM messages_fts WHERE … MATCH ?` (rýchle, len rowid); pod prahom (napr. 2 000) starý dotaz, nad ním nový.
Prah sa určí meraním, nie odhadom.

Dôkaz: 50 najčastejších dvojpísmenových predpôn z archívu a 20 zriedkavých slov, starý (s jednoznačným poradím) a
nový kód dajú ten istý JSON. Test: zhody s rovnakým `ts`, zhoda v skrytej histórii (`history_native`), export nad
`exportCaps`.

Cieľ: žiadne slovo nad 30 ms; zriedkavé nie pomalšie ako dnes.

## Poradie a kedy je fáza hotová

1. **A3** (najväčší rozdiel, najmenšia zmena). Hotové keď: karta pri miestnosti s exportom z Instagramu pod 30 ms v
   `meranie.ts`, porovnanie 30 miestností rovnaké, `bun test server/archive` zelený, nasadené.
2. **A2**. Hotové keď: celé stránkovanie dvoch najväčších miestností rovnaké, strana pod 5 ms, test dvoch chatov.
3. **A4**. Hotové keď: tabuľka vyššie bez riadku nad 30 ms a bez spomalenia zriedkavých slov, porovnanie 70 slov
   rovnaké, index vytvorený aj na živom archíve (kontrola `PRAGMA index_list(messages)`).

Každá fáza je jeden commit do `main`, `bun run check`, `sandbox check`, `tools/deploy-api` a nové meranie na živej
kópii. Cesta späť: `git revert` toho commitu a `tools/deploy-api`; index z A4 nevadí ani starému kódu.

## Mimo tohto plánu

- Klient (otvorenie Weftu, otvorenie chatu, kreslenie inboxu): nezmerané. Ten istý postup sa naň dá použiť, ale
  meranie potrebuje vlastný nástroj (Playwright trace cez `tools/browser-slot` proti `tools/demo`); samostatný plán.
- Mosty (Go) a homeserver: nie sú naše dotazy.
- Žiadny Lean ani iný dokazovač: všetky zmeny tu sú prepisy, ktorým stačí test rovnosti na skutočných dátach.

## Pre recenzenta

Over hlavne: (1) či A2 a A3 sú naozaj prepisy pre *akékoľvek* dáta (viac chatov v miestnosti, `room` NULL vs
`archive:<id>`, `HISTORY_VISIBLE`); (2) či výber cesty v A4 nemôže vrátiť iné výsledky na hranici prahu; (3) či
`meranie.ts` meria tie isté dotazy, aké volá služba (A2 v ňom pevne berie vetvu `c.source != 'matrix'`, teda prvú
stranu miestnosti bez mosta); (4) či niečo v číslach nesedí s tým, čo uvidíš sám (`meranie.ts` na novej kópii).
