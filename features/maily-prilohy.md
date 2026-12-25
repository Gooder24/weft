# Fotky a súbory z mailu otvorím alebo stiahnem rovno v Mailoch aj v otvorenom maile, z Gmailu aj z Outlooku

Stav: funguje
Oblasť: app/src/main/48-mail-senders.ts, app/src/main/26-shared-reels-and-stories.ts, app/src/main/24-open-chat.ts, app/src/main/05-sync.ts, server/archive/**, server/microsoft/**
Naozaj: áno
Robím: v okne na čítanie otvorím Maily a odosielateľa, ktorý poslal fotku a súbor. Kliknem na fotku, potom na súbor,
potom otvorím celý mail. To isté pri Outlooku, ktorého súbory server ešte nemá.
Vidím: pod textom mailu je malá fotka a súbory s názvom a veľkosťou, nie text „[Príloha: …]“. Fotka sa otvorí
veľká, súbor sa stiahne; fotka z Outlooku sa po kliknutí stiahne zo schránky, otvorí a odvtedy je v maile vidno.
Naozaj: maily s prílohou za posledných 30 dní, ktoré ešte sú v schránke, majú svoje súbory.
