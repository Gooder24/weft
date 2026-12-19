# Weft len v TypeScripte a Ruste

Plán, ako prepísať samotný Weft (klienta, desktopovú appku, služby na serveri, CLI, nástroje a testy) do čo
najmenej jazykov a variácií. Mosty sú v Go a ostávajú v Go (rozhodnutie z 30. 11.): mautrix, `matrix-edupage`,
`matrix-matrix`, a do Go prejdú aj Weftove posledné mosty v Pythone, Gmail a Outlook s Teams. Napísané a schválené
30. 11. 2026 (Karchi: cieľ je stabilná, predvídateľná verzia v jednom štýle, nie zmiešanina). Fáza 0 je hotová
30. 11., fázy 1 až 4 1. 12. (klient v typovanom TS, `deploy-app` s `--check`, `--back`, `--restore`), 6 a 7 2. 12.
(nástroje a testy na Buni; Gmail a Outlook s Teams bežia na asuse v Go). 5a je overená (Tauri na Windowse, CI zelené) a
čaká na Karchiho dve áno: vydanie do release `windows` a tiché odinštalovanie Electronu u priateľov. 5b čaká na
stabilné Tauri 3. Z 8 je preč mŕtvy kód na asuse a Python mosty v repe; units `*.bak-python` a Python súbory na
asuse sú od 16. 12. v `backups/python-20261216/` a cesty späť z nasadzovacích skriptov preč,
`desktop/*.js` a Electron v CI po 5b. Každá fáza končí celá, takže medzi fázami je časť, ktorej
sa týkala, už len v novom jazyku.

## Hlavná myšlienka

Prepis mení jazyk, nie dáta, API ani vzhľad. Každá služba po prepise počúva na tom istom porte, odpovedá na tie
isté cesty a číta tie isté súbory a account data. Preto sa dá meniť po jednej službe, každá výmena je jeden commit,
staré testy ju overia ako čiernu skrinku a cesta späť je `git revert` a starý unit.

Cieľový stav: **TypeScript (strict) na Buni** pre všetko na serveri a v prehliadači, **Rust** len pre desktopovú
appku, **Go** len v mostoch. Jedna sada nástrojov:

| Čo | Jedna voľba | Namiesto dnešného |
|---|---|---|
| jazyk | TypeScript `strict`, typy odvodené, žiadne `any` | JS, Python, CJS/MJS testy |
| runtime služieb, CLI, nástrojov, testov | Bun | Python 3, Node |
| HTTP server | `Bun.serve` s `routes`, bez frameworku | `ThreadingHTTPServer` v každej službe zvlášť |
| malé služby | jeden proces `weft-api` (R3) | 8 Python unitov |
| databáza | `bun:sqlite` (tie isté súbory, napr. `archive.db`) | `sqlite3` |
| Matrix | jeden vlastný typovaný modul pre klienta, služby aj CLI | ručné volania v app.js, `matrix.ts` v connect, `urllib` v každej službe |
| balíčky | jeden `package.json`, `tsconfig.json`, `bun.lock` v koreni repa; desktop má navyše `desktop/Cargo.toml` | `server/connect`, `server/priamo`, `desktop`, `tests/accessibility` každý zvlášť |
| kontrola | `bun run check` = `tsc` + `bun test` (aj v CI); desktop `cargo test` | rôzne skripty v Pythone a Node |
| testy v prehliadači | `puppeteer-core` v TypeScripte cez `tools/browser-slot`, `/usr/bin/chromium` (testy ho už mali; desktop ho v CI ovláda priamo cez DevTools protokol) | `.cjs` skripty |
| build klienta | `bun build` v `tools/deploy-app` (nemenné releasy ostávajú) | žiadny build, `release-app.py` |
| desktop | Tauri v Ruste (R4) | Electron v JS |
| vlastné mosty | Go, mautrix-go bridgev2 ako `matrix-edupage` (R2) | Python |

**Rust:** len desktopová appka (R4): natívny shell s malou binárkou, presne na čo ho Karchiho pravidlá berú. Inde nový
Rust nebude; Bun stačí na všetko merané nižšie. Ak meranie po prepise ukáže, že niečo v Buni nestačí (kandidát:
import veľkých archívov alebo hľadanie v `archive.db`), príde ako samostatná binárka, ktorú Bun volá.

Výnimky, ktoré ostávajú a prečo: Android appka Weft Telefón v Kotline (SMS a čítanie notifikácií vyžaduje
platforma), shell na pár riadkov lepidla (`tools/browser-slot`, `tools/verify-on-asus`, `tools/deploy-app`,
`setup.sh`), ukážky v `docs/navrhy/*/` (samostatné HTML stránky so skriptom, skill `ukazka`), inštalátory `install.sh` a `install.ps1` (bežia na stroji, kde Bun ešte nie je), `server/archive/x270/weft-spravy.*`
(rsync kópie správ na x270; ostáva, len jeho komentár prestane menovať `archive.py`), zálohy na asuse (`app-bak/`, `.backup/`, `backups/`, kópie `*.bak*` vedľa živých súborov, ktoré vznikajú pred každým
zápisom, staršie nemenné releasy v `app/releases/` pre okná otvorené pred posledným nasadením (živý je len ten, na ktorý
ukazuje `app/index.html`) a cesta späť pre EduPage `~/matrix-spike/edupage/`: nie sú živý kód,
prepis ich nemení), llama.cpp sudcu plánov (cudzia binárka) a záplaty mostov (`server/bridges/*.patch`, patria k Go mostom).

## Čo sa prepisuje (súpis k 30. 11. 2026)

Riadky kódu z `git ls-files`, služby na asuse podľa `systemctl --user`. Pamäť je PSS + swap hlavného procesu na
asuse 30. 11.

