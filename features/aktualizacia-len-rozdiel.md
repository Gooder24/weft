# Nová verzia Weftu sa stiahne len ako rozdiel, a staré verzie nezaberajú miesto

Stav: funguje
Oblasť: app/src/sw.ts, app/src/release-patch.ts, app/src/updates.ts, tools/release-patch.ts, tools/build-app.ts
Robím: mám otvorený Weft, vyjde nová verzia a kliknem „Aktualizovať Weft“. Inokedy Weft otvorím až po jej vydaní. Potom
vypadne server a otvorím ho znova.
Vidím: beží nová verzia a stiahlo sa pre ňu najviac 60 kB (celá má vyše 500 kB). Keď sa rozdiel nedá použiť, stiahne sa
celá a Weft funguje ďalej. Otvorí sa aj bez servera a v zariadení ostanú najviac tri posledné verzie.
