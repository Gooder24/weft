# Aby sa Weft nesekal: pred a po (24. 12. 2026)

Každé použitie prešiel Chromium nad vymysleným účtom takým veľkým ako skutočný (`tests/speed/`), kým chodili správy a
zariadenie si sťahovalo kópie chatov. Dve merania: počítač s procesorom 4× spomaleným a slabý notebook s 2 jadrami
(4 vlákna) bez spomalenia. „Blok“ je najdlhšia chvíľa, keď Weft na nič nereaguje; „vidno“ čas od klávesu či kliknutia po výsledok;
„písmeno“ čas od klávesu po písmeno na obrazovke (95 zo 100 / najhoršie). Všetko v ms.

| Použitie | Notebook pred | Notebook po | 4× pomalší pred | 4× pomalší po |
|---|---|---|---|---|
| Štart appky: blok, vidno | 300, 552 | 89, 608 | 772, 1192 | 314, 1078 |
| Krátka správa: písmeno | 62 / 126 | 8 / 9 | 105 / 128 | 13 / 21 |
| Dlhá správa: písmeno | 70 / 86 | 5 / 10 | 191 / 259 | 12 / 16 |
| Písanie v obrovskej skupine | 74 / 78 | 6 / 7 | 241 / 252 | 12 / 14 |
| Písanie, kým chodia správy | 108 / 138 | 5 / 9 | 246 / 902 | 17 / 25 |
| Odpoveď s citátom | 170 / 184 | 5 / 6 | 184 / 187 | 11 / 14 |
| Zmienka: najhoršie písmeno | 102 | 8 | 284 | 16 |
| Emoji: najhoršie písmeno | 260 | 7 | 374 | 17 |
| Odoslanie: vidno | 117 | 26 | 280 | 55 |
| Hľadanie chatu: vidno, najhoršie písmeno | 36, 369 | 30, 7 | 508, 855 | 10, 15 |
| Hľadanie slova: vidno, najhoršie písmeno | 178, 228 | 37, 19 | 105, 702 | 14, 34 |
| Hľadanie starej správy: vidno, najhoršie písmeno | 234, 189 | 23, 6 | 24, 504 | 35, 19 |
| Hľadanie v chate: vidno, najhoršie písmeno | 53, 96 | 39, 20 | 700, 1344 | 11, 19 |
| Nová správa: vidno | 79 | 43 | 168 | 133 |
| Otvorenie dlhého chatu: vidno | 120 | 29 | 328 | 80 |
| Otvorenie obrovskej skupiny: vidno | 76 | 30 | 166 | 68 |
| Prepnutie chatu: vidno | 91 | 33 | 187 | 60 |
| Reakcia: vidno | 53 | 22 | 156 | 37 |
| Listovanie do starej histórie: blok | 822 | 24 | 1860 | 44 |
| Listovanie zoznamu chatov: blok | 111 | 14 | 120 | 39 |
| Galéria: vidno | 47 | 54 | 122 | 100 |
| Otvorenie fotky: vidno | 197 | 18 | 454 | 44 |
| Feed: vidno | 481 | 60 | 1013 | 167 |
| Kalendár: vidno | 43 | 34 | 103 | 112 |
| Mapa ľudí: vidno | 219 | 29 | 619 | 114 |
| Nastavenia: vidno | 105 | 30 | 243 | 67 |
| Všetky maily: vidno | 73 | 59 | 130 | 129 |
| Otvorenie mailu: vidno | 96 | 22 | 108 | 43 |
| Otvorený Weft, chodia správy: blok | 451 | 22 | 1101 | 50 |
| Obnovenie po výpadku siete: blok, vidno | 964, 4558 | 37, 106 | 1795, 5425 | 139, 258 |
| Písanie po hodinách a prebudení | 653 / 708 | 21 / 22 | 1055 / 1140 | 33 / 35 |

Pri listovaní do histórie sa na 4× spomalenom počítači ojedinele ukáže 115 ms: vtedy si prehliadač sám upratuje pamäť.

Štart appky stiahne 613 kB namiesto 2759, nová verzia len rozdiel 1,3 kB až 50 kB namiesto 651 kB. Čo sa nesmie vrátiť, stráži
`features/weft-sa-neseka` (limity v `tests/speed/speed.ts`).

## Telefón a Labs (25. 12. 2026)

To isté meranie na malom telefóne (320 × 568, prst) a v Labs s 300 vecami; procesor 4× spomalený, stred z dvoch až
troch behov. Telefón predtým kreslil aj stránku, ktorú nevidno (kalendár za zoznamom, zoznam za otvoreným chatom).

| Použitie | Blok pred | Blok po | Vidno pred | Vidno po |
|---|---|---|---|---|
| Štart appky so zapnutými Labs | 387 | 277 | 1312 | 1014 |
| Moje veci | 92 | 38 | 104 | 47 |
| Moje veci: téma | 73 | 29 | 81 | 37 |
| Moje veci: hľadanie | 47 | 32 |  |  |
| Bez odpovede | 64 | 18 | 72 | 26 |
| Telefón: prvý raz Kalendár | 77 | 67 | 101 | 91 |
| Telefón: Správy | 90 | 31 | 121 | 60 |
| Telefón: Kalendár | 93 | 74 | 118 | 99 |
| Telefón: zoznam, chodia správy | 28 | 21 |  |  |
| Telefón: listovanie zoznamu | 19 | 18 |  |  |
| Telefón: otvorenie chatu | 57 | 63 | 99 | 103 |
| Telefón: listovanie v chate | 8 | 26 |  |  |
| Telefón: písanie, chodia správy | 26 | 22 |  |  |
| Telefón: späť na zoznam | 68 | 64 | 95 | 91 |
| Telefón: Moje veci | 96 | 31 | 119 | 54 |
| Telefón: Moje veci, listovanie | 11 | 7 |  |  |

Listovanie v chate samo nespomalelo: do dvoch z troch behov sa trafilo jednorazové triedenie „Mojich vecí“ (asi 30 ms, desať
sekúnd po prvom kalendári). S odloženým triedením vyšlo 10 ms.

„Moje veci“ pri štarte nič nesťahujú ani neposielajú: staršie správy si prečítajú, až keď ich otvoríš. Predtým to pri 1000
veciach bolo 22 žiadostí a 126 kB pri každom štarte.