| Časť | Dnes | Riadky | Pamäť | Kam |
|---|---|---:|---:|---|
| klient `app/` | vanilla JS bez buildu (`app.js` 16 736, `i18n-en.js` 1 688, ďalších 14 súborov ~3 000) | ~21 400 | – | TS moduly, `bun build` |
| `app/qrcode.js`, `app/chrono.js` | vložené kópie npm balíčkov | 2 246 | – | závislosti z npm (`qrcode-generator`, `chrono-node`) |
| `app/automatizacie/` | malá stránka v JS | 261 | – | TS (backend je v karchi-skills, mimo tohto plánu) |
| desktop `desktop/` | Electron v JS (`main.js`, `localsend.js`, `preload.js`, 3 selftesty) | 3 168 | – | Rust (Tauri); stránka v ňom je ten istý klient v TS |
| archív `server/archive/` | Python, unit `matrix-spike-archive` | 3 632 | 206 MB | TS, samostatný unit |
| kalendár `server/calendar/kalendar.py` | Python | 597 | 20 MB | TS v `weft-api` (pilot už existuje, pozri nižšie) |
| feed `server/feed/feed.py` | Python | 874 | 111 MB | TS v `weft-api` |
| odkazy `server/links/links.py` | Python | 618 | 32 MB | TS v `weft-api` |
| poslať neskôr `server/sendlater/` | Python | 331 | 14 MB | TS v `weft-api` |
| štafeta `server/relay/` | Python + headless Chromium (`snap.html` s vloženým skriptom) | 567 | 14 MB | TS v `weft-api` |
| „píše…“ `server/typing/seen.py` | Python | 157 | 13 MB | TS v `weft-api` |
| sudca plánov `server/when/judge.py` | Python pred llama.cpp | 188 | 12 MB | TS v `weft-api` (llama.cpp ostáva) |
| mapa ľudí `server/people/` | Python, časovač | 218 | – | TS, ostáva vlastný jednorazový unit s časovačom (číta veľké zip exporty) |
| spoločné `server/common/` | `weft_users.py`, `public_net.py` | 167 | – | `server/lib/` v TS |
| CLI `server/cli/weft.py` | Python | 1 340 | – | TS (obal `weft` v karchi-skills sa nemení, volá `ssh asus weft`) |
| len na asuse, mimo repa | `setup/setup.py` (kľúče Telegramu, `forward_auth` hostí; 11 MB), `homeserver/mint-login-token.py`, `matrix-go/resend-after-login.py`, `setup/beeper-low-sync.py`, `setup/discord-bridge-channels.py` | ~480 | 11 MB | do repa v TS (`setup.py` ako služba v `weft-api`); jednorazové skripty, ktoré už dobehli, sa zmažú |
| nástroje `tools/` | `release-app.py`, `make-emoji.py`, `i18n-check`, `ui-check`, `demo` (posledné tri sú Python bez prípony), `.github/scripts/check-docs.py`, nahrávanie ukážky `docs/navrhy/2026-11-onboarding/ukazky/record.cjs` | 922 | – | TS na Buni |
| testy | Python (`tests/hostia`, `sendlater`, `estimate`; `tests/edupage/*_test.py` testujú mŕtvy Python most, zmažú sa s ním), `.cjs`/`.mjs` (`localsend`, `accessibility`, `priamo`, `matrix`, `edupage`, `when`, `broadcast`, `demo`, `beeper`) | ~5 900 | – | `bun test` a Playwright v TS |
| `overenie/` (mimo gitu) | `.cjs` a `.sh` kontroly | – | – | nové kontroly v TS; staré sa prepíšu, až keď sa ich časť mení |
| most Gmail `server/gmail/` | Python: most, import do archívu, kódy, Web Push, čistenie | 1 830 | 39 MB | Go, vlastné repo `matrix-gmail` (R2) |
| most Outlook a Teams `server/microsoft/bridge.py` | Python | 2 454 | 23 MB | Go, vlastné repo `matrix-microsoft` (R2) |

**Mŕtvy kód, ktorý sa len zmaže:** `server/edupage/bridge.py` (2 431, s testami `tests/edupage/attachment_test.py` a `reply_test.py`; od 28. 11. ho nahradil Go most, záloha a
cesta späť ostávajú na asuse), celý `server/matrix/` (`bridge.py` 1 066 a `requirements.txt`; od 27. 11. Go most) s testom `tests/matrix/run.py` a jeho nasadenou kópiou na asuse `~/matrix-spike/matrix/` (cesta späť je v `backups/matrix-python-20261127/`),
`next/` (Svelte demo, nerozvíja sa od 11. 11.) aj s jeho kópiami na asuse `~/matrix-spike/spravy-next/` a servírovanými `~/matrix-spike/app/next/` a `~/matrix-spike/app/next.bak-20261104-weft/`, starý pokus s Cinny `~/matrix-spike/cinny/` (Caddy ho neservíruje), nepoužívaný Node v `~/matrix-spike/node/` a `server/calendar/x270/` aj s kópiou na asuse `~/matrix-spike/calendar/x270/` (synchronizácia, ktorej časovač nikdy nebežal;
keď ju bude treba, napíše sa v TS). `server/archive/collect_history.py` číta EduPage cez Pythonové `edupage_api` a stav starého mostu:
pri prepise archívu sa táto vetva zmaže; ak archív históriu EduPage ešte potrebuje, číta ju z Matrix miestnosti EduPage,
kam ju Go most prevzal celú (`weft-import`), nie z EduPage.

**Už v TypeScripte:** `server/connect/` a `server/priamo/` (prejdú len do spoločného `package.json`).

## Knižnice

Namiesto ručne písaného kódu udržiavané balíčky, po jednom na každú vec:

