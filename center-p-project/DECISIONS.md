# Decisions

## Where the work lives
- A TypeScript app in `center-p-project/`. For reading files it calls the team's Python plan reader (`backend/`, merged from `feature/plan-reading-location`) over HTTP, and falls back to its own reader when that service is not running. It does not change the Python code.
- **Website links** (`urls` in `/api/extract`) go to the same Python service: with the plan reader they are sent along to `POST /api/chat/upload` (it fetches the page text, linked fact-sheet PDFs and plan images, and refuses private/internal addresses). When the plan reader is not running, the built-in reader asks the service for the raw pages (`POST /api/web/fetch`) and reads each page as a one-page document named after its address, so sources and the quote check work unchanged. Without the service, links are skipped with a message.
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
| One footprint per sport in the fitting | **Units per sport.** A variant's footprint is one unit (one archery range, one block of 4 pistes, one block of 6 tables). After packing decides which sport goes where (unchanged, so verdicts and suggested sports are unchanged), `engine/fill.ts` adds units: as many as the user asks for (`options.counts`, "how many" in What if…), or by default as many as fit. A sport alone in an empty hall slot gets the best grid pattern (both orientations and two-block mixes); fixed installations sharing a hall and non-rectangular halls are filled cell by cell, bottom-left first. A request for several units prefers the hall where more fit. Shortfalls are shown ("1 of 2 asked for fit"). Golden file: only the suggestion texts (e.g. "5 × Pool and billiards") and one plan line changed | A hall with one centred range and empty floor around it under-used the space. No data values were changed |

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

## Plan reader and map picker
- **Python service, not a port.** The plan reader (page-text filtering with verified quotes, plan detection, space boxes, scale calibration in code, structuring, OpenStreetMap lookup) is about 1500 lines of Python that the team keeps developing. The Node server calls its `POST /api/chat/upload` instead of copying it, so improvements arrive without a second port. `npm run ingest` starts it with this project's `.env`.
- **Fallback.** Connection refused, a 5xx or an unexpected answer -> the built-in reader runs and the progress log says so. A 422 (bad input) is shown to the user. `INGEST_URL=off` disables the service.
- **Mapping** (`toSiteCard`). Python provenance -> source and confidence: document text and typed text high, printed on a plan and OpenStreetMap medium, measured on a plan and assumed low. Assumed or measured areas are dropped, because they are only length x width and would go stale after an edit. Spaces the plan marks as not for sport become support facts. Facility values copied onto every hall are kept once. Python's conflicts are free text, so they become notes, not `conflicts` entries.
- **Timeouts.** The map lookup takes 30-60 s and the Python side waits up to 120 s for it, so the server allows 210 s and the browser 240 s for `/api/extract`.
- **Map picker.** Leaflet with OpenStreetMap tiles; address search through Nominatim on button press only (their policy forbids autocomplete). Both are called from the browser and only on user action. Controls restyled square to match the house rules; the attribution stays visible as the tile licence requires.

## Floor fitting: how many units by default
- Sports in the same hall layer (the fixed installations, or one evening) take turns getting a unit, so a mix ends up in similar numbers. Each sport grows as one cluster, with 2 m extra between clusters of different sports (`CLUSTER_GAP`).
- By default units are added until about 70% of the floor is used (`TARGET_SHARE`), leaving room to walk; clusters keep one orientation and grow in rows. Numbers the user gives (typed, − / +, or "I want two archery fields") are placed in full and packed tighter so they fit when they can.
- Fixed installations stay clear of every evening's sports (they are there all week); evening sports stay clear of the fixed ones.
- Which sports may share a floor at the same time comes only from the pair table in the layout rules (`side_by_side`): today minigolf + pool and minigolf + boule.
- **Too many for the hall:** when the user gives a number and the sport's hall is full, the remaining units go to other halls where the sport is not "not suitable" and the pair rules allow it beside what is there (fixed installations stay clear of every evening; a movable sport prefers the same evening). Sports take turns there, one unit per round, so raising one sport never takes the units of another. The default fill never spreads a sport over several halls.
- **Limits:** at most 12 units per sport **per building** (`MAX_UNITS`), by default and when asked; a total above 12 is possible only spread over several halls (12 × number of halls). When more is asked than fits anywhere, the number is set back to what fits and the panel says it is the most for the current halls and settings; "+" is then disabled. 0.5 m extra between units of the same sport (`UNIT_SPACE`).
- **Mixed buildings by default:** after a hall's own sports have grown, other ticked sports that are allowed there (not "not suitable", pair rules allow them beside everything already in the hall) are added to its spare floor as their own clusters ("guests"), taking turns with the others. Never for sports the user gave a number for. A sport with no room left stops by itself; reaching the ~70% floor budget stops the sports that are level with each other, so the mix stays roughly even. Clusters grow to keep their outline compact (a grid, not a line or staircase).
