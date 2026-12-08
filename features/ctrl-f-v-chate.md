# Ctrl+F v otvorenom chate nájde slovo a skočí naň

Stav: funguje
Oblasť: app/src/main/49-chat-find.ts, app/src/main/23-inbox-panels-shortcuts.ts, app/src/main/32-blocks-the-rail-beside.ts, app/src/main/22-view.ts
Robím: v otvorenom chate stlačím Ctrl+F a napíšem slovo zo staršej správy.
Vidím: pole hľadania v tomto chate (nie Ctrl+K pre všetky chaty); chat skočí na správu so slovom a slovo je zvýraznené.
Vidím aj: Enter ide na staršiu zhodu (aj zo staršej histórie), Shift+Enter na novšiu; Esc pole zavrie a kurzor je späť v poli správy. Bez otvoreného chatu Ctrl+F Weft nechytá.
Poznámka: kedysi bolo (staré commity v weft-archive); v dnešnom kóde je Ctrl+F len v Automatizáciách a v Ctrl+K.
Poznámka: od 2026-12-08 je späť (app/src/main/49-chat-find.ts); predošlá poznámka platila do vtedy.
