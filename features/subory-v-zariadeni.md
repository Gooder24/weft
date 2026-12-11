# Fotky, videá a súbory starých správ mám v zariadení

Stav: funguje
Oblasť: app/src/main/51-files-in-the-device.ts, app/src/main/03-offline.ts, app/src/main/17-authenticated-media.ts, app/src/main/26-shared-reels-and-stories.ts, app/src/main/46-moving-over-from-beeper.ts, app/src/sw.ts
Robím: v Nastaveniach → Správy zapnem „Držať v zariadení aj fotky, videá a súbory“ (v mojej desktopovej appke je to zapnuté samo; v appke pozvaného človeka nie, kým si to nezapne) a nechám Weft otvorený.
Vidím: riadok pod tým hovorí, pri koľkých chatoch sú súbory hotové, až po „Súbory všetkých N chatov sú v zariadení“. Keď miesto nestačí, povie to a sťahovanie stojí.
Robím aj: otvorím chat so starou fotkou, videom, hlasovkou či prílohou a fotku si otvorím veľkú.
Vidím: sú tam hneď a Weft si ich nepýta od asusu: číta ich z kópie v zariadení. Bez spojenia so serverom sa ukážu tiež.
Robím aj: prepínač vypnem.
Vidím: kópia súborov sa zo zariadenia zmaže a súbory zas chodia zo servera, keď ich otvorím.
Poznámka: od 2026-12-11. Sťahuje sa len to, čo asus už má (homeserver a archív, aj zo starých chatov a mailov); súbor, ktorý asus nemá (príloha z Discordu, ktorú nikto neotvoril), sa nepýta, takže sa pri tom žiadna sieť nič nedozvie. Náhľady v galérii (Ctrl+P), obrázky odkazov a profilové fotky idú po starom. Cez mobilné dáta sa nesťahuje.
