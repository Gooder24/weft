# So spojením čítam staré správy zo zariadenia, nie zo servera

Stav: funguje
Oblasť: app/src/main/03-offline.ts, app/src/main/09-ringing.ts, app/src/main/06-bridged-chats.ts, app/src/main/05-sync.ts, app/src/page-order.ts
Naozaj: áno
Robím: nechám Weft otvorený, kým si stiahne chaty, a potom v dlhom chate rolujem hore.
Vidím: staršie správy sú tam hneď a celé, a Weft si ich nepýta od asusu: číta ich z kópie v zariadení. Asusu sa spýta až na úplnom začiatku chatu, či nemá niečo staršie než kópia.
Vidím: správy poslané v tej istej chvíli (album, dve vety za sekundu na WhatsAppe) sú v poradí, v akom prišli, či ich Weft vzal zo zariadenia (aj bez spojenia), alebo zo servera.
Robím aj: otvorím Nastavenia → Správy.
Vidím: „Správy v zariadení“ hovorí, koľko chatov je v zariadení celých a koľko miesta zaberajú; keď miesto nestačí, povie to a sťahovanie stojí.
Poznámka: od 2026-12-10. Kópia je celá po poslednú správu, ktorú Weft videl, keď ju ukladal; čo prišlo potom a nie je načítané, príde z asusu a odtiaľ nadol už zo zariadenia. Keď do archívu na asuse pribudne import starých správ, Weft si chaty stiahne znova (hlavička X-Weft-Imports zoznamu starých chatov).
Kontrola naozaj: `tools/browser-slot bun features/run.ts --naozaj historia-zo-zariadenia` (Karchiho účet ako zariadenie „Weft: overenie“, nič neposiela, na konci sa odhlási; roluje len v kópii, asusu sa na staršie nepýta).
