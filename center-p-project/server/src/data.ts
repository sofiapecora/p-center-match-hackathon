import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildEngineData, validateData, type EngineData, type RawFiles } from "../../shared/src/index.ts";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const readJson = (relative: string): any => JSON.parse(readFileSync(ROOT + relative, "utf8"));

export const loadRaw = (): RawFiles => ({
  requirements: readJson("data/center_p_requirements_v1.1.json"),
  layout: readJson("data/center_p_layout_rules_v1.json"),
  config: readJson("data/engine_config.json"),
});

let cached: EngineData | null = null;
/** The server refuses to start on invalid data. */
export function loadData(): EngineData {
  if (cached) return cached;
  const raw = loadRaw();
  const problems = validateData(raw);
  if (problems.length) throw new Error(`Invalid data files:\n- ${problems.join("\n- ")}`);
  return (cached = buildEngineData(raw));
}
