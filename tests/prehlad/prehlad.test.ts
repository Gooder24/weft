import { describe, expect, test } from "bun:test";
import { BANY } from "../../tools/prehlad/bany.ts";
import metodyData from "../../tools/prehlad/metody-data.json";
import { chybyZaznamu, METODY, type Zaznam } from "../../tools/prehlad/metody.ts";
import { KATALOG } from "../../tools/prehlad/siete.ts";
import { jeBanIssue, ocistiVerejne } from "../../tools/prehlad/zber.ts";

describe("prehlad: ToS, Stonebridge/Ropebridge and ban pile", () => {
  test("every network in KATALOG has complete ToS and Stonebridge/Ropebridge classification", () => {
    expect(KATALOG.siete.length).toBeGreaterThanOrEqual(150);
    for (const s of KATALOG.siete) {
      expect(s.tos, `missing tos on ${s.id}`).toBeDefined();
      expect(["stable", "fringe", "zatial-nie"]).toContain(s.tos!.kanal);
      expect(s.tos!.shadowban.length).toBeGreaterThan(2);
      expect(s.tos!.docasnyBan.length).toBeGreaterThan(2);
      expect(s.tos!.trvalyBan.length).toBeGreaterThan(2);
      expect(s.tos!.dohoda.length).toBeGreaterThan(2);
    }
    const byId = new Map(KATALOG.siete.map((s) => [s.id, s]));
    expect(byId.get("gmail")?.tos?.kanal).toBe("stable");
    expect(byId.get("telegram")?.tos?.kanal).toBe("stable");
    expect(byId.get("snapchat")?.tos?.kanal).toBe("stable");
    expect(byId.get("whatsapp")?.tos?.kanal).toBe("fringe");
    expect(byId.get("messenger")?.tos?.kanal).toBe("fringe");
    expect(byId.get("instagram")?.tos?.kanal).toBe("fringe");
    expect(byId.get("discord")?.tos?.kanal).toBe("fringe");
  });

  test("every network says how its messages come in and go out through Matrix, and Beeper is never the way", () => {
    const videne = new Set<string>();
    for (const z of metodyData as Zaznam[]) {
      expect(chybyZaznamu(z), z.id).toEqual([]);
      expect(videne.has(z.id), `${z.id} twice`).toBe(false);
      videne.add(z.id);
    }
    expect(KATALOG.siete.filter((s) => !s.metoda).map((s) => s.id)).toEqual([]);
    expect(new Set(KATALOG.siete.map((s) => s.id)).size).toBe(KATALOG.siete.length);
    expect(new Set(KATALOG.siete.map((s) => s.meno.toLowerCase())).size, "one name twice").toBe(KATALOG.siete.length);
    // What already runs in Weft has a method that runs in Weft.
    for (const s of KATALOG.siete) if (s.stav === "vo-wefte") expect(["okno", "nic", "export"], s.id).not.toContain(s.metoda!.prijem.m);
    for (const m of METODY) expect(m.dalej.length, m.id).toBeGreaterThan(5);
    expect(chybyZaznamu({ ...(metodyData as Zaznam[])[0]!, krok: "cez Beeper Cloud" })).toEqual(["Beeper nie je cesta"]);
  });

  test("curated ban pile has valid network IDs, unique IDs, https URLs and reach-out cases", () => {
    const validIds = new Set(KATALOG.siete.map((s) => s.id));
    const seen = new Set<string>();
    expect(BANY.length).toBeGreaterThanOrEqual(20);
    for (const b of BANY) {
      expect(validIds.has(b.siet), `unknown network ${b.siet} in ${b.id}`).toBe(true);
      expect(seen.has(b.id), `duplicate ban id ${b.id}`).toBe(false);
      seen.add(b.id);
      expect(b.odkaz.startsWith("https://"), `non-https url in ${b.id}`).toBe(true);
      expect(/^\d{4}-\d{2}-\d{2}$/.test(b.datum), `bad date in ${b.id}`).toBe(true);
    }
    expect(BANY.some((b) => b.oslovenie === "na-oslovenie" && (b.otazky?.length ?? 0) > 0)).toBe(true);
    expect(BANY.some((b) => b.stavPriciny === "znama")).toBe(true);
  });

  test("ocistiVerejne strips private data before publishing stav.json", () => {
    const out = ocistiVerejne("login failed for user@example.com +421 900 123 456 from 100.64.0.42 token=abc123secret");
    expect(out).not.toContain("user@example.com");
    expect(out).not.toContain("900 123 456");
    expect(out).not.toContain("100.64.0.42");
    expect(out).not.toContain("abc123secret");
  });

  test("jeBanIssue keeps real restriction reports and drops routine bridge bugs", () => {
    expect(jeBanIssue('Message from Facebook: "We suspect automated behaviour on your account."')).toBe(true);
    expect(jeBanIssue("got banned using the bridge")).toBe(true);
    expect(jeBanIssue("Discord account disabled after sending DMs with certain text")).toBe(true);
    expect(jeBanIssue("You have been logged out for using an unofficial app")).toBe(true);
    expect(jeBanIssue("Frequent error: database is locked")).toBe(false);
    expect(jeBanIssue("User banned in matrix can still send messages")).toBe(false);
    expect(jeBanIssue("Only first 50 messages backfilled when queue disabled")).toBe(false);
  });
});
