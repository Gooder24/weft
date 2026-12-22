# Maily samy od seba: s kódom idú do koša, vybrané sa preposielajú ďalej

Stav: funguje
Oblasť: app/src/mail-forward.ts, app/src/main/48-mail-senders.ts, server/connect/host.ts, server/connect/token-mail.ts, server/connect/main.ts
Robím: otvorím Nastavenia → Maily. Pri odosielateľovi kliknem „Preposielať…“, napíšem, komu, a Enter. Potom
preposielanie vypnem, znova zapnem a zmažem. Vypnem a zapnem „Maily s kódom do koša“.
Vidím: „Maily s kódom do koša“ je zapnuté a hovorí, koľko ich už išlo (hodinu po príchode, zásielky a faktúry nie).
Preposielanie je riadok „od koho → komu“ s tým, koľko mailov poslalo a kedy naposledy; zlá adresa sa povie hneď pod
formulárom. Maily s kódom sa neprepošlú nikdy, každý iný raz.
