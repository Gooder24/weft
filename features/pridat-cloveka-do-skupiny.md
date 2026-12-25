# Do existujúcej skupiny pridám človeka, ktorého mám uloženého alebo s ním mám chat

Stav: funguje
Oblasť: app/src/main/71-add-to-group.ts, app/src/main/37-new-whatsapp-group.ts, app/src/main/33-discord-without-the-bridge.ts, app/src/main/38-new-mail.ts, app/src/main/40-the-card-beside-a.ts, app/src/main/06-bridged-chats.ts
Robím: v skupine na WhatsAppe otvorím členov → „Pridať človeka do skupiny…“ (aj menu chatu a Ctrl+J), napíšem meno
uloženého kontaktu, s ktorým nemám chat, a dám Enter. Potom skúsim niekoho, kto to má v súkromí zakázané, a skupinu na Messengeri.
Vidím: Weft sa najprv spýta, potom je človek medzi členmi. Pri zakázanom napíše, že to nedovoľuje ich súkromie a mám im
poslať odkaz. Na Messengeri ponúkne len ľudí z Messengera; v chate s jedným človekom to neponúka.
