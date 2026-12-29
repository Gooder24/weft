# Fotku alebo správu z hociktorého chatu prepošlem na e-mail a vyberiem, z ktorého účtu

Stav: funguje
Oblasť: app/src/mail-account.ts, app/src/main/38-new-mail.ts, app/src/main/16-forward.ts, app/src/main/15-relay.ts, app/src/main/37-new-whatsapp-group.ts, server/cli/weft.ts
Robím: v chate na WhatsAppe dám pri fotke Preposlať a namiesto mena napíšem e-mailovú adresu.
Vidím: „Poslať mailom na … z účtu“ a pod tým moje účty; pri adrese z firmy je prvý firemný, šípkou vyberiem iný.
Vidím: Enter otvorí mail s adresou, účtom a fotkou v prílohe; nič neodíde, kým nestlačím Odoslať.
Vidím: v novom maile sa účet v poli Od zmení podľa adresy, kým ho nevyberiem sám; Weft si pamätá, z ktorého som tej adrese písal naposledy.
