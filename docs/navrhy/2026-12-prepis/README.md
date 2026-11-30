# Weft len v TypeScripte (a Ruste)

Plán, ako prepísať samotný Weft (klienta, desktopovú appku, služby na serveri, CLI, nástroje a testy) do jedného
jazyka, s čo najmenej variáciami. Mosty (mautrix, `matrix-edupage`, `matrix-matrix`) sú v Go a ostávajú. Napísané
30. 11. 2026 ako podklad na schválenie; **nič sa zatiaľ neprepisuje**. Prepis začne až po schválení, najskôr
16. 12. 2026.

## Hlavná myšlienka

Prepis mení jazyk, nie dáta, API ani vzhľad. Každá služba po prepise počúva na tom istom porte, odpovedá na tie
isté cesty a číta tie isté súbory a account data. Preto sa dá meniť po jednej službe, každá výmena je jeden commit,
staré testy ju overia ako čiernu skrinku a cesta späť je `git revert` a starý unit.

Cieľový stav je **jeden jazyk, TypeScript (strict), jeden runtime, Bun**, a jedna sada nástrojov:

| Čo | Jedna voľba | Namiesto dnešného |
|---|---|---|
| jazyk | TypeScript `strict`, typy odvodené, žiadne `any` | JS, Python, CJS/MJS testy |
| runtime služieb, CLI, nástrojov, testov | Bun | Python 3, Node |
| HTTP server | `Bun.serve` s `routes`, bez frameworku | `ThreadingHTTPServer` v každej službe zvlášť |
| databáza | `bun:sqlite` (tie isté súbory, napr. `archive.db`) | `sqlite3` |
| Matrix | jeden vlastný typovaný modul pre klienta, služby aj CLI | ručné volania v app.js, `matrix.ts` v connect, `urllib` v každej službe |
| balíčky | jeden `package.json`, `tsconfig.json`, `bun.lock` v koreni repa; navyše ostane len `desktop/package.json` s `package-lock.json`, ktoré balí `electron-builder` na Node (výnimka buildu pre Windows) | `server/connect`, `server/priamo`, `desktop`, `tests/accessibility` každý zvlášť |
| kontrola | `bun run check` = `tsc` + `bun test` (aj v CI) | rôzne skripty v Pythone a Node |
| testy v prehliadači | Playwright v TypeScripte cez `tools/browser-slot`, `/usr/bin/chromium` | `.cjs` skripty |
| build klienta | `bun build` v `tools/deploy-app` (nemenné releasy ostávajú) | žiadny build, `release-app.py` |
| desktop | Electron, kód v TypeScripte | Electron v JS |

**Rust:** v tomto pláne nikde nový. Ostáva len to, čo už Rust je (záplata Tuwunelu pre Priamo). Bun stačí na všetko
merané nižšie a druhý jazyk by bol ďalšia variácia (toolchain, build, CI). Rust príde na rad len vtedy, keď meranie
po prepise ukáže, že niečo v Buni nestačí (kandidát: import veľkých archívov alebo hľadanie v `archive.db`); vtedy
ako samostatná binárka, ktorú Bun volá.

