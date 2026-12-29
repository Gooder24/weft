# Stará hlasovka sa prehrá ako nová

Stav: funguje
Oblasť: app/src/main/27-voice-messages.ts, app/src/main/26-shared-reels-and-stories.ts, app/src/main/24-open-chat.ts, app/src/main/07-batches.ts, server/archive/bridges.ts, server/archive/index.ts
Robím: v chate prejdem na staré správy, kde je hlasovka, a stlačím prehrať.
Vidím: každá hlasovka má ten istý prehrávač ako dnešná, nikde nie je len text „[Zvuková správa]“ ani tlačidlo na stiahnutie, a hrá.
Vidím: všetky majú vlnku z rovnakých stĺpcov, nikde nie je len čiara; po prvom pustení má každá svoju vlnku a dĺžku a ostanú jej aj po obnovení.
Vidím: hlasovku, ktorej súbor Weft ešte nemá, si vypýta zo siete, až keď ju pustím, nie skôr.
