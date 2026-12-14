# Mail je v inboxe len v okne na čítanie, Ctrl+é otvorí všetky maily nefiltrované; mail s kódom v inboxe nie je, kým to Labs nedovolí

Stav: funguje
Oblasť: app/src/mail-code.ts, app/src/main/05-sync.ts, app/src/main/07-batches.ts, app/src/main/48-mail-senders.ts, app/src/main/50-shipments.ts, app/src/main/23-inbox-panels-shortcuts.ts
Robím: dám Chcem Martinovi a účtu, ktorý posiela overovacie kódy. Počas okna pozriem inbox, potom zapnem Nastavenia →
Labs → „Ukázať maily s kódom aj v inboxe“. Okno skončí a príde nový mail s kódom; stlačím Ctrl+é a znova Ctrl+é.
Vidím: Martinov mail je v inboxe, mail s kódom nie (ani v Maily), kým ho Labs nepustí. Mimo okna nový mail do inboxu
nepríde a riadok Maily namiesto počtu povie „Ctrl+é všetky maily“; Ctrl+é otvorí „Všetky maily“ so všetkými mailmi (aj s kódom,
aj od nerozhodnutých odosielateľov), druhé Ctrl+é ma vráti do inboxu.
