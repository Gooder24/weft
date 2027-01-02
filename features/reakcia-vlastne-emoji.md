# Reakcia vlastným emoji servera z Discordu je obrázok, nie adresa

Stav: funguje
Oblasť: app/app.css, app/src/main/11-emoji.ts, app/src/main/07-batches.ts, app/src/main/22-view.ts, app/src/main/30-gallery.ts
Robím: otvorím kanál z Discordu, kde niekto zareagoval vlastným emoji servera, a kliknem na tú reakciu.
Vidím: pod správou je malý obrázok toho emoji, nikdy „mxc://…“; po kliknutí je pri ňom 2 a je moja. Lišta pri správe vlastné emoji
neponúka. V inboxe so zapnutými reakciami je jeho názov („reakcia :pixelsrdce: na „…““).
