// Curated pile of real-world account bans, locks, shadowbans and forced logouts from bridges and unofficial clients.
// Stored in bany-data.json so `bun tools/prehlad/bany-pridaj.ts` can add cases and record reach-out replies cleanly.
import DATA from "./bany-data.json";
import type { BanPripad } from "./typy.ts";

export const BANY: BanPripad[] = (DATA as BanPripad[]).slice().sort((a, b) => b.datum.localeCompare(a.datum));
