# Udalosť vie, či je to videohovor, hovor alebo osobne, a videohovor dostane Teams odkaz

Stav: funguje
Oblasť: app/src/meet-mode.ts, app/src/main/42-calendar.ts, app/src/main/57-booking.ts
Robím: pod správou s termínom kliknem „Pridať do kalendára“, alebo v kalendári „+ Nová“, a v editore vyberiem Spôsob;
pri videohovore s pripojeným Teams zaškrtnem „Vytvoriť Teams stretnutie s odkazom“ a uložím.
Vidím: návrh pod správou povie aj spôsob („zajtra 17:00 · Videohovor“) a editor ho má vyplnený (odkaz na Teams, Meet či
Zoom zo správy je rovno miesto). Uložená udalosť má v detaile Spôsob a pri videohovore „Pripojiť sa“ s odkazom Teams
stretnutia, ktoré vzniklo v Teams kalendári.
