# Rýchlejší archív cez pravidlá o dátach

Plán z 10. 12. 2026 (Claude Opus 5.5), zreviewovaný GPT Sol 6.1 v ten istý deň (verdikt „OK po uvedených zmenách“,
zmeny sú zapracované nižšie a označené *review*). **Stav: všetky štyri sú postavené a nasadené (10. 12. 2026):
A1 `020abb0`, A3 `cf24c6d` (poradie) a `10f5aca`, A2 `373aeea`, A4 `4a50bd0` (poradie) a `c1241fc`.** Každé číslo tu sa dá zmerať znova: `meranie.ts` v tomto priečinku (návod na jeho prvých riadkoch) na kópii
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
| A2 | posúva sa v dlhej histórii nahor (strana 200 správ) | 55 → **0,7 ms** (Discord, 39 503 správ; živá odpoveď služby 58 → 6 ms) | čítal celú miestnosť a triedil ju (`TEMP B-TREE FOR ORDER BY`) | hotové, `373aeea` |
| A3 | klikne na fotku človeka, karta so štatistikou (`/_archive/stats`) | 251 → **13 ms** (miestnosť s exportom z Instagramu, 14 606 správ; živá odpoveď služby 262 → 19 ms); 44 ms bez exportu | `min(ts)` mosta sa počítal znova pre každú z 14 tisíc správ | hotové, `10f5aca` |
| A4 | Ctrl+K, napíše dve písmená (`/_archive/search`, limit 100) | 60–125 → **najviac 25 ms** (50 predpôn, priemer 12 ms; živá odpoveď 75–203 → 17–39 ms); zriedkavé slovo 6 → 0,2 ms | vyhodnotil všetkých ~27 tisíc zhôd a až potom ich triedil | hotové, `c1241fc` |
| A5 | galéria miestnosti | 17 ms | triedi v JS | nerobiť |

Ďalšie, ktoré nestoja za zmenu: `exportEnds` 112 ms raz za 10 minút; vyhľadanie mailov odhláseného odosielateľa
36 ms. Index `messages (chat, ts, id)` sme skúsili pre A1: +44 MB, zrýchlenie žiadne, preto nie.

Štatistika aj hľadanie bežia v jednom workeri (`server/archive/query-worker.ts`, „search with stats“), postupne.
Karta za 251 ms preto zdrží aj hľadanie, ktoré príde medzitým.

## A2: strana histórie bez triedenia celej miestnosti

Kde: `server/archive/core.ts` `historyPage`, volá ho `messages()` v `server/archive/index.ts` (`page`).

Predtým: `WHERE COALESCE(c.room,'archive:'||c.id) = ? … ORDER BY m.ts DESC, m.id DESC LIMIT ?`. Miestnosť má 1 až
niekoľko chatov (napr. `history` + `matrix`), SQLite prečíta všetky ich správy cez `messages_chat_ts` a zotriedi ich.

Pravidlo: index `messages_chat_ts (chat, ts)` je v rámci jedného chatu už zoradený podľa času. Najnovších N správ
miestnosti je vždy medzi najnovšími N správami niektorého z jej chatov. Stačí teda pre každý chat miestnosti vziať
jeho N najnovších (index odzadu, `LIMIT N`) a zlúčiť ich. Je to *prepis*, nič nepredpokladá.

Zmena: najprv `SELECT id FROM chats WHERE COALESCE(room,'archive:'||id) = ?`, potom jeden dotaz, ktorý zlúči chaty
v SQLite: `SELECT * FROM (<page s m.chat = ?1 … LIMIT N>) UNION ALL SELECT * FROM (<… ?2 …>) … ORDER BY ts DESC, id
DESC LIMIT N`. `HISTORY_VISIBLE`, podmienka `where` a kurzor `before`/`id` ostávajú v každom poddotaze *pred* jeho
`LIMIT`.

