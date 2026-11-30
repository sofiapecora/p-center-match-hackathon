import { analyze, buildEngineData, fromSample, getRecords, validateData } from "../shared/src/index.ts";
import { loadRaw, readJson } from "../server/src/data.ts";

const raw = loadRaw();
const problems = validateData(raw);
if (problems.length) {
  console.error(`Data validation FAILED (${problems.length}):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
const data = buildEngineData(raw);
console.log(`Data OK: version ${data.version}, ${data.records.length} records, ${Object.keys(data.variants).length} sports.`);

const result = analyze(fromSample(readJson("samples/site_card_fyrishov.json")), data);
const { records, approxTokens } = getRecords({ data, result });
console.log(`Retrieval for the Fyrishov sample: ${records.length} records, about ${approxTokens} tokens.`);
console.log(`The whole record list would be about ${Math.ceil(JSON.stringify(data.records).length / 4)} tokens.`);
