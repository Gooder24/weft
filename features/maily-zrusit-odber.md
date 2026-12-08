# Maily: O zruší odber a čo od odosielateľa príde potom, ide do koša

Stav: funguje
Oblasť: app/src/main/48-mail-senders.ts, server/connect/unsubscribe.ts, server/connect/host.ts, server/connect/main.ts, server/lib/public-net.ts
Robím: v Maily vyberiem odosielateľa a stlačím O; Enter zruší odber, Esc nič nespraví.
Vidím: okno „Zrušiť odber“, ktoré povie, ako sa od nich odhlásim (jedným klikom, mailom, na ich stránke alebo vôbec)
a že ich ďalšie maily pôjdu do koša; po Enter je odosielateľ v Nastaveniach → Maily „Odber zrušený“ a počet mailov,
ktoré odvtedy išli do koša.