*Review:* zlúčenie nesmie byť v TypeScripte. SQLite rozlišuje časy `9007199254740992` a `9007199254740993`, Bun ich
bez `safeIntegers` číta ako to isté číslo, a archív také časy pozná (test „timestamps past 2^53“ v
`server/archive/archive.test.ts`). Protipríklad: dva chaty, limit 1, novšia správa s id `a`, staršia `z`: SQL vráti
`a`, zlúčenie v TS `z`. Porovnávanie id by navyše muselo byť `BINARY`, nie `localeCompare`. V SQLite odpadá oboje.

Dôkaz: stránkovanie celej najväčšej miestnosti a miestnosti s exportom od konca po začiatok (kurzor `before`+`id`
ako vo Wefte) dá starým aj novým kódom tú istú postupnosť id, a to pre všetky štyri podmienky, s ktorými `page`
volá `messages`/`olderMessages` (`local=1`, `c.source != 'matrix'`, `c.source = 'bridge'`, exporty pod `floor`).
Recenzent tak prešiel 267/267 strán dvoch najväčších miestností a 8/8 vetiev. Testy: miestnosť s dvoma chatmi,
ktorých správy sa striedajú a dve majú rovnaký `ts`; časy nad 2^53 z protipríkladu vyššie.

Postavené: miestnosť s jedným chatom číta priamo, s 2 až 50 chatmi cez `UNION ALL`, nad 50 (SQLite dovolí 500
častí; živé miestnosti majú najviac 4) starým dotazom. Namerané: 94 miestností (10 najväčších, všetky s 3 a viac
chatmi, 60 s dvoma) po stranách od konca po začiatok vo všetkých štyroch vetvách, 19 313 strán a 556 206 riadkov,
žiadny rozdiel (`overenie/a2/pages.ts`, lokálne); strana 0,7 ms, dvadsiata do hĺbky 0,3 ms.

Cieľ: pod 5 ms na stranu pri 39 tisíc správach. Riziko: chat s mnohými rovnakými `ts` (import bez milisekúnd)
triedi len svoju skupinu rovnakých časov, nie celý chat.

## A3: karta človeka bez dotazu pre každý riadok

Kde: `server/archive/core.ts` `roomStats` (riadok 427).

Teraz: pre každú správu exportu sa vyhodnotí
`m.ts < COALESCE((SELECT min(n.ts) … WHERE nc.room = c.room AND nc.source IN ('matrix','bridge')), 1e18)`.
Vnútorný dotaz závisí len od `c.room`, no SQLite ho počíta pre každý riadok (`CORRELATED SCALAR SUBQUERY`):
14 106 riadkov exportu × ~500 správ mosta a Matrixu.

Pravidlo: `min(ts)` mosta a Matrixu je pre miestnosť jedno číslo. Je to *prepis*.

Zmena: v SQL ako `WITH floor AS (SELECT nc.room, min(n.ts) AS ts FROM messages n JOIN chats nc ON nc.id = n.chat
WHERE nc.source IN ('matrix','bridge') AND nc.room IS NOT NULL GROUP BY nc.room)` a `LEFT JOIN floor ON floor.room =
c.room`, porovnanie `m.ts < COALESCE(floor.ts, 1e18)`; ostatné filtre bezo zmeny.

*Review:* (1) Kľúčom je surové `c.room`, nie `COALESCE(room,'archive:'||id)`: chat exportu s `room` NULL dnes hranicu
nemá, so zámenou kľúča by ju dostal od natívneho chatu s rovnakou náhradnou identitou (fixture: 1 správa → 0).
(2) Hranica ostáva v SQL, nie v mape v TS, z toho istého dôvodu ako v A2 (2^53: v SQL 1, cez `number` 0).
`exportCaps` sa preto nepoužije. (3) Už dnes je poradie rovnakých časov náhodné (`ORDER BY m.ts`) a medián odpovedí
závisí od susedstva správ: `(čas, me)` = `(0,0) (10,1) (10,0) (20,1)` dá mediány `[0, 10]`, po zámene dvoch v čase 10
`[null, 0]`. Prvý commit A3 preto len zmení poradie na `ORDER BY m.ts, m.id` (referencia), druhý zrýchli a porovnáva
sa s referenciou.

