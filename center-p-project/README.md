# Center P Match

Screening tool for precision sports. A municipal officer or property owner describes a site and gets two to three reasoned sport suggestions, at least one of them a combination, with a floor fitting, a 3D model, open questions and federation contacts.

> Screening support based on preliminary federation requirements. Confirm with the federation contacts before any decision.

## Run it

Needs Node 20 or newer.

```bash
npm install
cp .env.example .env      # then fill in ANTHROPIC_API_KEY (or the proxy pair)
npm run dev               # web on http://localhost:5173, API on :8787
```

Production, one server: `npm run build && npm start`, then open http://localhost:8787.

On Windows you can also double-click `start.cmd`. It installs, builds and starts the app.

**Sample PDF:** the Fyrishov fact sheet is not in the repository because it is not licensed for republication. [Download it](https://fyrishov.se/content/uploads/2024/02/Faktablad-Hall-A-och-B.pdf) and save it as `samples/Faktablad-Hall-A-och-B.pdf`. The app runs without it. Two tests are skipped without it, and `npm run demo:record` needs it.

**API key:** put your own in `.env`. Never commit that file.

| Without an API key | With an API key |
|---|---|
| Sample card, typed dimensions, verdicts, floor fitting, 3D, tour, what-if controls, record sources | All of that |
| Suggestion text is assembled from records by code | AI text, checked against records and numbers |
| Text requirements are not judged | Mandatory text requirements are judged and can lower a verdict |
| Files and free text cannot be read (demo data covers the Fyrishov PDF) | PDF, image and free-text reading |
| No follow-up questions | Follow-up questions with proposed site changes |

`DEMO=1` in `.env` (or the **Use demo data** button) serves demo responses for the Fyrishov sample and shows `DEMO DATA` in the title block.

The server listens on 127.0.0.1 only. Set `HOST` to change that.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Engine golden scenarios, gates, validator, retrieval, input handling, model flows with a fake model, API client against a fake server |
| `npm run e2e` | Builds, then browser tests at 1300 px and 400 px in the installed Microsoft Edge; screenshots in `tests/screens/`. Set `E2E_CHANNEL=` for Playwright's Chromium |
| `npm run validate:data` | Checks the data files and prints retrieval size. The server refuses to start on invalid data |
| `npm run data:diff -- old.json new.json` | Added, removed and changed record ids |
| `npm run contrast` | Text contrast of every colour token pair (4.5:1 minimum) |
| `npm run demo:record` | Records one real run for demo mode (needs a key) |
| `npm run typecheck` | TypeScript |

## How it works

1. **Read** (`server/src/input`, `llm/extract.ts`). PDFs up to 20 pages are sent whole. Longer ones are triaged by keywords without a model, split into parts of at most 15 pages and read three at a time. Page numbers refer to the original file. A quote that is not on its page lowers the confidence to low. Uploads stay in memory.
2. **Confirm.** Every extracted value has a source and a confidence. Unconfirmed values are treated as unknown. Low-confidence and disputed values block analysis.
3. **Check** (`shared/src/engine`, runs in the browser and on the server). Numeric gates, verdicts, time-slot packing and ranking. No model.
4. **Judge** (`llm/judge.ts`). The model judges mandatory text requirements. It can only lower a verdict.
5. **Explain** (`llm/explain.ts`, `llm/validate.ts`). The model gets only the records it needs. The validator rejects unknown ids, numbers not found in the cited record or site card, sports outside the engine's candidates, verdict labels, banned words and unknown contacts. One retry, then text assembled from records.
6. **Ask** (`llm/ask.ts`). Answers pass the same checks before they are shown. A new fact becomes a proposed change that a person must confirm.

The API key is read on the server only. It is not logged or sent to the browser.

```
data/      requirement database, layout rules, engine settings
shared/    types, schemas, engine, retrieval, text from records
server/    Express API, file input, model calls, validator, demo data
web/       React interface, 2D plan, canvas 3D renderer and sport models
```

## Add a sport

No engine, server, prompt or renderer change is needed.

1. `data/center_p_requirements_v1.1.json`: add the sport under `sports` (with a federation contact) and its records, with `gate` objects for testable ones.
2. `data/center_p_layout_rules_v1.json`: add its `variants` and one `pairs` row for each existing sport.
3. `web/src/three/models/<code>.ts`: add a model and list it in `models/index.ts`. Without one, the sport shows as corner posts.
4. `web/src/styles/tokens.css`: add `--<CODE>`.
5. Optional: its place in `sport_order` in `data/engine_config.json`.
6. Run `npm run validate:data && npm test`.

## Update the data

Edit the JSON, bump `_meta.version`, run `npm run validate:data`, then `npm test`. A changed value can change the golden scenarios; check that the new output is intended.

## Known gaps

- **Live testing is limited.** One full run on the Fyrishov PDF through a Claude proxy worked (about 47 s from upload to suggestions), plus a few follow-up questions. Other documents have not been tested live. Automated tests use a fake model.
- All requirement values are **preliminary** unless a record says `federation_verified`.
- The sharing table and footprints marked `derived` are team estimates, not federation-approved.
- Shooting ceiling height, lighting and ventilation numbers and the indoor Ultimate ceiling are missing from the data.
- Floor fitting handles rectangular indoor halls only: no irregular rooms, columns, doors or outdoor layouts. Other sites get verdicts and reasons.
- Floor-plan reading depends on printed dimensions. A person must confirm every value.
- The number check proves a quoted number is in the cited record. It cannot prove the sentence uses it correctly.
- The tool screens sites. It does not replace the federations' assessment, and it has no demand or cost data to rank sites or sports by value.
