# Decisions

## Where the work lives
- A self-contained TypeScript app in `center-p-project/`. It does not use or change the Python backend.
- The Fyrishov PDF and the internal handoff note (`docs/handoff.md`) are not committed.
- Ideas taken from the team's Python code: checking model quotes against the PDF page text, Google Maps link and coordinate parsing, the floor-plan reading rules, and proxy credentials (`ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL`).

## Deviations from BUILD_INSTRUCTIONS.md
| Spec | Built | Why |
|---|---|---|
| Forced `tool_choice` and `temperature: 0` | Structured outputs (`output_config.format`), no sampling settings, `effort: low` | The default models reject forced tool choice and custom temperature with a 400. `/api/ask` still uses a strict tool with automatic choice |
| `/api/explain` takes the engine result | Takes site card, options and judgements; the server recomputes | The server should not trust verdicts sent by a browser |
| `/api/ask` streams the reply | The reply is checked first, then sent in one piece | An unchecked sentence must not reach the user |
| One file per route | All routes in `server/src/app.ts` | Shorter; testable as one app |
| Demo mode replays recorded responses | Extraction is **written by hand** from the fact sheet; suggestion text is built from records by code; both are labelled | No key, so nothing could be recorded. `npm run demo:record` replaces them |
| PDF test with a recorded model response | Hand-written fixture | Same reason. The test proves the pipeline, not model accuracy |
| Optional Haiku page triage | Not built; keyword triage only | First on the spec's cut list. `MODEL_TRIAGE` is unused |
| ESLint and Prettier | Not set up | Strict TypeScript and tests were the priority |
| Optional three.js renderer, dark theme | Not built | Optional |

## Choices where the spec was silent
- **Sport order and floor rules** are in `data/engine_config.json`, so the engine has no sport list and the supplied JSON files are unedited.
- **Outdoor areas:** indoor footprints do not apply, so every outdoor gate is tested per discipline and the best discipline counts. A discipline with no testable size requirement stays "More information needed". Candidates are ranked without placement.
- **Unknown setting:** gates that depend on indoor or outdoor are "unknown", never passed.
- **Judgement status `not_applicable`:** needed because mandatory text records include other disciplines (for example snooker tables when screening pool). An unanswered record counts as unknown.
- **Judgements and sliders:** judged text results are kept while what-if values change. Changing a value through the site card or chat runs the judgement again.
- **Sports shown on the model:** those in the three leading suggestions. On Fyrishov this matches the prototype's default five. Ledger ticks change it.
- **Retrieval** always keeps records that the layout rules cite, gates and mandatory records. Fyrishov sends 119 records, about 15,000 tokens (the upper end of the spec's target).
- **Number check:** a sentence with a citation may use numbers from the cited records and the site card. A sentence without one may use numbers from the site card, the footprints and the counts 0 to 7.
- **Rate limit** (30 per 5 minutes) does not count demo requests, which never call a model.
- **Time limits** are the spec's 60 s and 45 s, adjustable with `TIMEOUT_EXTRACT_MS` and `TIMEOUT_EXPLAIN_MS`. The prompt caps list lengths to help the 45 s limit.
- **Refusal fallback** (beta) is on for the direct API and off behind a proxy. If the endpoint rejects it, the request is repeated without it.
- **No key:** the browser builds the suggestion text from records, so the whole screening flow works offline.
- Browser tests use the installed Microsoft Edge.
