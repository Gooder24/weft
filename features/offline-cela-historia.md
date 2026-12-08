# Bez spojenia so serverom mám celú históriu chatov

Stav: funguje
Oblasť: app/src/main/03-offline.ts, app/src/main/09-ringing.ts, app/src/main/02-boot.ts, app/src/sw.ts
Robím: na x270 bez spojenia s asusom otvorím Weft a v dlhom chate odrolujem úplne hore.
Vidím: všetky správy chatu, ktoré som predtým videl, nielen posledných pár desiatok.
Poznámka: offline kópia dnes drží len posledných 80 správ chatu (03-offline.ts).
Poznámka: od 2026-12-08 drží každú správu, ktorú Weft v chate načítal (hist:<id> v 03-offline.ts); predošlá poznámka platila do vtedy. Správy, ku ktorým som nikdy neodroloval, offline nie sú (Weft ich vopred nesťahuje).
