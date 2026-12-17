# Po spustení Weft neukáže správy, ktoré som už videl

Stav: funguje
Oblasť: app/src/main/03-offline.ts, app/src/main/02-boot.ts, app/src/main/05-sync.ts, app/src/main/16-forward.ts, app/src/main/19-inbox.ts, app/src/main/21-actions.ts, app/src/main/23-inbox-panels-shortcuts.ts
Robím: v inboxe len s neprečítanými otvorím chat, ďalší archivujem, tretí prečítam na mobile. Weft hneď zavriem a spustím
znova, keď asus odpovedá pomaly. Potom to isté bez siete, a čo prečítam bez siete, otvorím znova so sieťou.
Vidím: kým asus neodpovie, je v inboxe „Sťahujem správy…“ a ani jeden z tých chatov sa neukáže ani na chvíľu; potom
prídu len naozaj neprečítané. Bez siete sú tam neprečítané z uloženej kópie, prečítaný chat medzi nimi nie je, a po
návrate siete ostane prečítaný.