Dôkaz: `roomStats` referenciou a novým kódom pre 30 najväčších miestností a pre zlúčené chaty (viac miestností
naraz, ako ich posiela Weft) dá ten istý JSON (recenzent: celá postupnosť riadkov rovnaká pre 30/30). Testy:
miestnosť bez mosta (`1e18`), most pod koncom exportu, export s `room` NULL vedľa natívneho chatu, hranica nad 2^53,
rovnaké časy od oboch strán.

Cieľ: exportovaná miestnosť pod 30 ms. `NATIVE_DUPLICATE` (pre `messenger-export`) je tiež korelovaný, ale s
rozsahom jednej sekundy cez index, preto ostáva; ak meranie ukáže Messenger miestnosť nad 50 ms, rieši sa zvlášť.

## A4: hľadanie od najnovších, kým nie je 100 výsledkov

Kde: `server/archive/core.ts` `search` (riadok 490), volá ho Ctrl+K (`app/src/main/35-search-new-chat-menus.ts`
`serverSearch`, od dvoch písmen, `limit=100`).

Predtým: FTS nájde všetky zhody (pri „ja“ 27 164), každá sa spojí so správou a chatom, prejde `HISTORY_VISIBLE` a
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

Zmena, ako je postavená: (1) najprv jednoznačné poradie v starom kóde (`ORDER BY m.ts DESC, m.id DESC`), aby sa
dalo porovnávať; dovtedy bolo poradie rovnakých časov náhodné („je“). (2) Index `messages_ts (ts)` v `db.ts` (`CREATE
INDEX IF NOT EXISTS`, vytvorí sa pri štarte služby). (3) FTS sa vyhodnotí raz: `SELECT count(*),
json_group_array(rowid) FROM messages_fts WHERE messages_fts MATCH ?`; druhý dotaz berie zhody cez `m.rowid IN (SELECT
value FROM json_each(?))`. Od 1000 zhôd (`SEARCH_WALK`, určené meraním: pri 300 bolo jedno slovo o 1,7 ms pomalšie,
pri 1000 žiadne) ide po `messages_ts` odzadu (`INDEXED BY`), pod prahom triedi zhody ako predtým; bez indexu (starý
archív) vždy triedi. (4) Koniec exportu sa pýta len pre miestnosti nájdených zhôd, nie `exportCaps` pre všetky
(6 ms pri každom hľadaní). (5) Nový index zmenil plán dvom iným dotazom, preto majú poradie pevné: zoznam starých
chatov `CROSS JOIN` (inak 125 → 352 ms), odhlásenie odberu `NOT INDEXED` (inak 36 → 74 ms). Plány všetkých 76
dotazov z testov sme porovnali s indexom a bez neho.

*Review:* (1) Tabuľka vyššie meria obe cesty zvlášť, nie celé volanie s počítaním: s jednoznačným poradím a
počítaním vyšlo „to“ 32 ms (nová cesta 23 ms, počítanie 8 ms; s `LIMIT 2000` v počítaní 7 ms) a 9 z 50 častých
predpôn bolo nad 30 ms. Cieľ sa preto meria na celom volaní a je o niečo voľnejší (nižšie). (2) Výsledok prepínača od
počtu zhôd nezávisí (recenzent: 50/50 predpôn rovnaký JSON), no testy pokryjú oba smery pri `T−1`, `T`, `T+1` a
limity 1, 100 a 500. (3) Index na kópii: 1,6 s, +4 435 968 B, proces najviac ~36 MiB. Pred nasadením sa skúsi štart
služby s indexom v jej limite pamäte (`systemd-run --user -p MemoryMax=384M` na kópii) a súbežná štatistika s
hľadaním v jednom workeri.

Dôkaz: 50 najčastejších dvojpísmenových predpôn z archívu a 20 zriedkavých slov (aj s niekoľkými zhodami), starý
(s jednoznačným poradím) a nový kód dajú ten istý JSON. Testy: zhody s rovnakým `ts`, zhoda v skrytej histórii
(`history_native`), export nad `exportCaps`, časté zhody, ktoré filtre takmer všetky vyradia.

