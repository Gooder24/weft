# V kópii skupiny vidno, kto zo skupiny čo má prečítané

Stav: funguje
Oblasť: server/mirror/, app/src/mirror-text.ts, app/src/main/58-mirror.ts
Robím: pri kópii skupiny (pri vytváraní alebo v jej nastavení) zapnem „Smie vidieť, kto číta“ (kým to nezapnem, nič sa
nedeje).
Vidím: skupine raz príde správa, že Marek vidí, kto z nich ktorú správu má prečítanú; do kópie príde, ako sa pýta. Marek
napíše v kópii „/videli“ (ako odpoveď na správu, alebo bez nej pre najnovšiu) a dostane: Videli, Ešte nie, Či videli,
nevidno. „/nastavenia“ mu na WhatsAppe pošle anketu; keď v nej zvolí reakcie (alebo napíše „/reakcie zap“), na
posledných správach je odo mňa reakcia: znak človeka, keď ju má prečítanú jeden, 2️⃣ 3️⃣ … keď viacerí, ✅ keď všetci, pri
ktorých to vidno. Žiadny z tých príkazov do skupiny nejde. Po vypnutí reakcie zmiznú a kópia sa to dozvie.
