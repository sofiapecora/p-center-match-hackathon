/** Usage: npm run data:diff -- old.json new.json  -> added, removed and changed record ids. */
import { readFileSync } from "node:fs";

const [before, after] = process.argv.slice(2);
if (!before || !after) { console.error("Usage: npm run data:diff -- <old.json> <new.json>"); process.exit(1); }
const load = (path: string) => new Map<string, string>(JSON.parse(readFileSync(path, "utf8")).records.map((r: { id: string }) => [r.id, JSON.stringify(r)]));
const a = load(before), b = load(after);
const report = (title: string, ids: string[]) => console.log(`${title} (${ids.length})${ids.length ? `: ${ids.join(", ")}` : ""}`);
report("Added", [...b.keys()].filter((id) => !a.has(id)));
report("Removed", [...a.keys()].filter((id) => !b.has(id)));
report("Changed", [...b.keys()].filter((id) => a.has(id) && a.get(id) !== b.get(id)));
