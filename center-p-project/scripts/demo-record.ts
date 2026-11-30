/** Records one real run on the Fyrishov sample so demo mode can replay it. Needs an API credential in .env. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { analyze, type SiteCard } from "../shared/src/index.ts";
import { config } from "../server/src/config.ts";
import { ROOT, loadData } from "../server/src/data.ts";
import { extractSite } from "../server/src/llm/extract.ts";
import { explain } from "../server/src/llm/explain.ts";

if (!config.hasKey()) { console.error("No API credential in .env. Nothing recorded."); process.exit(1); }
const data = loadData();
const file = { name: "Faktablad-Hall-A-och-B.pdf", data: readFileSync(`${ROOT}samples/Faktablad-Hall-A-och-B.pdf`) };
const { siteCard, timings } = await extractSite([file], "", { type: "existing_hall", permanent_installations_allowed: "unknown" }, console.log);
const dir = `${ROOT}server/src/demo/recorded`;
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/extraction.json`, JSON.stringify({ recordedAt: new Date().toISOString(), siteCard, timings }, null, 1));
console.table(siteCard.zones.map((z) => ({ zone: z.name, L: z.L, W: z.W, ceiling: z.ceiling })));

// For the recording, every extracted value counts as confirmed. Check the table above against the PDF.
const confirmed: SiteCard = structuredClone(siteCard);
for (const z of confirmed.zones) for (const p of Object.values(z.field_provenance ?? {})) p.confirmed = true;
const out = await explain(data, confirmed, analyze(confirmed, data), { onProgress: console.log });
if (out.source !== "llm") { console.error(`Explanation not recorded: ${out.reason}\n${out.violations.join("\n")}`); process.exit(1); }
writeFileSync(`${dir}/explanation.json`, JSON.stringify({ recordedAt: new Date().toISOString(), result: out.result, timings: out.timings }, null, 1));
console.table([...timings, ...out.timings]);
