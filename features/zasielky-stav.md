# Zásielka ukazuje, kde je, nie svoje maily: vo Feede alebo v Správach, ako si vyberiem v Labs

Stav: funguje
Naozaj: áno
Oblasť: app/src/main/50-shipments.ts, app/src/main/22-view.ts, app/src/main/32-blocks-the-rail-beside.ts, app/src/main/20-merged-chats.ts, app/src/main/41-home-and-daily-reading.ts, app/src/main/45-chat-accounts.ts, app/src/main/09-ringing.ts, server/connect/track.ts, server/connect/host.ts, server/connect/connectors/orders.ts, server/connect/connectors/packeta.ts, server/connect/connectors/vinted.ts, app/app.css
Robím: otvorím Feed (Ctrl+Shift+F); potom Ctrl+K napíšem názov veci a Enter; potom Nastavenia (Ctrl+,) → Labs →
„V Správach“ a pozriem inbox.
Vidím: predvolene („Vo Feede“) zásielky nie sú v inboxe ani nezvonia, tlačidlo Feedu povie, keď ma niektorá potrebuje,
a Feed má hore „Zásielky“ (aj bez okna na čítanie): kartu každej zásielky s názvom, pruhom, percentami, fázou, krokmi
cesty, odkedy, čo treba odo mňa („Treba ťa: …“), či mešká, kde uviazla a prečo, a čo príde ďalej a do kedy. Ctrl+K
chat zásielky nájde a ten má tú istú kartu. Po „V Správach“ je každá zásielka riadok v inboxe so stavom (pruh s
percentami a fázou, „Treba ťa: …“ alebo „Mešká N dní“) a bežný posun ju neoznačí ako neprečítanú.
