# Mail, ktorý som raz otvoril alebo dal Videné, sa v inboxe už neukáže

Stav: funguje
Oblasť: app/src/mail-senders.ts, app/src/main/07-batches.ts, app/src/main/16-forward.ts, app/src/main/23-inbox-panels-shortcuts.ts, app/src/main/48-mail-senders.ts
Robím: Martina chcem v inboxe. Mimo okna na čítanie mu príde mail a ja si ho otvorím cez Ctrl+é. Potom sa začne okno.
V inboxe zapnem aj prečítané chaty (Ctrl+Shift+S). V Maily dám každému odosielateľovi Videné (Ctrl+E).
Vidím: Martinov mail v inboxe nie je, ani medzi prečítanými, a nepočíta sa ako nový; keď od neho príde ďalší, v inboxe
je. Keď sú všetky maily v Maily videné, riadok Maily nad inboxom zmizne.
