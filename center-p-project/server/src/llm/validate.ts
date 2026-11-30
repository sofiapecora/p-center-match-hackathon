import { VERDICT_LABEL, variantOf, zoneArea, type EngineData, type EngineResult, type ExplainResult, type SiteCard, type TrimmedRecord } from "../../../shared/src/index.ts";

export interface ValidationContext { data: EngineData; engine: EngineResult; site: SiteCard; records: TrimmedRecord[] }

const ID_IN_TEXT = /\[\s*([A-Z]{2,3}-[A-Za-z0-9-]+)(?:\s*,\s*[A-Z]{2,3}-[A-Za-z0-9-]+)*\s*\]/g;
const ANY_ID = /\b[A-Z]{2,3}-[A-Za-z0-9-]*-\d{3}\b/g;
const BANNED = /\b(optimal|optimum|guarantee[ds]?|approved|best possible)\b/i;

export const idsInText = (text: string): string[] => [...text.matchAll(ID_IN_TEXT)].flatMap((m) => m[0].match(/[A-Z]{2,3}-[A-Za-z0-9-]+/g) ?? []);

/** Numbers in a text, normalised: "9,9" -> 9.9, "1 200" and "2,005" -> 1200 and 2005. */
export function numbersIn(text: string): number[] {
  const cleaned = text
    .replace(ANY_ID, " ")
    .replace(/\S+@\S+|https?:\/\/\S+/g, " ")
    .replace(/\bC\d\b|\bm[²2³]\b|\bF[1-4]\b/g, " ")
    .replace(/(\d)[    ](?=\d{3}\b)/g, "$1")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(\d),(\d)/g, "$1.$2");
  return [...cleaned.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

function numbersOf(value: unknown, out: Set<number>): void {
  if (value == null || typeof value === "boolean") return;
  if (typeof value === "number") out.add(value);
  else if (typeof value === "string") for (const n of numbersIn(value)) out.add(n);
  else if (Array.isArray(value)) for (const v of value) numbersOf(v, out);
  else for (const [k, v] of Object.entries(value)) { numbersOf(k.replace(/_/g, " "), out); numbersOf(v, out); }
}

const recordNumbers = (r: TrimmedRecord, out: Set<number>) =>
  numbersOf([r.value, r.gate?.value, r.gate?.note, r.conditions, r.label, r.discipline, r.format], out);

export function makeChecker(ctx: ValidationContext) {
  const byId = new Map(ctx.records.map((r) => [r.id, r]));
  const siteNumbers = new Set<number>();
  numbersOf([ctx.engine.zones.map(({ field_provenance: _, id: __, ...z }) => z), ctx.site.shared_support, ctx.site.notes], siteNumbers);

  // Uncited statements may describe the layout: footprints, hall areas and small counts.
  const layoutNumbers = new Set<number>(siteNumbers);
  for (const code of ctx.engine.sportOrder) numbersOf([variantOf({ data: ctx.data, options: ctx.engine.options }, code).rect_m, variantOf({ data: ctx.data, options: ctx.engine.options }, code).name], layoutNumbers);
  for (const z of ctx.engine.zones) {
    if (z.L && z.W) layoutNumbers.add(Math.round(z.L * z.W));
    const area = zoneArea(z); // an outline's floor area differs from its bounding box
    if (area) layoutNumbers.add(Math.round(area));
  }
  for (let n = 0; n <= 7; n++) layoutNumbers.add(n);

  /** Checks one statement. `listed` are the ids given beside the text. */
  return function check(where: string, text: string, listed: string[] = []): string[] {
    const problems: string[] = [];
    const cited = [...new Set([...listed, ...idsInText(text), ...(text.match(ANY_ID) ?? [])])];
    for (const id of cited) if (!byId.has(id)) problems.push(`${where}: unknown record id ${id}`);
    const banned = BANNED.exec(text);
    if (banned) problems.push(`${where}: banned word "${banned[0]}"`);
    for (const label of Object.values(VERDICT_LABEL)) if (text.toLowerCase().includes(label.toLowerCase())) problems.push(`${where}: writes the verdict label "${label}"`);

    let allowed = layoutNumbers;
    if (cited.length) {
      allowed = new Set(siteNumbers);
      for (const id of cited) { const r = byId.get(id); if (r) recordNumbers(r, allowed); }
    }
    let plain = text;
    for (const z of ctx.engine.zones) plain = plain.split(z.name).join(" ");
    for (const n of numbersIn(plain))
      if (![...allowed].some((a) => Math.abs(a - n) < 1e-9))
        problems.push(`${where}: the number ${n} is not in ${cited.length ? `the cited record(s) ${cited.join(", ")} or the site card` : "the site card or layout; cite the record it comes from"}`);
    return problems;
  };
}

export function validateExplanation(output: ExplainResult, ctx: ValidationContext): string[] {
  const problems: string[] = [];
  const check = makeChecker(ctx);
  const candidates = ctx.engine.candidates;
  const key = (s: string[]) => [...s].sort().join("+");
  const allowed = new Map(candidates.map((c) => [key(c.sports), c]));
  const wanted = Math.min(2, candidates.length);
  if (output.suggestions.length < wanted || output.suggestions.length > 3) problems.push(`expected ${wanted} to 3 suggestions, got ${output.suggestions.length}`);
  if (candidates.some((c) => c.sports.length > 1) && !output.suggestions.some((s) => s.sports.length > 1)) problems.push("no suggestion is a combination of sports");

  const contacts = Object.values(ctx.data.sports).flatMap((s) => [s.federation.contact_person, s.federation.name, s.federation.email]);
  output.suggestions.forEach((s, i) => {
    const where = `suggestion ${i + 1}`;
    if (!allowed.has(key(s.sports))) problems.push(`${where}: ${s.sports.join(" + ")} is not one of the engine candidates`);
    if ("verdict" in s) problems.push(`${where}: sets a verdict; verdicts come only from the engine`);
    problems.push(...check(`${where} headline`, s.headline), ...check(`${where} schedule_note`, s.schedule_note));
    for (const [name, list] of [["why_fits", s.why_fits], ["conflicts_and_missing", s.conflicts_and_missing], ["verify", s.verify]] as const)
      list.forEach((item, j) => problems.push(...check(`${where} ${name}[${j}]`, item.text, item.record_ids)));
    s.verify.forEach((v, j) => {
      const known = contacts.some((c) => v.ask.includes(c)) || /\b(venue|property owner|site owner)\b/i.test(v.ask);
      const badEmail = (v.ask.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).some((e) => !contacts.includes(e));
      if (!known || badEmail) problems.push(`${where} verify[${j}]: "ask" must be a contact from the list or the venue`);
    });
  });
  output.site_questions.forEach((q, i) => problems.push(...check(`site_questions[${i}]`, q.question), ...check(`site_questions[${i}] why`, q.why_it_matters)));
  return problems;
}

/** Free-text answers are checked sentence by sentence. */
export function validateAnswer(text: string, ctx: ValidationContext, userText: string): string[] {
  const check = makeChecker({ ...ctx, site: { ...ctx.site, notes: [...ctx.site.notes, userText] } });
  const sentences = text.split(/(?<=[.!?])\s+(?!\[)|\n+/).filter((s) => s.trim());
  const userNumbers = new Set(numbersIn(userText));
  return sentences.flatMap((s, i) => check(`sentence ${i + 1}`, s)).filter((p) => {
    const m = /the number ([\d.]+) is not in/.exec(p);
    return !(m && userNumbers.has(Number(m[1])));
  });
}
