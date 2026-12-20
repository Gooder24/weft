// CLI for keeping the ban pile (tools/prehlad/bany-data.json) continuously up to date:
//   bun tools/prehlad/bany-pridaj.ts list [--na-oslovenie] [--siet <id>]
//   bun tools/prehlad/bany-pridaj.ts sync [--add]   reads new GitHub ban signals from ~/.cache/weft-prehlad/stav.json
//   bun tools/prehlad/bany-pridaj.ts add --siet <id> --zasah <ban|docasny|shadowban|odpojenie> --nastroj <name> \
//     --autor <handle> --odkaz <url> --co <summary> [--pricina <text>] [--stav-priciny znama|neista|neznama] \
//     [--oslovenie na-oslovenie|oslovene|odpovedal|netreba] [--datum YYYY-MM-DD] [--zdroj <label>]
//   bun tools/prehlad/bany-pridaj.ts odpoved --id <id> [--oslovenie oslovene|odpovedal|netreba] \
//     [--stav-priciny znama|neista|neznama] [--pricina <text>] [--odpoved <text>]
//
// After editing, run `tools/prehlad/deploy.sh` to publish to weft.dvoriste.xyz and update the copy on x270.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BanPripad, BanStavPriciny, BanZasah, OslovenieStav, Stav } from "./typy.ts";

const DATA_PATH = join(import.meta.dir, "bany-data.json");
const STAV_PATH = join(homedir(), ".cache/weft-prehlad/stav.json");
const ZASAHY: BanZasah[] = ["ban", "docasny", "shadowban", "odpojenie"];
const STAVY_PRICINY: BanStavPriciny[] = ["znama", "neista", "neznama"];
const OSLOVENIA: OslovenieStav[] = ["na-oslovenie", "oslovene", "odpovedal", "netreba"];

const load = (): BanPripad[] => JSON.parse(readFileSync(DATA_PATH, "utf8")) as BanPripad[];
const save = (items: BanPripad[]) => {
  items.sort((a, b) => b.datum.localeCompare(a.datum) || a.id.localeCompare(b.id));
  writeFileSync(DATA_PATH, `${JSON.stringify(items, null, 2)}\n`);
};
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);

const cmd = process.argv[2] ?? "list";

