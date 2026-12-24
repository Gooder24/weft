# YouTube video vo Feede sa prehrá priamo vo Wefte a míňa spoločnú hodinu

Stav: funguje
Oblasť: app/src/feed.ts, desktop/youtube.js, desktop/main.js
Robím: v desktopovej appke otvorím vo Feede video z YouTube, stlačím Enter (alebo „Spustiť hodinu a prehrať“), potom
„Zastaviť čas“ a znova Enter.
Vidím: kým hodina nebeží, len koľko minút z nej dnes zostáva a tlačidlo, žiadny prehrávač. Po spustení hrá video priamo
v čítačke, samo, bez odporúčaní, pod ním zostávajúci čas a „Zastaviť čas“; po zastavení zmizne a znova ide od miesta,
kde skončilo. Keď sa hodina minie alebo počítadlo nebeží, prehrávač zmizne a napíše prečo. Video z YouTube zo správy sa
otvorí v okne odkazu z tej istej hodiny (keď nebeží, najprv sa spýta), nikdy cez asus, a po hodine sa okno zavrie. V mobile a na webe ostáva „Otvoriť originál“.
