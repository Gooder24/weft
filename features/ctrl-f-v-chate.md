# Ctrl+F v otvorenom chate nájde slovo a skočí naň

Stav: funguje
Oblasť: app/src/main/49-chat-find.ts, app/src/main/31-editing-and-deleting-own.ts, app/src/main/35-search-new-chat-menus.ts, app/src/main/52-search-in-the-device.ts, app/src/search-worker.ts, app/src/main/23-inbox-panels-shortcuts.ts, app/src/main/32-blocks-the-rail-beside.ts, app/src/main/22-view.ts
Robím: v otvorenom chate stlačím Ctrl+F a napíšem slovo zo staršej správy.
Vidím: pole hľadania v tomto chate (nie Ctrl+K pre všetky chaty); chat skočí na správu so slovom a slovo je zvýraznené.
Vidím aj: Enter ide na staršiu zhodu, Shift+Enter na novšiu; Esc pole zavrie a kurzor je späť v poli správy. Bez otvoreného chatu Ctrl+F Weft nechytá.
Vidím aj: písanie a Enter hľadajú len v načítaných správach a staršie samy nenačítavajú, takže sa nič neseká.
Robím aj: stlačím tlačidlo „Hľadať v celej konverzácii“ vedľa poľa (aj Tab a Enter), aj bez spojenia.
Vidím: počet zhôd z celej konverzácie, nie z iných chatov; pole má ďalej kurzor a Enter ide aj na staré zhody, z ktorých sa kreslí len okolie. Keď napíšem iné slovo, hľadá sa zas len v načítaných a tlačidlo je späť.
Poznámka: kedysi bolo (staré commity v weft-archive); v dnešnom kóde je Ctrl+F len v Automatizáciách a v Ctrl+K.
Poznámka: od 2026-12-08 je späť (app/src/main/49-chat-find.ts); predošlá poznámka platila do vtedy.
Poznámka: od 2026-12-31 celú konverzáciu prehľadá až tlačidlo (Karchi: „aby sa to automaticky nemuselo vyhľadávať celé a začať sekať“); predtým staršiu históriu načítaval Enter sám.