| Na čo | Balíček | Kde |
|---|---|---|
| čas v texte („zajtra o 17:00“) | `chrono-node` (dnes vložený minifikovaný) | klient |
| QR prihlásenie mostov | `qrcode-generator` (dnes vložený) | klient |
| emoji pre výber so slovenskými menami a hľadaním | CLDR `annotations` a `annotationsDerived` pre `sk` a `en` z `cldr-json` na GitHube v pevnej verzii (balíčky npm `cldr-annotations-*` majú ~155 MB všetkých jazykov), k tomu Unicode `emoji-test.txt` v pevnej verzii z unicode.org; `tools/make-emoji.ts` postaví `emoji.json` bajt po bajte ako Python (alebo číta priečinok so súbormi) | nástroje |
| RSS, Atom, YouTube | systémový `libexpat` cez `bun:ffi` (ten, ktorý používa Python) | feed |
| zip importy (Messenger, Instagram; exporty môžu mať gigabajty) | vlastný `server/lib/zip.ts` (centrálny adresár, `node:zlib` po kúskoch, kontrola CRC; číta len potrebné časti, nie celý súbor do pamäte) | archív, mapa ľudí |
| obrázky: náhľady s otočením podľa EXIF (dnes Pillow) | `ffmpeg` (už na asuse; `install.sh` ho inštaluje), EXIF číta `server/archive/media.ts` sám | archív |
| HTML entity v `<meta>` odkazov (Pythonov `html.unescape`) | `entities` | odkazy |
| testy v prehliadači | `puppeteer-core` | testy |
| kontrola prístupnosti | `axe-core` (už dnes v `tests/accessibility`) | testy |
| IMAP | vlastný `server/lib/imaplib.ts`, prenesený Pythonov `imaplib` 3.13 (CAPABILITY, LOGIN, XOAUTH2, LIST, EXAMINE, UID FETCH, LOGOUT); TCP cez libc (`server/lib/pysocket.ts`, ako Pythonov `socket`) a TLS cez systémové `libssl.so.3` (`server/lib/pyssl.ts`, nastavené ako `ssl.create_default_context()`) | archív (`estimate.ts` počíta Gmail cez IMAP) |
| desktop | `tauri` 2 (okná, zásobník, notifikácie, `proxy_url`, cookies, povolenia kamery a mikrofónu), na LocalSend `axum` s `rustls` a `rcgen`, na Beeper `rusqlite` | desktop (Rust) |
| mosty Gmail a Microsoft | `mautrix-go` bridgev2 ako `matrix-edupage`, IMAP `emersion/go-imap/v2` s IDLE, mail `emersion/go-message`, SMTP `emersion/go-smtp`; Microsoft Graph cez `net/http` | Go repá |

Zvyšok robí Bun sám (`fetch`, `Bun.YAML` pre appservisy, `Bun.serve`, `bun:sqlite`, `Bun.spawn` pre `ffmpeg`/`ffprobe` a pre `chromium --screenshot` štafety, `crypto`). Odkazy čítajú `<meta>` a `<title>` tými istými regulárnymi výrazmi ako Python (nie `HTMLRewriter`), aby karty ostali tie isté; snímku štafety reže `server/relay/png.ts` (čítanie a zápis PNG, pár desiatok riadkov), takže štafeta `sharp` nepotrebuje. Zámok súboru kalendára je `flock` cez `bun:ffi` (`server/lib/lock.ts`, ten istý zámok ako Pythonov `fcntl.flock`), Pythonov význam `==`, `str()` a `strip()` na JSON je v `server/lib/py.ts`. Feed číta XML tou istou knižnicou ako Python, systémovým `libexpat.so.1` cez `bun:ffi` (`server/feed/xml.ts`, nastavený ako ElementTree, s Pythonovými jednobajtovými kódovaniami z `charsets.json`), takže prijme, odmietne a postaví presne to, čo `feed.py`; napodobenina nad `fast-xml-parser` sa v kolách overenia 6 až 8 ukázala ako nekonečná. Z rovnakého dôvodu odhad pre Gmail nečíta IMAP cez `imapflow` (kolá 9 až 12 v ňom stále nachádzali bajty, ktoré `imaplib` číta inak), ale cez `server/lib/imaplib.ts`, ktorý `imaplib` prenáša riadok po riadku; jeho TLS ide cez tú istú systémovú `libssl.so.3` ako Pythonov modul `ssl` (`server/lib/pyssl.ts` cez `bun:ffi`, mená chýb OpenSSL v `server/lib/ssl-names.ts` z `tools/ssl-names.ts`), lebo TLS Bunu (BoringSSL) overuje certifikáty a pomenúva chyby inak (kolo 14). Socket pod ním je deskriptor z libc (`server/lib/pysocket.ts`: `getaddrinfo`, `connect`, `poll`, `recv`, `send` ako Pythonov `socketmodule.c`) a libssl ho číta sama (`SSL_set_fd`), lebo `node:net` v Bune zahodí bajty, ktoré prídu spolu s resetom spojenia, a reset po nich nehlási (kolo 16).

### Prečo nie hotová Matrix knižnica v klientovi

| Možnosť | Za | Proti |
|---|---|---|
| **vlastný typovaný modul `shared/matrix.ts`** (odporúčam) | jeden kód pre klienta, služby aj CLI; Weftov model (zlúčené chaty, archív, offline IndexedDB, okná čítania) ostáva; nemení sa rýchlosť zmeraná v `overenie/rewrite` | Matrix API si píšeme sami (dnes už áno, len bez typov) |
| `matrix-js-sdk` | hotové, v TS, používa ho Element | má vlastný model miestností a timeline, takže by sa prepisovalo celé UI; ťažký sync v hlavnom vlákne; šifrovanie, jeho hlavná výhoda, klient nepotrebuje (šifrujú mosty) |
| `matrix-rust-sdk` cez WebAssembly | rýchle jadro, sliding sync | pre prehliadač je hotové len šifrovanie (`matrix-sdk-crypto-wasm`); celé SDK v prehliadači Element len plánuje (FOSDEM 2026); vlastné väzby by boli ďalšia variácia |

Keď `matrix-rust-sdk` vydá JS väzby pre celého klienta, oplatí sa to zmerať znova.

## Rozhodnutia

**R1, klient:** A, ten istý kód v TS (schválené 30. 11. s plánom).

| Možnosť | Práca | Riziko |
|---|---|---|
| **A: ten istý kód v TS** (odporúčam): `app.js` sa skriptom rozdelí podľa jeho sekcií (`// ---- sync`, `inbox`, `view`…) na moduly `.ts`, `h()`/`render()`/`patchChildren()` ostáva | ~4 kolá | malé; skript sa dá pustiť znova na novší `main`, takže iné vlákna nemusia stáť |
| B: Svelte 5 alebo Solid | ~10+ kôl, celé UI nanovo | veľké; stack-bench (4.–5. 11.) ukázal, že framework rýchlosť nezlepší, vanilla bola v niektorých akciách rýchlejšia |

Čo to znamená v praxi: pri **A** Weft vyzerá a správa sa presne ako dnes. Mení sa len to, že jeden súbor so 16 736
riadkami sa rozdelí na menšie súbory a každá funkcia dostane typy, takže chybu ako „volám niečo, čo neexistuje“ alebo
„posielam text tam, kde má byť číslo“ chytí `tsc` pred nasadením, nie Karchi pri klikaní. Weft si aj ďalej prekresľuje
obrazovku vlastným malým kódom (`render()`). Pri **B** by sa celé UI napísalo znova vo frameworku, ktorý obrazovku
prekresľuje sám podľa dát: menej vlastného kódu na prekresľovanie, ale každú obrazovku treba napísať nanovo, s novými
chybami, a meranie ukázalo, že rýchlejšie to nebude. Starý pokus `next/` (Svelte) sa zastavil práve preto.

