# Správa na EduPage odíde aj keď odkliknem a idem ďalej

Stav: funguje
Oblasť: app/src/main/21-actions.ts, app/src/main/34-new-edupage-message.ts, app/src/main/03-offline.ts, app/src/main/17-authenticated-media.ts, app/src/main/22-view.ts
Robím: napíšem novú správu na EduPage (Ctrl+N, učiteľ) a stlačím Enter, keď asus práve neodpovedá; hneď kliknem na iný chat, prípadne Weft zavriem a otvorím.
Vidím: žiadne okno „neodoslala sa“; správa je vo vlákne s „čaká na sieť“ a keď je sieť späť, odíde sama, raz, a ja ostanem v chate, kde som.