Cieľ (celé volanie s počítaním): žiadna z 50 predpôn nad 40 ms a žiadne slovo pomalšie ako dnes.

Namerané: 137 slov (50 predpôn, zriedkavé, stredné, dvojice, bez zhody) pri limitoch 1, 100 a 500 dá ten istý JSON
ako referencia, s indexom aj bez neho a s prahom 1 aj nekonečným. Predpony najviac 24,9 ms (priemer 11,7; predtým
126,4 a 79,3), dvojice slov 32,8 (94,3), zriedkavé 0,2 (7,5), bez zhody 0,0 (6,3); žiadne slovo pomalšie. Štart s
tvorbou indexu v limite 384M: 1,5 s, proces najviac 82 MB; štatistika a dve hľadania naraz 106 ms.

## Poradie a kedy je fáza hotová

Poradie A3 → A2 → A4 recenzent potvrdil.

1. **A3** (najväčší rozdiel, najmenšia zmena). Hotové keď: karta pri miestnosti s exportom z Instagramu pod 30 ms v
   `meranie.ts`, porovnanie 30 miestností s referenciou `(ts, id)` rovnaké, testy z A3 v `bun test server/archive`
   zelené, nasadené.
2. **A2**. Hotové keď: celé stránkovanie dvoch najväčších miestností rovnaké vo všetkých štyroch vetvách, strana pod
   5 ms, testy dvoch chatov a časov nad 2^53 zelené.
3. **A4**. Hotové keď: 50 predpôn celým volaním pod 40 ms a žiadne slovo pomalšie ako dnes, porovnanie 70 slov
   rovnaké, štart s indexom prešiel v limite 384M, index je aj na živom archíve (kontrola `PRAGMA
   index_list(messages)`).

`meranie.ts` meria funkcie, nie celú odpoveď HTTP ani čakanie vo workeri. Pri každej fáze sa preto po nasadení
zmeria aj odpoveď služby (`curl -w '%{time_total}'` na `/_archive/stats`, `/_archive/search` a stranu histórie s
tokenom archívu) a pri A3 a A4 súbežná štatistika s hľadaním.

Každá fáza je jeden commit do `main` (A3 dva: referencia a zrýchlenie), `bun run check`, `sandbox check`, `tools/deploy-api` a nové meranie na živej
kópii. Cesta späť: `git revert` toho commitu a `tools/deploy-api`; index z A4 nevadí ani starému kódu.

## Mimo tohto plánu

- Klient (otvorenie Weftu, otvorenie chatu, kreslenie inboxu): nezmerané. Ten istý postup sa naň dá použiť, ale
  meranie potrebuje vlastný nástroj (Playwright trace cez `tools/browser-slot` proti `tools/demo`); samostatný plán.
- Mosty (Go) a homeserver: nie sú naše dotazy.
- Žiadny Lean ani iný dokazovač: všetky zmeny tu sú prepisy, ktorým stačí test rovnosti na skutočných dátach.

## Review (GPT Sol 6.1, 10. 12. 2026)

Zadanie recenzentovi: (1) či A2 a A3 sú prepisy pre *akékoľvek* dáta; (2) či výber cesty v A4 nemôže vrátiť iné
výsledky na hranici prahu; (3) či `meranie.ts` meria to, čo volá služba; (4) či čísla sedia.

Výsledok: čísla sedia (jeho beh na čerstvej kópii: A1 131 ms, A2 55 ms, A3 251 ms, A4 63–127 ms, nulová zhoda 7 ms).
Jeden blocker (zlúčenie A2 v TS pri časoch nad 2^53) a štyri veci na opravu (poradie v štatistike A3, kľúč a typ
hranice A3, cena prepínača A4, skúšky celého procesu a všetkých vetiev); všetky sú zapracované vyššie. Verdikt:
„Plán je OK po uvedených zmenách.“