**R2, vlastné mosty Gmail a Outlook/Teams:** v Go (rozhodnutie z 30. 11., že mosty ostávajú v Go; Gmail a Outlook/Teams sa z Pythonu
prepíšu do Go, schválené s plánom). Prejdú do vlastných rep
`matrix-gmail` a `matrix-microsoft` ako `matrix-edupage`: mautrix-go bridgev2, binárka v asus `~/matrix-spike/bin/`,
tie isté porty (29323, 29330), cesty za Caddy, appservis `teams.yaml`, ghosty `@teams_*`, súbory v `state/` a
`archive.db`. Teams sú pravé miestnosti, takže bridgev2 sedí priamo; Gmail a Outlook mail píšu do archívu ako dnes.
V repe Weftu po nich ostanú len ich kontroly cez HTTP (`overenie/gmail-*`, `overenie/microsoft/`), ktoré prejdú na
TS. Až potom na asuse nebeží Weftov Python vôbec.

**R3, malé služby v jednom procese:** áno (rozhodnutie z 30. 11.). Rozpísané nižšie.

**R4, desktop:** nie Electron (rozhodnutie z 30. 11.). Rozpísané nižšie.

### R3: jeden proces `weft-api`

Dnes beží 8 malých služieb, každá vo vlastnom Python procese a unite, spolu ~227 MB: kalendár, feed, odkazy, poslať
neskôr, štafeta, „píše…“, sudca plánov a nastavenie mostov (`setup.py`). Po prepise sú to moduly jedného procesu Bun.
Mapa ľudí do neho nejde: jej prestavba číta zip exporty (29. 11. špička 458 MB, limit 512 MB) a v spoločnom procese
by jej pád pre pamäť zhodil všetky služby. Ostáva samostatný jednorazový unit s časovačom ako dnes, len v TS.

| Služba | Port (ostáva) | Čo robí mimo požiadaviek |
|---|---|---|
| kalendár | 29327 | zrkadlí rozvrh každé 2 minúty |
| feed | 29328 | nič (zbiera len na žiadosť) |
| odkazy | 29329 | nič |
| sudca plánov | 29331 | nič (volá llama.cpp na 29332, ten ostáva vlastný unit) |
| „píše…“ | 29334 | číta žurnál mostov (`journalctl -f` cez `Bun.spawn`) |
| poslať neskôr | 29336 | posiela, keď príde čas |
| nastavenie mostov (`bridgeauth`: z `setup.py` ostal len `forward_auth` pre Discord; jeho formulár na kľúče Telegramu už nikto nevolal) | 29399 | nič |
| štafeta | – | sleduje account data, fotí cez Chromium |

Ako to funguje:

- `server/api/main.ts` spustí všetky moduly. Každý modul (`server/<služba>/index.ts`) vyváža jedno `{ name, port?,
  routes, start }`: `routes` dostane vlastný `Bun.serve` na svojom dnešnom porte, takže Caddy, Weft ani `weft` sa
  nemenia; `start` pustí jeho prácu na pozadí.
- Dáta ostávajú oddelené: každá služba číta a zapisuje len svoj dnešný priečinok a súbory, nijaká spoločná databáza.
  Spoločné je len `server/lib/` (prihlásenie cez `whoami`, ľudia servera ako `weft_users.py`, `public_net`, Matrix).
- Chyba v jednej službe nezhodí ostatné: zlá požiadavka dostane 500 len sama (handler `error` jej servera), práca na
  pozadí, ktorá spadne, sa zapíše do žurnálu s menom služby a po chvíli sa skúsi znova; `unhandledRejection` sa len
  zapíše. Pád celého procesu (napr. pamäť) systemd hneď naštartuje znova (`Restart=always`, `RestartSec=1`); Weft
  požiadavky opakuje a poslať neskôr posiela s ID transakcie, takže nič nepôjde dvakrát.
- Chromium štafety beží cez `systemd-run --user --scope -p MemoryMax=800M`, vo vlastnej skupine, takže jeho pamäť sa
  nepočíta do `weft-api` a ten má malý `MemoryMax` (súčet dnešných limitov bez štafety je 544 MB; cieľ 256 MB podľa merania).
- Jeden unit `matrix-spike-weft-api`, jeden žurnál, každý riadok začína menom služby (`[feed] …`).
- Jednu službu sa dá vypnúť bez ostatných: `WEFT_API_OFF=feed,links` v drop-ine unitu ju nespustí (nepočúva, nerobí
  nič na pozadí). Tak sa služby prenášajú po jednej (pridať modul, zastaviť jej Python unit, reštart `weft-api`) a tak
  vyzerá aj cesta späť pre jednu: vypnúť ju v `weft-api` a pustiť jej `.bak-python` unit na ten istý port.
- Na testy sa dá pustiť jedna služba samostatne: `bun server/api/main.ts --only calendar --port <voľný>`.
- Nasadenie je jedna kópia `server/` a jeden reštart; všetky služby na sekundu vypadnú naraz (Weft to prečká ako dnes
  reštart jednej).
- Archív, mapa ľudí, `connect` a mosty ostávajú samostatné procesy: archív a mapa ľudí čítajú veľké exporty a
  potrebujú veľa pamäte naraz, `connect` a mosty sú appservisy s vlastným registrom. Pravidlo pre ďalšie služby: do
  `weft-api` ide len to, čo má malú a stálu pamäť.

Pamäť: prázdny Bun má ~28 MB, takže jeden proces môže ušetriť väčšinu z ~227 MB; koľko presne, ukáže meranie vo fáze 1
(odhad, nie meranie).

### R4: desktop bez Electronu

Prepis shellu musí zachovať všetko, čo `desktop/main.js` a `desktop/preload.js` dnes robia. Fáza 5 začne tým, že tento
súpis doplní o každý `ipcMain` kanál, okno a volanie CDP, ktoré v ňom ešte chýba, a každý riadok dostane test.

