# Bez spojenia so serverom mám celú históriu chatov

Stav: funguje
Oblasť: app/src/main/03-offline.ts, app/src/main/09-ringing.ts, app/src/main/02-boot.ts, app/src/sw.ts
Naozaj: áno
Robím: na x270 bez spojenia s asusom otvorím Weft a v dlhom chate odrolujem úplne hore.
Vidím: všetky správy chatu, ktoré som predtým videl, nielen posledných pár desiatok.
Poznámka: offline kópia dnes drží len posledných 80 správ chatu (03-offline.ts).
Poznámka: od 2026-12-08 drží každú správu, ktorú Weft v chate načítal (hist:<id> v 03-offline.ts); predošlá poznámka platila do vtedy. Správy, ku ktorým som nikdy neodroloval, offline nie sú (Weft ich vopred nesťahuje).
Robím aj: so spojením Weft len nechám otvorený, potom bez spojenia otvorím chat, ktorý som nikdy neodroloval.
Poznámka: od 2026-12-08 popoludní si Weft so spojením sám stiahne celú históriu chatov (najnovšie chaty prvé; bez mailov a EduPage, tá má vlastnú kópiu) z toho, čo už má asus, a siete sa pri tom na nič nepýta (archív `stored=1`). Predošlá poznámka o neodrolovaných správach platila do vtedy.
Poznámka: od 2026-12-10 si Weft stiahne aj staré chaty, ktoré má len archív, a mailové vlákna (každú sieť, každého človeka); predošlá poznámka „bez mailov“ platila do vtedy. Koľko chatov je celých a či miesto stačí, hovoria Nastavenia → Správy → „Správy v zariadení“ (funkcia historia-zo-zariadenia).
Kontrola naozaj: `tools/browser-slot bun features/run.ts --naozaj offline-cela-historia` (Karchiho účet ako zariadenie „Weft: overenie“, nič neposiela, na konci sa odhlási).
