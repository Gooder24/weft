# Ctrl+K nájde staré správy v zariadení, bez servera

Stav: funguje
Oblasť: app/src/main/52-search-in-the-device.ts, app/src/search-worker.ts, app/src/device-search.ts, app/src/words.ts, app/src/main/35-search-new-chat-menus.ts, app/src/main/03-offline.ts, app/src/main/09-ringing.ts
Robím: nechám Weft otvorený, kým si stiahne chaty, stlačím Ctrl+K a napíšem slovo zo starej správy, ktorú Weft nemá načítanú (staršia správa dlhého chatu, starý mail).
Vidím: správu medzi výsledkami, a Weft sa na ňu asusu nepýta: hľadá v kópii v zariadení. Enter ju otvorí v jej chate, tiež z kópie.
Robím aj: to isté bez spojenia.
Vidím: správu nájde tiež.
Robím aj: starú správu, ktorú Weft nemá načítanú, medzitým na sieti upravím z iného zariadenia.
Vidím: Ctrl+K ju nájde podľa toho, čo hovorí teraz, nie podľa pôvodného textu, ako jednu správu (nie úpravu s hviezdičkou), a Enter ju ukáže v chate; kým úpravu nemá kópia, pýta sa Weft aj asusu.
Robím aj: úpravu dávno upravenej starej správy na sieti odstránia.
Vidím: Ctrl+K ju podľa slov úpravy už neukáže a nájde ju podľa textu, ktorý má znova.
Robím aj: nájdenú starú správu medzitým jej autor na sieti odstráni.
Vidím: Ctrl+K ju už neukáže, hoci jej slová sú ešte v kópii.
Robím aj: otvorím Nastavenia → Správy.
Vidím: „Správy v zariadení“ hovorí, či Ctrl+K hľadá staré správy v zariadení, alebo sa na ne ešte pýta aj servera.
Robím aj: zavriem Weft, otvorím ho znova a hneď hľadám starú správu.
Vidím: nájde ju bez čakania: slová chatov si Weft necháva v zariadení a pri štarte ich nečíta zo všetkých správ znova.
Poznámka: od 2026-12-11. Kým zariadenie nemá všetko (chat ešte nie je celý, prišli správy mimo kópie, kópie sa ešte čítajú), pýta sa Weft asusu ako predtým, takže výsledky nie sú nikdy horšie. Index drží worker v pamäti (na x270 okolo 45 MB), v desktopovej appke sa načíta sám po štarte, inde pri prvom Ctrl+K.