| Časť | Čo musí shell vedieť (dnes v kóde) |
|---|---|
| hlavné okno | API `window.desktop` pre stránku: `collect`, `cancelCollect`, `focus` (klik na notifikáciu), `callNetworks` a `followNetworks` ako hodnoty hneď pri štarte (dnes `sendSync`), `call`, `forgetCalls`, `follow`, `beeper*`, `board`; volať ich smie len stránka Weftu v hlavnom okne; odkazy von do systémového prehliadača; druhé spustenie len vytiahne okno; Super+W, ✕ a Ctrl+Q appku ukončia; adresa servera z `SPRAVY_URL`, `~/.config/weft/url` alebo `server.json` (`WEFT_SERVER` vo `Weft.exe`) a chybové okno bez nej; okno sa nespomalí na pozadí (kódy) |
| okná prihlásenia | vlastné trvalé úložisko pre každú službu (`persist:login-<host>`), jedna súdržná identita prehliadača: user agent od mosta a k nemu client hints (`Sec-CH-UA`, `navigator.userAgentData`) aj v rámcoch iných domén (dnes CDP `Emulation.setUserAgentOverride` s `Target.setAutoAttach`; bez toho Meta dáva nekonečné captchy); proxy cez tunel `ssh -D`; počiatočné cookies a localStorage od mosta; polia zo zdrojov `cookie`, `local_storage` a `request_header`; vyskakovacie okná prihlásenia v tej istej relácii; zrušenie a zatvorenie; pri odhlásení ostanú len cookies zariadenia (`datr`, `sb`, `mid`, `ig_did`); čaká za stránkami kontroly Mety; `login.log` bez hodnôt |
| okná hovorov | Messenger, Instagram a Discord, každá sieť jedno trvalé úložisko (`persist:call-<sieť>`), ktoré zdieľa aj okno sledovania; kamera a mikrofón len pre presný pôvod siete; okno zamknuté na chat a hovor (vyskakovacie okno hovoru žije, kým hovor); Discord beta s automatickým začatím; odhlásenie hovorov; tunel cez asus, kým nebeží, proxy do prázdna (`NO_ROUTE`), keď spadne, ostane mŕtva proxy; HTTP nikdy priamo ani na miestne služby; Discord klikne sám pohybom ako človek a číta stránku v izolovanom svete (dnes `sendInputEvent`, izolovaný svet); rovnaká identita prehliadača ako pri prihlásení |
| okno sledovania | profil na Instagrame alebo Facebooku, skryté všetko okrem mena a tlačidla, zamknuté na profil, tunel a prihlásenie okna hovorov |
| Nástenka | LocalSend server cez HTTPS s certifikátom z `board.json`; stránka cestu k súboru nikdy nepozná ani nedá: vybraný, pustený (HTML5, lebo Weft púšťa súbory aj do chatu a kalendára) aj vložený súbor ide do shellu ako bajty po 4 MiB do jeho vlastnej kópie (`board-out`), ktorú pošle LocalSend aj Priamo a ktorá zmizne s položkou; udalosti Nástenky do stránky; zobrazí `tailscale status`; pri ukončení počká, kým Nástenka zastaví |
| Prejsť z Beeperu | nájde, skopíruje a po kúskoch číta `index.db` a médiá Beeper Desktopu, kópiu na konci zmaže, kópie po páde zmaže pri štarte |

Ako to Tauri spraví: všetko, čo dnes robí CDP alebo `webContents` (identita prehliadača aj v rámcoch iných domén,
klikanie Discordu, izolovaný svet), ide cez natívny webview, ktorý Tauri dáva (`with_webview`),
tým istým CDP ako dnes: vo WebView2 `CallDevToolsProtocolMethodForSession` (rámce iných domén sú vlastné relácie CDP),
v CEF `SendDevToolsMessage` s `sessionId`; WebKitGTK CDP nemá. Proxy WebView2 berie len pri vzniku prostredia a platí pre celé prostredie (jeden prehliadačový proces na úložisko),
preto shell dá každému úložisku vlastný SOCKS5 port v sebe (`desktop/src/route.rs`), pevný na celý beh appky. Okno ho
dostane ako `--proxy-server=socks5://127.0.0.1:<port> --proxy-bypass-list=<-loopback>` (vlastné argumenty nahradia
wry-ové, preto shell dá oba) a port spojenie pošle ďalej do tunela `ssh -D`, kým tunel beží, inak ho odmietne; miestne
adresy (`localhost`, `127.0.0.0/8`, `::1` a podobné) odmietne vždy. Tunel sa tak vymení bez prestavby okien a bez
čakania na koniec procesu prehliadača. Kým okno načíta stránku siete, shell overí izoláciu: skúšobná adresa
`probe.weft.invalid` cez port prejde a `127.0.0.1` port odmietne; inak stránku nenačíta a povie prečo. Pri páde
tunela port odmieta všetko (pevná proxy v Chromiu nikdy nejde priamo), okno ukáže chybu a ďalší klik postaví tunel znova.
`tauri-runtime-cef` 3.0.0-alpha.7 si kontext požiadaviek stavia sám a pravidlo `<-loopback>` nedáva (Chromium by
`127.0.0.1` poslal mimo proxy): 5b to vyrieši príspevkom do Tauri (skill `oss-prispevky`) alebo záplatou runtime; kým
to nie je, Linux s CEF nejde.
Povolenie kamery a mikrofónu shell dá podľa pôvodu hornej stránky okna. Okno sledovania skryje stránku štýlom, ktorý
shell vloží z izolovaného sveta (CDP `Page.createIsolatedWorld`), takže ho stránka nevidí ani nezmení.
Médiá hovoru (WebRTC cez UDP) dnes Electron tunelom neposiela (nenastavuje `WebRtcIPHandlingPolicy`); prepis to zachová
a zmena by bola samostatné rozhodnutie.
Hlavičky Tauri mimo vlastného protokolu čítať nevie, preto login okno dostane skript pri štarte stránky
(`initialization_script`), ktorý obalí jej `fetch` a `XMLHttpRequest.setRequestHeader` a hlavičku z mostovej
špecifikácie (`request_header` s `request_url_regex`) pošle shellu; IPC smie len to okno a len z adresy prihlásenia
(Tauri capability `remote`), práva hlavného okna sa tým nerozšíria. Discord token nastavuje jeho JavaScript, takže ho
skript vidí; či to prejde pod jeho CSP, overí prvá kontrola. Beeper: súbory a SQLite v Ruste (`rusqlite`).

