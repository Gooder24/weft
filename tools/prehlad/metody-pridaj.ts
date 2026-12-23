// Puts researched platforms into metody-data.json (metody.ts):
//   bun tools/prehlad/metody-pridaj.ts <file.json> [more files] [--den YYYY-MM-DD]
// Each file is an array of records shaped like metody.ts' Zaznam; `cas` is the day given (today). A platform already
// there is replaced when the new record stands on a source or the old one does not. Nothing is written while any record
// is wrong. It ends with what in the hand-written catalog the research disputes (`oprava`), to be fixed there by hand.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chybyZaznamu, type Zaznam } from "./metody.ts";

const KAM = join(import.meta.dir, "metody-data.json");
const args = process.argv.slice(2);
const denAt = args.indexOf("--den");
const den = denAt >= 0 ? args.splice(denAt, 2)[1]! : new Date().toISOString().slice(0, 10);
if (!args.length) throw new Error("a file with records is missing");

/** Helpers write half of them as notes: a sentence starts with a capital (an endpoint or a command keeps its own) and ends. */
const veta = (t: string) => {
  const s = t.trim();
  return (/^\p{Ll}+(?=[\s,:;]|$)/u.test(s) ? s[0]!.toUpperCase() + s.slice(1) : s) + (/[.!?…]$/.test(s) ? "" : ".");
};
const vety = (z: Zaznam): Zaznam => ({ ...z, co: veta(z.co), prijem: { ...z.prijem, ako: veta(z.prijem.ako) }, posielanie: { ...z.posielanie, ako: veta(z.posielanie.ako) }, krok: veta(z.krok), historia: veta(z.historia), oficialne: veta(z.oficialne) });

const vsetky = new Map((JSON.parse(readFileSync(KAM, "utf8")) as Zaznam[]).map((z) => [z.id, z]));
const zle: string[] = [];
const opravy: string[] = [];
let nove = 0, zmenene = 0, nechane = 0;
for (const subor of args) for (const r of JSON.parse(readFileSync(subor, "utf8")) as (Zaznam & { oprava?: string | null })[]) {
  const z: Zaznam = {
    id: r.id, meno: r.meno, web: r.web, skupina: r.skupina, co: r.co, prijem: { m: r.prijem?.m, ako: r.prijem?.ako }, posielanie: { m: r.posielanie?.m, ako: r.posielanie?.ako },
    most: r.most ?? null, oficialne: r.oficialne, historia: r.historia, krok: r.krok, riziko: r.riziko, stav: r.stav, istota: r.istota,
    zdroje: (r.zdroje ?? []).map((s) => ({ url: s.url, co: s.co })), cas: r.cas ?? den,
  };
  for (const ch of chybyZaznamu(z)) zle.push(`${subor}: ${z.id}: ${ch}`);
  if (r.oprava) opravy.push(`${z.id}: ${r.oprava}`);
  const stary = vsetky.get(z.id);
  if (stary && stary.istota === "zdroj" && z.istota !== "zdroj") { nechane++; continue; }
  if (stary) zmenene++; else nove++;
  vsetky.set(z.id, z);
}
if (zle.length) { console.error(zle.join("\n")); process.exit(1); }
const zoznam = [...vsetky.values()].map(vety).sort((a, b) => a.id.localeCompare(b.id));
writeFileSync(KAM, `[\n${zoznam.map((z) => JSON.stringify(z)).join(",\n")}\n]\n`);
console.log(`${zoznam.length} platforiem: ${nove} nových, ${zmenene} zmenených, ${nechane} nechaných (starý záznam má zdroj, nový nie)`);
if (opravy.length) console.log(`\nČo má v katalógu platiť inak:\n${opravy.join("\n")}`);
