# Inbox ukáže reakcie a odstránené správy len keď chcem, a odstránená správa nenechá chat neprečítaný

Stav: funguje
Oblasť: app/src/main/07-batches.ts, app/src/main/20-merged-chats.ts, app/src/main/22-view.ts, app/src/main/46-moving-over-from-beeper.ts, app/src/main/16-forward.ts
Robím: niekto v skupine pošle správu a odstráni ju alebo zareaguje na moju správu, aj keď nemám otvorené okno na čítanie; spustím Weft znova. V Nastaveniach → Správy → Inbox zapnem „Ukázať v inboxe aj reakcie a odstránené správy“.
Vidím: predvolene riadok chatu ukazuje poslednú správu, ktorá ostala, a chat nie je neprečítaný ani po znovuspustení. Zapnuté: riadok ukáže „Meno: reakcia 👍 na „…““ alebo „Správa bola odstránená“, keď sú najnovšie, a chat sa posunie hore.