| Možnosť | Za | Proti |
|---|---|---|
| **Tauri v Ruste** (odporúčam) | malá natívna appka (~10 MB); vie `proxy_url`, cookies (čítať, zapísať, zmazať), vlastné úložisko na okno a povolenia kamery a mikrofónu; na Windowse je to WebView2, teda Chromium, ktoré už vo Windowse je | na Linuxe je systémový webview WebKitGTK: v stack-bench 2× pomalší, bez CDP (identita prehliadača pre Metu nejde) a WebRTC je v ňom voliteľné pri builde; na Linuxe preto treba Chromium cez CEF |
| Tauri s Chromiom (`tauri-runtime-cef`) | rýchlosť ako dnes aj na Linuxe, CDP, hovory idú | v novembri 2026 alfa (3.0.0-alpha.7), API sa môže meniť; Chromium sa pribalí (~100+ MB) |
| Electrobun | TS na Buni ako služby, bez Rustu | s Chromiom je to zase pribalené Chromium (~100–175 MB) ako Electron; proxy na okno a povolenia v dokumentácii nie sú |

Odporúčam **Tauri**: na Windowse so systémovým WebView2 hneď vo fáze 5, na Linuxe s Chromiom cez `tauri-runtime-cef`,
keď vyjde stabilné Tauri 3 (jeden kód shellu, runtime je len voľba buildu). Kým nevyjde, ostáva na x270 dnešný
Electron bez nových funkcií shellu (stabilná a predvídateľná cesta; Tauri s WebKitGTK by bol pomalší, bez identity
prehliadača pre Metu a s neistými hovormi).

Kontroly fázy 5, každá na svojej platforme:

- Rýchlosť: `tests/bench/bench.ts` hovorí s oknom cez CDP (Chromium, Electron, Tauri na WebView2 cez
  `SPRAVY_DEVTOOLS_PORT`) a pamäť číta z PID okna a jeho podprocesov; podvrhnutý server je
  `tests/fixtures/homeserver.ts` (ten istý ako `tools/demo`, so 150 vymyslenými chatmi navyše). Windows CI: Electron z tagu
  `electron-last` a Tauri striedavo, päťkrát každý pri CPU 4× a rovnako veľkej stránke; rozhoduje najlepší medián z piatich a Tauri nesmie byť
  pomalší o viac než 10 % (rozdiel pod jeden snímok, 16 ms, sa nepočíta: časovače runnera). Linux: `tests/bench/run.sh`
  so skutočnými dátami cez asus, Tauri s CEF proti Electronu pri CPU 4×, keď vyjde Tauri 3 (5b).
- Hovor medzi dvoma oknami appky na miestnej testovacej stránke WebRTC s falošnou kamerou
  (`--use-fake-device-for-media-stream`), žiadny skutočný účet; povolenie kamery len pre pôvod siete, zámok na chat.
- Prihlásenie cez proxy proti podvrhnutej prihlasovacej stránke: vráti cookies, localStorage aj hlavičku
  `Authorization` aj pod prísnym CSP, ako má Discord; stránka aj jej rámec inej domény vidia ten istý user agent a client hints v `navigator.userAgentData`
  aj v hlavičkách, ktoré prídu na server; IPC z iného okna alebo rámca shell odmietne.
- Tunel nenaštartuje alebo port úložiska neprejde skúškou izolácie: okno siete stránku nenačíta a chybu povie
  (`desktop/tests/windows.ts`, beh bez tunela).
- Tunel: nenaštartuje, proxy sa nedá nastaviť, tunel spadne počas hovoru pri otvorenom okne sledovania, stránka skúsi
  miestnu službu: HTTP nikdy nejde priamo, okno ukáže chybu a opakovanie postaví všetky okná siete znova (dnes `desktop/selftest-call.js` a
  `desktop/selftest-follow.js`).
- Nástenku vidí oficiálny LocalSend: `tests/localsend/` (na Linuxe) dnes načíta `desktop/localsend.js`, vo fáze 5 sa
  prepne na Nástenku shellu; jeden výber z dialógu ide naraz zariadeniu LocalSend aj kontaktu Priamo, pustený a vložený
  súbor ako bajty.
- Prvý štart po Electrone: z exportu vloží localStorage hlavného okna, cookies každej relácie a Nástenka má ten istý
  certifikát; až potom sa export zmaže (test s vymysleným exportom).
- Prejsť z Beeperu: `tests/beeper/desktop.cjs` dnes podvrhuje modul Electronu a načíta `main.js`, takže sa prepíše
  na test Beeper modulu shellu (`cargo test` s tým istým vymysleným priečinkom Beeperu) na Windowse, macOS a Linuxe;
  filtre ciest v `beeper-desktop.yml` dostanú celý `desktop/**`.

Čo sa pri výmene prenesie: `board.json` (certifikát Nástenky, ktorý už poznajú zariadenia) Tauri číta z toho istého
miesta; posledná verzia Electronu zapíše localStorage hlavného okna (koncepty, výbery mien, Priamo na Nástenke, `ep_*`)
a cookies každej relácie prihlásenia a hovorov (`persist:login-<host>`, `persist:call-<sieť>`; v nich sú ID zariadení,
ktorým Meta verí) do jedného súboru v priečinku profilu `Správy` (na Linuxe práva 600, na Windowse v `%APPDATA%`,
kam smie len používateľ) a Tauri ich pri prvom štarte vloží späť (`set_cookie` do úložiska toho istého okna) a súbor
zmaže. Offline cache hlavného okna v IndexedDB sa neprenáša: je to len kópia zo servera a pri prvom štarte sa naplní
znova po prvej synchronizácii so serverom (dovtedy je Weft bez offline kópie). Ostatné úložisko stránok (IndexedDB Messengera a Discordu v oknách hovorov) sa tiež neprenáša: tam sa Karchi a
hostia raz prihlásia sami.

## Poradie

Každá fáza je samostatné zadanie (skill `zadanie`, súbor `GOAL-prepis.md` na asuse v `~/weft`). Každá končí
overením cez `tools/verify-on-asus`, commitom do `main`, pushom a nasadením. Každá fáza upraví aj `install.sh`
(Weft na inom stroji), aby spúšťal novú verziu. Vlákna na nových funkciách medzitým
bežia ďalej; prepis sa ich dotkne len v kroku 4 (klient), ktorý je skript (R1 A).

