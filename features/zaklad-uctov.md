# Každý účet vie základné veci: čítať, písať, súbory, odpovedať, reagovať, upraviť, zmazať, nájsť človeka a pridať ho

Stav: funguje
Oblasť: app/src/main/{05,06,23,24,30,31,33,34,36,37,38,45,71}-*.ts, app/src/main/35-search-new-chat-menus.ts, features/zaklad-uctov.*
Naozaj: áno
Robím: na každom pripojenom účte prečítam správu, otvorím fotku a stiahnem súbor, napíšem, pošlem súbor, odpoviem na
správu, dám reakciu, upravím svoju správu, zmažem ju, začnem chat s novým človekom a pridám človeka do skupiny.
V maile prečítam mail, otvorím jeho prílohu, napíšem nový, pošlem ho so súborom, odpoviem, zmažem ho a nájdem človeka.
Vidím: všetko z toho ide všade. Čo nejde, je vymenované tu, a pri novej sieti alebo výnimke sa Weft pýta Karchiho:
bez jeho súhlasu výnimka nepribudne a sieť bez tejto skúšky neprejde. Naozaj: čo Weft pri sieti sľubuje, dovolí aj jej most.

## Výnimky

„sieť nedovolí“ znamená, že to sieť alebo jej most nevie; „chýba“ znamená, že to má vedieť Weft a ešte nevie.

- edupage sieť nedovolí: reagovať (EduPage reakcie nemá), upraviť (odoslaná správa sa nemení), zmazať (odoslaná správa ostáva), pridať do skupiny (skupiny robí škola)
- x sieť nedovolí: upraviť (most to nevie)
- x chýba: nájsť človeka, pridať do skupiny
- discord chýba: pridať do skupiny
- teams chýba: pridať do skupiny
- telegram chýba: pridať do skupiny
- matrix chýba: pridať do skupiny
- priamo chýba: pridať do skupiny
- gmail chýba: zmazať
- outlook chýba: zmazať