if (cmd === "list") {
  const items = load().filter((b) =>
    (!process.argv.includes("--na-oslovenie") || b.oslovenie === "na-oslovenie")
    && (!arg("siet") || b.siet === arg("siet")),
  );
  console.log(`${items.length} prípadov:`);
  for (const b of items) {
    console.log(`- [${b.datum}] ${b.id} (${b.siet}, ${b.zasah}, príčina:${b.stavPriciny}, oslovenie:${b.oslovenie}) ${b.autor} — ${b.coSaStalo.slice(0, 90)}`);
  }
} else if (cmd === "sync") {
  if (!existsSync(STAV_PATH)) {
    console.error(`Chýba ${STAV_PATH}; najprv spusti bun tools/prehlad/zber.ts --no-copy`);
    process.exit(1);
  }
  const stav = JSON.parse(readFileSync(STAV_PATH, "utf8")) as Stav;
  const items = load();
  const zname = new Set(items.map((x) => x.odkaz.replace(/#.*$/, "")));
  const nove = (stav.noveBany ?? []).filter((n) => !n.vZbierke && !zname.has(n.odkaz.replace(/#.*$/, "")));
  console.log(`Nájdených ${nove.length} nových hlásení mimo zbierky:`);
  for (const n of nove) {
    console.log(`  [${new Date(n.vytvorene).toISOString().slice(0, 10)}] ${n.siet} · ${n.repo}#${n.cislo} (${n.autor}): ${n.nazov}\n    ${n.odkaz}`);
  }
  if (process.argv.includes("--add") && nove.length) {
    for (const n of nove) {
      const id = slug(`${n.repo.split("/")[1] ?? n.siet}-${n.cislo}-${n.autor.replace(/^@/, "")}`);
      if (items.some((x) => x.id === id)) continue;
      items.push({
        id,
        siet: n.siet,
        zasah: /shadowban/i.test(n.nazov) ? "shadowban" : /logout|unofficial|risk/i.test(n.nazov) ? "odpojenie" : /\bban\b|banned|disabled/i.test(n.nazov) ? "ban" : "docasny",
        nastroj: n.repo.split("/")[1] ?? n.repo,
        datum: new Date(n.vytvorene).toISOString().slice(0, 10),
        autor: n.autor,
        zdrojMeno: `GitHub ${n.repo} #${n.cislo}`,
        odkaz: n.odkaz,
        kontaktUrl: n.autor.startsWith("@") ? `https://github.com/${n.autor.slice(1)}` : undefined,
        coSaStalo: n.uryvok ? `${n.nazov} — ${n.uryvok}` : n.nazov,
        pricina: "Neznáma (automaticky zachytené z GitHubu; doplň po prečítaní alebo oslovení autora).",
        stavPriciny: "neznama",
        oslovenie: "na-oslovenie",
        otazky: [
          "Akú verziu mosta si mal a bežal na domácej IP alebo na VPS?",
          "Bol zapnutý backfill a čo si robil tesne pred zásahom?",
          "Vrátila platforma účet po odvolaní?",
        ],
      });
    }
    save(items);
    console.log(`Uložené do ${DATA_PATH}. Teraz spusti tools/prehlad/deploy.sh.`);
  }
} else if (cmd === "add") {
  const siet = arg("siet");
  const zasah = arg("zasah") as BanZasah | undefined;
  const nastroj = arg("nastroj");
  const autor = arg("autor");
  const odkaz = arg("odkaz");
  const coSaStalo = arg("co");
  if (!siet || !zasah || !ZASAHY.includes(zasah) || !nastroj || !autor || !odkaz || !coSaStalo) {
    console.error("Treba: --siet <id> --zasah <ban|docasny|shadowban|odpojenie> --nastroj <meno> --autor <@meno> --odkaz <url> --co <popis>");
    process.exit(2);
  }
  const stavPriciny = (arg("stav-priciny") ?? (arg("pricina") ? "znama" : "neznama")) as BanStavPriciny;
  if (!STAVY_PRICINY.includes(stavPriciny)) { console.error(`Neplatný --stav-priciny: ${stavPriciny}`); process.exit(2); }
  const oslovenie = (arg("oslovenie") ?? (stavPriciny === "znama" ? "netreba" : "na-oslovenie")) as OslovenieStav;
  if (!OSLOVENIA.includes(oslovenie)) { console.error(`Neplatné --oslovenie: ${oslovenie}`); process.exit(2); }
  const datum = arg("datum") ?? new Date().toISOString().slice(0, 10);
  const items = load();
  if (items.some((x) => x.odkaz === odkaz)) { console.error(`Prípad s odkazom ${odkaz} už v zbierke je.`); process.exit(1); }
  const id = arg("id") ?? slug(`${siet}-${datum.slice(0, 7)}-${autor.replace(/^@/, "")}`);
  items.push({
    id,
    siet,
    zasah,
    nastroj,
    datum,
    autor,
    zdrojMeno: arg("zdroj") ?? new URL(odkaz).hostname.replace(/^www\./, ""),
    odkaz,
    kontaktUrl: arg("kontakt"),
    coSaStalo,
    pricina: arg("pricina") ?? "Neznáma — zatiaľ neuviedli dôvod, treba autora osloviť.",
    stavPriciny,
    oslovenie,
    otazky: oslovenie === "na-oslovenie"
      ? ["Akú verziu mosta si použil a bežal na domácej IP alebo VPS?", "Bol zapnutý backfill a čo si urobil tesne pred banom?"]
      : undefined,
  });
  save(items);
  console.log(`Pridané: ${id} → ${DATA_PATH}. Publikuj cez tools/prehlad/deploy.sh.`);
} else if (cmd === "odpoved") {
  const id = arg("id");
  if (!id) { console.error("Treba --id <id>"); process.exit(2); }
  const items = load();
  const item = items.find((x) => x.id === id);
  if (!item) { console.error(`Neznáme id: ${id}`); process.exit(1); }
  const osl = arg("oslovenie") as OslovenieStav | undefined;
  const st = arg("stav-priciny") as BanStavPriciny | undefined;
  if (osl) {
    if (!OSLOVENIA.includes(osl)) { console.error(`Neplatné --oslovenie: ${osl}`); process.exit(2); }
    item.oslovenie = osl;
  }
  if (st) {
    if (!STAVY_PRICINY.includes(st)) { console.error(`Neplatný --stav-priciny: ${st}`); process.exit(2); }
    item.stavPriciny = st;
  }
  if (arg("pricina")) item.pricina = arg("pricina")!;
  if (arg("odpoved")) item.odpoved = arg("odpoved")!;
  save(items);
  console.log(`Aktualizované: ${item.id} (príčina:${item.stavPriciny}, oslovenie:${item.oslovenie}). Publikuj cez tools/prehlad/deploy.sh.`);
} else {
  console.error(`Neznámy príkaz: ${cmd} (použi list | sync | add | odpoved)`);
  process.exit(2);
}
