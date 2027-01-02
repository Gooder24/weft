# Weft na ploche iPhonu sa otvorí ako appka a prihlási sa sám
Stav: funguje
Oblasť: app/src/main/75-on-the-phone.ts, app/src/main/02-boot.ts, app/src/main/05-sync.ts, app/index.html, app/manifest.webmanifest, server/phonelogin/**
Robím: na svojom iPhone otvorím Weft v Safari, pridám ho na plochu a otvorím z ikony. Neskôr sa k nemu vrátim po chvíli v inej appke.
Vidím: v Safari tlačidlo Prihlásiť ma bez hesla. Z ikony sa otvoria rovno moje správy bez mena a hesla. Po návrate sa Weft hneď opýta na nové správy. Keď sa odhlásim, sám ma už neprihlási. Cudzie zariadenie tlačidlo nevidí.
