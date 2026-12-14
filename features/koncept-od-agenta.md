# Koncept, ktorý odloží agent, čaká v Odložených dole, nie nad inboxom ani ako značka pri chate

Stav: funguje
Oblasť: app/src/main/53-sidebar.ts, app/src/main/04-stash.ts, app/src/main/38-new-mail.ts, app/src/main/23-inbox-panels-shortcuts.ts, app/app.css
Robím: poviem agentovi, nech odloží koncept správy do chatu Kurz kreslenia a koncept nového mailu (`weft draft`).
Vidím: nad inboxom nie je pruh „Koncept mailu“ a Kurz kreslenia z inboxu zmizne; dole je „Odložené 2“, po rozbalení
riadok s adresou mailu „od agenta“ a Kurz kreslenia s „koncept“. Klik na mail otvorí formulár mailu, pravý klik ho
zmaže; v chate × zmaže koncept a chat sa vráti do inboxu.
