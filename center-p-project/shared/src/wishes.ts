/*
 * "I want two archery fields" -> { AR: 2 }. Reads how many units of a sport the user asks for in
 * their own text, so the fitting can place exactly that many. No model call: instant and testable.
 *
 * Sport words come from the data (sport names, Swedish names, disciplines), never from code.
 * A number counts when a sport word follows within a few words ("2 archery ranges",
 * "två bågskyttebanor", "3x boule"). For sports whose unit is a block ("6 pool tables",
 * "4 competition pistes"), a number of tables/pistes/lanes is turned into blocks: 12 tables -> 2.
 */
import type { EngineData } from "./types.ts";

const NUMBER_WORDS: Record<string, number> = {
  one: 1, en: 1, ett: 1, two: 2, "två": 2, three: 3, tre: 3, four: 4, fyra: 4, five: 5, fem: 5,
  six: 6, sex: 6, seven: 7, sju: 7, eight: 8, "åtta": 8, nine: 9, nio: 9, ten: 10, tio: 10,
  eleven: 11, elva: 11, twelve: 12, tolv: 12,
};
// Words in names/disciplines that say nothing about which sport is meant.
const STOP = new Set(["and", "och", "sport", "sports", "hall", "existing", "purpose-built", "built", "purpose", "outdoor",
  "indoor", "field", "land", "water", "target", "precision", "distance", "double", "court", "freestyle", "allround",
  "felt", "concrete", "betong", "adventure", "carom", "rifle", "pistol", "hunting", "clay", "air"]);
// Swedish words for the counted things in a unit name ("6 pool tables" -> bord).
const THING_WORDS: Record<string, string[]> = { tables: ["table", "bord"], pistes: ["piste", "pister", "banor", "bana"], lanes: ["lane", "banor", "bana", "hål", "hole"] };
const NEAR = 4;                       // a sport word must follow the number within this many words

const words = (t: string) => t.toLocaleLowerCase("sv").split(/[^\p{L}\p{N}×-]+/u).filter(Boolean);

/** Sport word -> sport code, from the data. A word that names two sports is dropped. */
export function sportWords(data: Pick<EngineData, "sports">): Map<string, string> {
  const owners = new Map<string, Set<string>>();
  for (const [code, s] of Object.entries(data.sports)) {
    const disciplines = Array.isArray(s.disciplines) ? (s.disciplines as { name?: string }[]).map((d) => d.name ?? "") : [];
    for (const w of words([s.name, s.swedish_name ?? "", ...disciplines].join(" "))) {
      if (w.length < 4 || STOP.has(w) || /\d/.test(w)) continue;
      owners.set(w, (owners.get(w) ?? new Set()).add(code));
      // "skyttesport" also matches "skytte…", "frisbeesport" also "frisbee…"
      if (w.endsWith("sport") && w.length > 9) owners.set(w.slice(0, -5), (owners.get(w.slice(0, -5)) ?? new Set()).add(code));
    }
  }
  return new Map([...owners].filter(([, c]) => c.size === 1).map(([w, c]) => [w, [...c][0]!]));
}

/** The sport a word refers to; the longest matching sport word wins ("bågskytte" beats "skytte"). */
function sportOfWord(word: string, vocab: Map<string, string>): string | undefined {
  let best: [string, string] | undefined;
  for (const [w, code] of vocab) if (word.includes(w) && (!best || w.length > best[0].length)) best = [w, code];
  return best?.[1];
}

function numberOf(word: string): number | undefined {
  const m = /^(\d{1,2})(?:x|×)?$/.exec(word);
  if (m) return Number(m[1]);
  return NUMBER_WORDS[word];
}

/** "6 pool tables (9-ft)" -> { per: 6, thing: "tables" }; null when the unit is not a block of things. */
function unitOf(variantName: string): { per: number; thing: string } | null {
  const m = /(\d+)\s+(?:[a-z-]+\s+)?([a-z]+s)\b/i.exec(variantName);
  return m && THING_WORDS[m[2]!.toLowerCase()] ? { per: Number(m[1]), thing: m[2]!.toLowerCase() } : null;
}

/** Units asked for per sport code, e.g. { AR: 2, PB: 2 } for "two archery ranges and 12 pool tables". */
export function wishedCounts(text: string | undefined, data: Pick<EngineData, "sports" | "variants">): Record<string, number> {
  if (!text?.trim()) return {};
  const vocab = sportWords(data);
  const w = words(text);
  const out: Record<string, number> = {};
  for (let i = 0; i < w.length; i++) {
    const n = numberOf(w[i]!);
    if (!n) continue;
    for (let j = i + 1; j <= i + NEAR && j < w.length; j++) {
      if (numberOf(w[j]!) !== undefined && w[j] !== "en" && w[j] !== "ett") break;   // another number starts
      const code = sportOfWord(w[j]!, vocab);
      if (!code) continue;
      // "12 pool tables": count tables, not blocks of tables
      const unit = unitOf(data.variants[code]?.[0]?.name ?? "");
      const near = w.slice(i + 1, i + NEAR + 2);
      const countsThings = unit && near.some((x) => [unit.thing, ...THING_WORDS[unit.thing]!].some((t) => x.startsWith(t) || x.endsWith(t)));
      out[code] = Math.min(50, countsThings ? Math.ceil(n / unit!.per) : n);
      break;
    }
  }
  return out;
}
