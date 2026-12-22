# Koncepty od agentov schválim na jednom mieste, jeden po druhom

Stav: funguje
Oblasť: app/src/main/62-approve.ts, app/src/main/04-stash.ts, app/src/main/13-send-later.ts, app/src/main/53-sidebar.ts, server/cli/weft.ts, server/cli/mcp.ts
Robím: agent odloží koncepty (`weft draft`), ja pod chatmi kliknem na „Na schválenie“ (alebo Ctrl+J).
Vidím: jednu kartu: komu to ide, posledné správy, prečo to agent píše a text, ktorý viem rovno upraviť (E).
Ctrl+Enter pošle, no až o 10 sekúnd, dovtedy ho Vrátiť (Ctrl+Z) zastaví. Delete zahodí, Enter otvorí v chate, ↑↓ prejde
na ďalší. Keď v chate pribudla správa alebo niečo čaká na okno na čítanie, karta to povie (správu neukáže) a pošle až
na druhé stlačenie. Mail sa otvorí vo formulári. Bez konceptov tam riadok nie je.