0. **Príprava (1 kolo):** koreňový `package.json`/`tsconfig.json`/`bun.lock` s `connect` a `priamo`, `bun run check`
   v CI, `server/lib/` (HTTP, prihlásenie cez `whoami` ako `weft_users.py`, `public_net`, sqlite, konfigurácia,
   `matrix.ts`). Zmerať východisko: `overenie/rewrite/run.sh` pri CPU 4×, pamäť služieb. Vyňať Weft z výnimky
   „Existujúci projekt v JavaScripte alebo Pythone…“ v AGENTS.md (karchi-skills).
1. **Malé služby do `weft-api` (2 kolá):** najprv `server/api/main.ts` s „píše…“, potom po jednej sudca plánov,
   poslať neskôr, štafeta, odkazy, kalendár, feed, nastavenie mostov (R3); mapa ľudí ako samostatný unit s časovačom. Kalendár začne z vetvy
   `t3/kalendar-ts-postgres` (22.–23. 11. už prepísaný do TS s testami); ten beží na Node (`node:http`, `node:test`,
   Postgres), takže sa prevedie na `Bun.serve`, `bun test` a dnešný súbor `calendars.json`. (Pilot bol za `kalendar.py`
   o osobné kalendáre, kategórie, odbery a `fetch`; kalendár sa preto prepísal priamo z `kalendar.py`.)
2. **CLI `weft` (1 kolo):** tie isté príkazy a výstup; výstup starého a nového `weft` na tých istých príkazoch na
   čítanie sa porovná (`diff`), zápisy idú proti podvrhnutému serveru ako dnes v `overenie/weft-cli/`.
3. **Archív (2 kolá):** API a importy, aj shell `server/archive/import-messenger-from-x270`, ktorý volá ich Python. Nový proces najprv beží vedľa na inom porte len na čítanie a jeho odpovede
   sa porovnajú so starými na kópii `archive.db`; až potom výmena.
4. **Klient (~4 kolá, R1 A):** skript rozdelí `app.js` na moduly `.ts`, `bun build` ich spojí, `tools/deploy-app` stavia z
   výsledku (namiesto dnešného `python3 tools/release-app.py`) a do každého releasu zapíše `build.json` s commitom,
   z ktorého vznikol (pre kontrolu 8). Potom typy po moduloch, kým `tsc --strict` neprejde bez výnimiek. Vložené knižnice za npm.
5. **Desktop v Tauri (4 kolá, R4), v dvoch častiach.** Obe: doplniť súpis z R4 podľa kódu, shell v Ruste podľa neho,
   prenos localStorage, cookies a `board.json`. Pred začatím sa posledný Electron označí tagom `electron-last`: z neho
   sa stavia porovnanie rýchlosti a z neho je cesta späť, aj keď ho fáza 8 z `main` zmaže.
   - **5a Windows (WebView2), hneď:** build z CI cez `cargo`, všetky kontroly z R4 na runneri Windows: rýchlosť proti
     Electronu z `electron-last`, hovor, prihlásenie, prostredie s proxy, tunel, Beeper, prvý štart po Electrone a
     Nástenka (v okne appky cez CDP: pustený, vložený a z dialógu vybraný súbor a text idú testovaciemu partnerovi
     LocalSend v2 z `cargo test`). K 5a patrí aj oficiálny LocalSend CLI na Linuxe proti tomu istému modulu Nástenky
     (bez webview, beží bez CEF). Uznaná bez ostatných linuxových kontrol.
   - **5b Linux (CEF), až keď je stabilné Tauri 3 a vyriešený kontext s `<-loopback>`:** selftesty pod Xvfb na asuse,
     rýchlosť pri CPU 4× proti `electron-last`, ostatné kontroly z R4 pre Linux. Do 5b ostáva na x270 dnešný Electron.
6. **Nástroje a testy (1–2 kolá):** `tools/*.py`, `check-docs.py`, Python a `.cjs` testy, aj ich spúšťanie v CI
   (`.github/workflows/accessibility.yml`, `beeper-desktop.yml` volajú `setup-node`, `npm`, `node` a `python3`). Aj
   meranie `tests/bench/` (do fázy 5 `overenie/rewrite/run.sh`; dnes Python na prihlasovací token a `.cjs` cez Node) prejde na Bun, aby kontrola 5
   ostala spustiteľná; Nástenku Tauri testuje LocalSend CLI už vo fáze 5 (`board-linux` vo `windows-tauri.yml`). Ostávajú len testy
   toho, čo sa ešte nezmazalo: `tests/localsend/*.cjs` a `tests/beeper/desktop.cjs` testujú JS Electronu (do 5b; preto
   ešte `setup-node` v `beeper-desktop.yml`), `tests/hostia/services_test.py` s jeho `harness.py` Pythonové dvojčatá v
   `server/common/` (do fázy 7), `tests/edupage/*_test.py` a `tests/matrix/run.py` mŕtve Python mosty (zmaže fáza 8).
   `accessibility.yml` beží len na pull requesty (Karchiho pushe kontroluje stroj, ktorý ich robí); jeho príkazy
   (`tests/accessibility/*.ts`) idú aj lokálne.
7. **Mosty Gmail a Microsoft v Go (3 kolá, R2):** repá `matrix-gmail` a `matrix-microsoft`, každý most najprv vedľa
   starého na inom porte proti podvrhnutému Googlu a Microsoftu (`overenie/microsoft/check.py` a `overenie/gmail-*`
   ako čierna skrinka), potom výmena s `.bak-python` unitom ako pri EduPage.
8. **Upratanie (1 kolo):** zmazať mŕtvy kód (vyššie), staré units `*.bak-python` po 14 dňoch bez návratu;
   (`install.sh` inštaluje Bun a `ffmpeg` namiesto `python3` a `python3-pil` už od fázy 3); prepísať CLAUDE.md, README a CONTRIBUTING na nový stav.

Spolu odhadom 18–21 behov po ~3 hodiny. Odhad, nie meranie.

## Cesta späť

Pri každej výmene služby ostane na asuse jej Python súbor a unit `matrix-spike-<služba>.service.bak-python` (tak ako
pri EduPage 28. 11.). Späť: zastaviť unit (v `weft-api` ju vypnúť cez `WEFT_API_OFF`), skopírovať `.bak-python` na
jeho miesto, `daemon-reload`, spustiť. Dáta sa prepisom nemenia, takže návrat nič nestratí. V repe vráti zmenu `git
revert` jej commitu. Desktop: posledný Electron ostane na x270 v `~/.local/share/spravy.bak-electron` a jeho `Weft.exe`
v starom release `windows-electron` na GitHube.

## Hotové keď

