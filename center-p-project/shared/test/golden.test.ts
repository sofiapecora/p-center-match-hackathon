import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze, defaultOptions, fromSample, type EngineOptions, type EngineResult, type SiteCard } from "../src/index.ts";
import { loadData, readJson, ROOT } from "../../server/src/data.ts";

const data = loadData();
const sample = () => fromSample(readJson("samples/site_card_fyrishov.json"));
const FIVE = ["AR", "CA", "FD", "PB", "MG"];
const options = (o: Partial<EngineOptions> = {}): EngineOptions => ({ ...defaultOptions(data), enabledSports: FIVE, ...o });
const zone = (s: SiteCard, id: string) => s.zones.find((z) => z.id === id)!;

/** Renders an engine result in the format of tests/golden/engine_scenarios.txt. */
function render(r: EngineResult): string[] {
  const name = (id: string) => r.zones.find((z) => z.id === id)!.name;
  const lines = r.sportOrder.map((c) => {
    const s = r.perSport[c]!;
    return `${c} ${s.verdict} ${name(s.bestZoneId)} ${s.perZone[s.bestZoneId]!.notes.join(" | ")}`.trim();
  });
  for (const h of r.plan.halls)
    lines.push(`${name(h.zoneId)} fixed: ${h.fixed.map((p) => `${p.c}@${p.x},${p.y} ${p.l}x${p.w}`).join(" ")} | slots: ${h.slots.map((s) => s.map((p) => p.c).join("+") || "-").join(" / ")}`.replace(/ +/g, " "));
  lines.push(`unplaced: ${r.plan.unplaced.map(([c, why]) => `${c}:${why}`).join("; ")}`.trim());
  for (const c of r.candidates.slice(0, 3)) lines.push(`SUGG ${c.sports.join("+")} ${c.worst} ${c.score} | ${c.description}`);
  return lines;
}

const golden = new Map<string, string[]>();
let current: string[] = [];
for (const line of readFileSync(`${ROOT}tests/golden/engine_scenarios.txt`, "utf8").split(/\r?\n/)) {
  if (line.startsWith("### ")) golden.set(line.slice(4).trim(), (current = []));
  else if (line.trim() && !line.trim().startsWith("svg len")) current.push(line.trim().replace(/ +/g, " "));
}

const scenarios: Record<string, () => EngineResult> = {
  "default (perm unknown, on AR CA FD PB MG)": () => analyze(sample(), data, options()),
  "perm yes": () => analyze(sample(), data, options({ permanentAllowed: "yes" })),
  "perm no": () => analyze(sample(), data, options({ permanentAllowed: "no" })),
  "AR competition, Hall B width 19": () => {
    const s = sample();
    zone(s, "B").W = 19;
    return analyze(s, data, options({ format: { AR: "AR-C" } }));
  },
  "both ceilings 2.7, all on": () => {
    const s = sample();
    for (const z of s.zones) z.ceiling = 2.7;
    return analyze(s, data, defaultOptions(data));
  },
  "casting distance at fact-sheet values": () => analyze(sample(), data, { ...defaultOptions(data), format: { CA: "CA-D" } }),
};

describe("engine golden scenarios (output of the reference prototype)", () => {
  it("covers every scenario in the golden file", () => expect([...golden.keys()].sort()).toEqual(Object.keys(scenarios).sort()));
  for (const [title, run] of Object.entries(scenarios)) it(title, () => expect(render(run())).toEqual(golden.get(title)));
});