Výnimky, ktoré ostávajú a prečo: Android appka Weft Telefón v Kotline (SMS a čítanie notifikácií vyžaduje
platforma), shell na pár riadkov lepidla (`tools/browser-slot`, `tools/verify-on-asus`, `tools/deploy-app`,
`setup.sh`), ukážky v `docs/navrhy/*/` (samostatné HTML stránky so skriptom, skill `ukazka`), inštalátory `install.sh` a `install.ps1` (bežia na stroji, kde Bun ešte nie je), `server/archive/x270/weft-spravy.*`
(rsync kópie správ na x270; ostáva, len jeho komentár prestane menovať `archive.py`), build pre Windows v CI (`electron-builder` beží na Node, ako ho Electron vyžaduje), zálohy na asuse (`app-bak/`, `.backup/`, `backups/`, kópie `*.bak*` vedľa živých súborov, ktoré vznikajú pred každým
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
| desktop `desktop/` | Electron v JS (`main.js`, `localsend.js`, `preload.js`, 3 selftesty) | 3 168 | – | TS, ten istý Electron |
| archív `server/archive/` | Python, unit `matrix-spike-archive` | 3 632 | 206 MB | TS, samostatný unit |
| kalendár `server/calendar/kalendar.py` | Python | 597 | 20 MB | TS (pilot už existuje, pozri nižšie) |
| feed `server/feed/feed.py` | Python | 874 | 111 MB | TS |
| odkazy `server/links/links.py` | Python | 618 | 32 MB | TS |
| poslať neskôr `server/sendlater/` | Python | 331 | 14 MB | TS |
| štafeta `server/relay/` | Python + headless Chromium (`snap.html` s vloženým skriptom) | 567 | 14 MB | TS |
| „píše…“ `server/typing/seen.py` | Python | 157 | 13 MB | TS |
| sudca plánov `server/when/judge.py` | Python pred llama.cpp | 188 | 12 MB | TS (llama.cpp ostáva) |
| mapa ľudí `server/people/` | Python, časovač | 218 | – | TS |
| spoločné `server/common/` | `weft_users.py`, `public_net.py` | 167 | – | `server/lib/` v TS |
| CLI `server/cli/weft.py` | Python | 1 340 | – | TS (obal `weft` v karchi-skills sa nemení, volá `ssh asus weft`) |
| len na asuse, mimo repa | `setup/setup.py` (kľúče Telegramu, `forward_auth` hostí), `homeserver/mint-login-token.py`, `matrix-go/resend-after-login.py`, `setup/beeper-low-sync.py`, `setup/discord-bridge-channels.py` | ~480 | 11 MB | do repa v TS; jednorazové skripty, ktoré už dobehli, sa zmažú |
| nástroje `tools/` | `release-app.py`, `make-emoji.py`, `i18n-check`, `ui-check`, `demo` (posledné tri sú Python bez prípony), `.github/scripts/check-docs.py`, nahrávanie ukážky `docs/navrhy/2026-11-onboarding/ukazky/record.cjs` | 922 | – | TS na Buni |
| testy | Python (`tests/hostia`, `sendlater`, `estimate`; `tests/edupage/*_test.py` testujú mŕtvy Python most, zmažú sa s ním), `.cjs`/`.mjs` (`localsend`, `accessibility`, `priamo`, `matrix`, `edupage`, `when`, `broadcast`, `demo`, `beeper`) | ~5 900 | – | `bun test` a Playwright v TS |
| `overenie/` (mimo gitu) | `.cjs` a `.sh` kontroly | – | – | nové kontroly v TS; staré sa prepíšu, až keď sa ich časť mení |

**Mosty, o ktorých rozhoduješ** (pozri Rozhodnutia, R2): Gmail `server/gmail/` (most, import, kódy, Web Push,
čistenie; 1 830 riadkov, spolu 39 MB) a Outlook s Teams `server/microsoft/bridge.py` (2 454 riadkov, 23 MB). Sú to
Weftove vlastné mosty v Pythone, nie mautrix.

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
| emoji pre výber so slovenskými menami a hľadaním | `cldr-annotations-full`, `cldr-annotations-derived-full` (CLDR má `sk`; `emojibase-data` slovenčinu nemá), z nich a z Unicode `emoji-test.txt` (poradie, skupiny, verzie; stiahne sa z unicode.org ako dnes) `make-emoji` v TS postaví `emoji.json` ako dnes | nástroje |
| RSS, Atom, YouTube | `fast-xml-parser` | feed |
| zip importy (Messenger, Instagram; exporty môžu mať gigabajty) | `@zip.js/zip.js` nad `Bun.file` (číta len potrebné časti, nie celý súbor do pamäte) | archív, mapa ľudí |
| obrázky: náhľady s otočením podľa EXIF, orezanie snímky štafety (dnes Pillow) | `sharp` | archív, relay |
| testy v prehliadači | `playwright-core` | testy |
| kontrola prístupnosti | `axe-core` (už dnes v `tests/accessibility`) | testy |
| IMAP | `imapflow` | archív (`estimate.py` počíta Gmail cez IMAP vždy); pri R2 = áno aj most Gmail s IDLE |
| SMTP, čítanie mailu (len ak R2 = áno) | `nodemailer`, `postal-mime` | Gmail (Outlook a Teams idú cez Microsoft Graph, stačí `fetch`) |

Zvyšok robí Bun sám (`fetch`, `Bun.YAML` pre appservisy, `HTMLRewriter` pre `<meta>` a `<title>` pri čítaní odkazov, `Bun.serve`, `bun:sqlite`, `Bun.spawn` pre `ffmpeg`/`ffprobe` a pre `chromium --screenshot` štafety, `crypto`). Prázdny Web Push kódov z Gmailu
(len VAPID podpis ES256, bez šifrovaného obsahu) zvládne `crypto` a `fetch` bez knižnice.

### Prečo nie hotová Matrix knižnica v klientovi

| Možnosť | Za | Proti |
|---|---|---|
| **vlastný typovaný modul `shared/matrix.ts`** (odporúčam) | jeden kód pre klienta, služby aj CLI; Weftov model (zlúčené chaty, archív, offline IndexedDB, okná čítania) ostáva; nemení sa rýchlosť zmeraná v `overenie/rewrite` | Matrix API si píšeme sami (dnes už áno, len bez typov) |
| `matrix-js-sdk` | hotové, v TS, používa ho Element | má vlastný model miestností a timeline, takže by sa prepisovalo celé UI; ťažký sync v hlavnom vlákne; šifrovanie, jeho hlavná výhoda, klient nepotrebuje (šifrujú mosty) |
| `matrix-rust-sdk` cez WebAssembly | rýchle jadro, sliding sync | pre prehliadač je hotové len šifrovanie (`matrix-sdk-crypto-wasm`); celé SDK v prehliadači Element len plánuje (FOSDEM 2026); vlastné väzby by boli ďalšia variácia |

Keď `matrix-rust-sdk` vydá JS väzby pre celého klienta, oplatí sa to zmerať znova.

## Rozhodnutia

**R1, klient:** ako prepísať `app/`.

| Možnosť | Práca | Riziko |
|---|---|---|
| **A: ten istý kód v TS** (odporúčam): `app.js` sa skriptom rozdelí podľa jeho sekcií (`// ---- sync`, `inbox`, `view`…) na moduly `.ts`, `h()`/`render()`/`patchChildren()` ostáva | ~4 kolá | malé; skript sa dá pustiť znova na novší `main`, takže iné vlákna nemusia stáť |
| B: Svelte 5 alebo Solid | ~10+ kôl, celé UI nanovo | veľké; stack-bench (4.–5. 11.) ukázal, že framework rýchlosť nezlepší, vanilla bola v niektorých akciách rýchlejšia |

**R2, vlastné mosty Gmail a Outlook/Teams:** áno (posledná fáza, potom na asuse nebeží Weftov Python vôbec) alebo
nie (ostanú v Pythone ako mosty). Odporúčam áno.

**R3, malé služby v jednom procese:** kalendár, feed, odkazy, poslať neskôr, štafeta, „píše…“, sudca plánov, mapa
ľudí a nastavenie mostov v jednom procese Bun `weft-api`, každá na svojom dnešnom porte (Caddy sa nemení), alebo
každá vo vlastnom unite ako dnes. Dnes tieto služby zaberajú spolu ~230 MB (feed 111 MB); prázdny Bun má ~28 MB, takže
jeden proces ušetrí najviac. Proti: pád jednej zhodí všetky naraz (systemd ich hneď spustí znova). Odporúčam jeden
proces; archív a mosty ostávajú samostatné.

**R4, desktop:** Electron ostáva, len kód v TS (odporúčam). Tauri nie: na Linuxe je to WebKitGTK, v stack-bench
2× pomalší, a okná hovorov Messengera a Discordu potrebujú Chromium.

## Poradie

Každá fáza je samostatné zadanie (skill `zadanie`, súbor `GOAL-prepis.md` na asuse v `~/weft`). Každá končí
overením cez `tools/verify-on-asus`, commitom do `main`, pushom a nasadením. Každá fáza upraví aj `install.sh`
(Weft na inom stroji), aby spúšťal novú verziu. Vlákna na nových funkciách medzitým
bežia ďalej; prepis sa ich dotkne len v kroku 4 (klient), ktorý je skript.

0. **Príprava (1 kolo):** koreňový `package.json`/`tsconfig.json`/`bun.lock` s `connect` a `priamo`, `bun run check`
   v CI, `server/lib/` (HTTP, prihlásenie cez `whoami` ako `weft_users.py`, `public_net`, sqlite, konfigurácia,
   `matrix.ts`). Zmerať východisko: `overenie/rewrite/run.sh` pri CPU 4×, pamäť služieb. Vyňať Weft z výnimky
   „Existujúci projekt v JavaScripte alebo Pythone…“ v AGENTS.md (karchi-skills).
1. **Malé služby (2 kolá):** „píše…“, sudca plánov, mapa ľudí, poslať neskôr, štafeta, odkazy, kalendár, feed,
   nastavenie mostov. Kalendár začne z vetvy `t3/kalendar-ts-postgres` (22.–23. 11. už prepísaný do TS s testami); ten beží
   na Node (`node:http`, `node:test`, Postgres), takže sa prevedie na `Bun.serve`, `bun test` a dnešný súbor `calendars.json`.
2. **CLI `weft` (1 kolo):** tie isté príkazy a výstup; výstup starého a nového `weft` na tých istých príkazoch na
   čítanie sa porovná (`diff`), zápisy idú proti podvrhnutému serveru ako dnes v `overenie/weft-cli/`.
3. **Archív (2 kolá):** API a importy, aj shell `server/archive/import-messenger-from-x270`, ktorý volá ich Python. Nový proces najprv beží vedľa na inom porte len na čítanie a jeho odpovede
   sa porovnajú so starými na kópii `archive.db`; až potom výmena.
4. **Klient (~4 kolá):** skript rozdelí `app.js` na moduly `.ts`, `bun build` ich spojí, `tools/deploy-app` stavia z
   výsledku (namiesto dnešného `python3 tools/release-app.py`) a do každého releasu zapíše `build.json` s commitom,
   z ktorého vznikol (pre kontrolu 8). Potom typy po moduloch, kým `tsc --strict` neprejde bez výnimiek. Vložené knižnice za npm.
5. **Desktop (1 kolo):** `main`, `localsend`, `preload` a selftesty v TS, build pre Windows z CI.
6. **Nástroje a testy (1–2 kolá):** `tools/*.py`, `check-docs.py`, Python a `.cjs` testy, aj ich spúšťanie v CI
   (`.github/workflows/accessibility.yml`, `beeper-desktop.yml` volajú `setup-node`, `npm`, `node` a `python3`). Aj
   meranie `overenie/rewrite/run.sh` (dnes Python na prihlasovací token a `.cjs` cez Node) prejde na Bun, aby kontrola 5
   ostala spustiteľná. `tests/localsend/cli.sh`
   spúšťa test cez Node alebo Electron (`ELECTRON_RUN_AS_NODE`), ktorý TS nevie: dostane výstup `bun build`.
7. **Mosty Gmail a Microsoft (2–3 kolá, len ak R2 = áno).**
8. **Upratanie (1 kolo):** zmazať mŕtvy kód (vyššie), staré units `*.bak-python` po 14 dňoch bez návratu;
   `install.sh` inštaluje Bun namiesto `python3` a `python3-pil` (obrázky robí `sharp`); prepísať CLAUDE.md, README a CONTRIBUTING na nový stav.

Spolu odhadom 15–18 behov po ~3 hodiny. Odhad, nie meranie.

## Cesta späť

Pri každej výmene služby ostane na asuse jej Python súbor a unit `matrix-spike-<služba>.service.bak-python` (tak ako
pri EduPage 28. 11.). Späť: zastaviť unit, skopírovať `.bak-python` na jeho miesto, `daemon-reload`, spustiť. Dáta
sa prepisom nemenia, takže návrat nič nestratí. V repe vráti zmenu `git revert` jej commitu.

## Hotové keď

Príkazy sa spúšťajú v koreni repa na stroji s Bunom (na asuse v prihlasovacom shelli, `bash -lc`, kde je Bun na PATH).


1. `git ls-files '*.py' '*.js' '*.cjs' '*.mjs' ':!android'` ani
   `git ls-files -z ':!android' | xargs -0 grep -lE '^#!.*(python|node)'` nič nevypíšu (pri R2 = nie okrem
   `server/gmail/` a `server/microsoft/`), `grep -nE 'node|npm|python' .github/workflows/*.y*ml | grep -v windows-app.yml` nič, nič v repe už Python nevolá ani
   nespomína (`git grep -lE '\bpython3?\b|\.py\b' -- ':!android' ':!docs' ':!*.patch' ':!*.md'` nič; dnes ho chytí
   napr. `install.sh`, `tools/deploy-app`, units `server/*/matrix-spike-*.service`; pri R2 = nie okrem `server/gmail/` a
   `server/microsoft/`) a v `snap.html` nie je vložený skript (JSON dáta
   `type="application/json"` smú ostať); toto vypíše 0 (dnes 1):
   `bun -e 'let n=0;await new HTMLRewriter().on("script",{element(e){if(!e.hasAttribute("src")&&e.getAttribute("type")!=="application/json")n++}}).transform(new Response(Bun.file("server/relay/snap.html"))).text();console.log(n)'`.
2. Na asuse `grep -lE 'python|\.py' ~/.config/systemd/user/matrix-spike-*.service` nič nevypíše (súbory
   `.bak-python` maska nezachytí; berie aj units, ktoré práve nebežia, a skripty spúšťané cez shebang), pri R2 = nie
   okrem `gmail*` a `microsoft`.
3. `bun run check` v koreni prejde lokálne aj v CI.
4. Kontroly z CLAUDE.md dávajú aspoň to, čo pred prepisom (zoznam výsledkov sa uloží vo fáze 0), a staré Python
   testy každej služby prejdú proti jej novej verzii, kým sa nezmažú.
5. `overenie/rewrite/run.sh` pri CPU 4×: prepnutie chatu, klávesa v hľadaní a v composeri nie horšie ako východisko
   z fázy 0 o viac než 10 %; `noop-mutations.cjs` dá 0 zmien; `behave.cjs` prejde celé.
6. Súčet pamäte Weftových služieb na asuse (PSS + swap) nie je vyšší ako 30. 11. (~510 MB vrátane archívu a mostov
   Gmail a Microsoft).
7. Build pre Windows z CI prejde a `SPRAVY_SELFTEST=board`, selftesty hovorov a sledovania a `tests/localsend/` prejdú.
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
- ImapFlow na Buni: https://cdn.jsdelivr.net/npm/imapflow@2.9.1/README.md