Príkazy sa spúšťajú v koreni repa na stroji s Bunom (na asuse v prihlasovacom shelli, `bash -lc`, kde je Bun na PATH).


1. `git ls-files '*.py' '*.js' '*.cjs' '*.mjs' ':!android'` ani
   `git ls-files -z ':!android' | xargs -0 grep -lE '^#!.*(python|node)'` nič nevypíšu,
   `grep -nE 'node|npm|python|electron' .github/workflows/*.y*ml` nič, nič v repe už Python nevolá ani
   nespomína (`git grep -lE '\bpython3?\b|\.py\b' -- ':!android' ':!docs' ':!*.patch' ':!*.md'` nič; dnes ho chytí
   napr. `install.sh`, `tools/deploy-app`, units `server/*/matrix-spike-*.service`), `ls desktop/package.json desktop/main.js 2>/dev/null`
   nič a v `snap.html` nie je vložený skript (JSON dáta
   `type="application/json"` smú ostať); toto vypíše 0 (dnes 1):
   `bun -e 'let n=0;await new HTMLRewriter().on("script",{element(e){if(!e.hasAttribute("src")&&e.getAttribute("type")!=="application/json")n++}}).transform(new Response(Bun.file("server/relay/snap.html"))).text();console.log(n)'`.
2. Na asuse `grep -lE 'python|\.py' ~/.config/systemd/user/matrix-spike-*.service` nič nevypíše (súbory
   `.bak-python` maska nezachytí; berie aj units, ktoré práve nebežia) a nič nevypíše ani kontrola shebangov
   spúšťaných súborov: `grep -hoP '^ExecStart=-?\K[^ ]+' ~/.config/systemd/user/matrix-spike-*.service | sed "s#%h#$HOME#" | xargs -r sh -c 'for f; do head -n1 "$f" | grep -q "^#!.*python" && echo "$f"; done; true' _`
   vypíše skripty, ktorých prvý riadok je shebang s Pythonom (dnes `matrix-go/resend-after-login.py`, cieľ nič).
3. `bun run check` v koreni a `cargo test` v `desktop/` prejdú lokálne aj v CI.
4. Kontroly z CLAUDE.md dávajú aspoň to, čo pred prepisom (zoznam výsledkov sa uloží vo fáze 0), a staré Python
   testy každej služby prejdú proti jej novej verzii, kým sa nezmažú.
5. `tests/bench/` (pred fázou 5 `overenie/rewrite/run.sh`) pri CPU 4×: prepnutie chatu, klávesa v hľadaní a v composeri nie horšie ako východisko
   z fázy 0 o viac než 10 %, v prehliadači aj v desktopovej appke (Windows na runneri CI proti Electronu, Linux s CEF na asuse; pozri R4); `noop-mutations` dá 0 zmien; `behave` prejde celé (po fáze 6 ich verzie v TS).
6. Súčet pamäte Weftových služieb na asuse (PSS + swap) nie je vyšší ako 30. 11. (~510 MB vrátane archívu a mostov
   Gmail a Microsoft).
7. Build pre Windows z CI prejde a kontroly fázy 5 z R4 prejdú (hovor, prihlásenie s cookies, hlavičkou a identitou
   prehliadača, Nástenka s `tests/localsend/`, Beeper ako `cargo test` na Windowse, macOS aj Linuxe).
8. Živý klient je z TypeScriptu: `tools/deploy-app --check` (pridá ho fáza 4) postaví klienta z TS na commite, ktorý
   živý release uvádza vo svojom `build.json` (commit z fázy 4 alebo novší), a porovná s tým buildom hash **každého
   súboru**, ktorý Caddy servíruje z asus `~/matrix-spike/app/` (HTML aj so vloženými skriptmi, JS, `.mjs`, CSS, obrázky),
   okrem starších releasov, mŕtvych kópií dema (`next*/`), `overenie/` a záloh `*.bak*` (stránka ich nenačíta); súbor
   navyše alebo s iným hashom je chyba.
   Patrí sem `index.html`, živý release, koreňové stabilné kópie pre staré okná (`/app.js`, `/i18n-en.js` a ďalšie; od
   fázy 4 ich `tools/deploy-app` berie z buildu, nie zo zdroja), `/sw.js` a `/automatizacie/`. Vypíše `OK` len keď
   sedí všetko. Staršie releasy ostávajú pre otvorené okná.
9. Mŕtvy kód je preč aj z asusu: `ls -d ~/matrix-spike/{spravy-next,cinny,matrix,node,calendar/x270,app/next,app/next.bak-20261104-weft} 2>/dev/null`
   nič nevypíše.
10. Overovateľ (`tools/verify-on-asus`) uzná každú fázu.

## Nesmie sa

To isté ako pri každej práci na Wefte: nič neposlať skutočným ľuďom, nemeniť backfill ani limity mostov, do
`~/matrix-spike` zapisovať len ako jediné vlákno, ktoré ho práve vlastní, a po zálohe, nemeniť formát dát.

## Zdroje

- Stack-bench, asus `~/stack-bench/REPORT.md` (4.–5. 11. 2026): framework v Electrone rýchlosť nerozhoduje, Tauri na
  Linuxe 2× pomalší.
- `matrix-sdk-crypto-wasm`: https://github.com/matrix-org/matrix-rust-sdk-crypto-wasm
- Rust SDK v prehliadači, FOSDEM 2025: https://fosdem.org/2025/schedule/event/fosdem-2025-5031-getting-the-rust-sdk-running-on-webassembly/
- Element Web a Rust SDK, FOSDEM 2026: https://fosdem.org/2026/events/attachments/DZJVTS-an-element-web-client-for-the-future/slides/267347/fosdem_20_qomzgfn.pdf
- Pythonov imaplib 3.13: https://github.com/python/cpython/blob/3.13/Lib/imaplib.py
- Pythonov `_ssl.c` 3.13 (nastavenie kontextu, `PySSL_SetError`): https://github.com/python/cpython/blob/3.13/Modules/_ssl.c
- Tauri s Chromiom (CEF): https://v3.tauri.app/develop/cef/ a verzie https://crates.io/crates/tauri-runtime-cef/versions
- Tauri, cookies z webview: https://github.com/tauri-apps/tauri/pull/12665
- Electrobun, veľkosť s CEF a session API: https://github.com/blackboardsh/electrobun/blob/main/BUILD.md, https://blackboard.sh/electrobun/docs/apis/utils
