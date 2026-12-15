# Ctrl+Z vráti text, ktorý som v poli správy zmazal

Stav: funguje
Oblasť: app/src/main/23-inbox-panels-shortcuts.ts, app/src/main/31-editing-and-deleting-own.ts, app/src/main/47-one-time-codes.ts
Robím: v otvorenom chate napíšem text, zmažem ho Ctrl+Shift+Backspace a stlačím Ctrl+Z; v prázdnom poli po odoslaní stlačím Ctrl+Z.
Vidím: zmazaný text je späť v poli; po odoslaní Ctrl+Z otvorí úpravu mojej poslednej správy.
Robím aj: po vrátení Ctrl+Shift+Z a znova Ctrl+Z; zmažem text, otvorím iný chat, vrátim sa a stlačím Ctrl+Z.
Vidím aj: text je zas späť; po návrate z iného chatu Ctrl+Z otvorí úpravu mojej poslednej správy.
