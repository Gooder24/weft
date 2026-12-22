# Maily: Nechcem sa od odosielateľa aj odhlási a jeho maily idú do koša, nové aj staré

Stav: funguje
Oblasť: app/src/main/48-mail-senders.ts, server/connect/unsubscribe.ts, server/connect/host.ts, server/connect/main.ts, server/lib/public-net.ts
Robím: v Maily vyberiem odosielateľa a stlačím N (aj O); potom otvorím Nastavenia → Maily a filter Nechcem (3).
Vidím: odosielateľ zmizne a správa povie, že Weft sa od neho o 2 minúty odhlási, ak to ponúka, a jeho maily pôjdu
do koša, aj staré (objednávky, faktúry a maily s prílohou ostanú, aj ľudia píšuci cez skupinu); v Nastaveniach → Maily pri každom Nechcem stojí, ako odhlásenie dopadlo (jedným klikom, mailom, len na ich
stránke, alebo skupina, z ktorej Weft sám neodíde a ponúkne „Odísť zo skupiny“) a koľko mailov išlo do koša.
