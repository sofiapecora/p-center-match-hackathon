# Architecture

- **Frontend:** Streamlit app in `frontend/` (not built yet).
- **Backend:** FastAPI app in `backend/` (`uv run uvicorn backend.main:app --reload`).
- **Data:** `data/center_p_requirements_v1.json` (sport requirements, site card schema).
  Test documents go in `data/raw/` (gitignored).
- **Tests:** pytest suite in `tests/` (`uv run pytest`).

The frontend and backend communicate only over HTTP.

## Endpoints

| Endpoint | In | Out |
|---|---|---|
| `POST /api/chat` | `ChatRequest`: `pdfs` (base64), `images` (base64 PNG/JPG), `urls`, `text`, `location`, optional `pdf_names`/`image_names`, `analyze`. All optional, at least one needed. | `ChatResponse`: one `SiteCard` per hall/room/area, a `facility` card, floor plan reports, and (if `analyze`) a `VenueAnalysisResult` per site |
| `POST /api/chat/upload` | Same as `/api/chat` with upload boxes: `pdfs`, `images` (PNG/JPG), `urls` (one per line), `text`, `location`, `analyze` | `ChatResponse` |
| `POST /api/venue-analysis` | `VenueAnalysisRequest` (free-text venue) | `VenueAnalysisResult` |

## Document ingestion (`backend/ingest/`)

```
PDF / PNG / JPG
  ├─ text per page ──► keep only passages with site facts (Claude, verbatim + checked) ─┐
  └─ images (drawing pages, embedded images, uploaded plan files) ──► read plan:        │
        is it a plan? which halls/rooms, printed sizes, could it be used for sport ─────┤
  user text (U1) ───────────────────────────────────────────────────────────────────────┤
                                                                                        ▼
                  structure into zones (Hall A, Hall B, whole site, ...)  ──► SiteCards
```

- `SiteCard` fields follow `site_card_schema` in the requirements data, because the gate
  tests read exactly those fields (`setting`, `ceiling_height_m`, `clear_rectangle_m`, ...).
- Every value has a `provenance`: `stated` (document text), `derived_from_drawing` (read from
  a plan), `user_provided` (the user's own text), `assumed` (rule from the requirements data,
  with a note) or `unknown`.
- Only variables the requirements data uses are extracted: gate fields (setting, size, ceiling,
  obstacles, water access) and soft ones (surface/floor load, support spaces, accessibility,
  ventilation, sound, lighting, power, spectators, neighbours, hours/current use, parking,
  public transport, alterations). Rigging, loading docks, lift sizes, internet, owners and
  planning process are skipped.
- Web pages (`urls`, `backend/web.py`): the page text (menus, scripts, footers removed) goes
  through the same text selection as a PDF page (provenance `stated`, source = the URL). Up to
  3 linked PDFs (factsheets, plans: keyword match) and 3 plan-like images are downloaded and
  processed like uploads. A link straight to a PDF/image is handled as that file. Only public
  http(s) addresses (also after redirects), 20 MB / 20 s limits. JavaScript-only pages give
  little text (warning).
- The user's text (`text`) is a source too: e.g. "50 parkeringsplatser" ends up on the card.
- `location` (coordinates, Google Maps or OpenStreetMap link) runs the map lookup
  (`backend/map_tool.py`) in parallel with the document parsing. Requirement-relevant
  surroundings go onto the cards as `map_data`: public transport, neighbours (homes, schools,
  railway), parking only if the documents don't give it, and terrain/water for outdoor sites.
  The full map result stays in `map_features`.
- Speed: images are sent at 1568 px (tested: 42 s -> 7 s per plan, same accuracy); pages
  without numbers/site keywords skip the LLM; text selection, plan reading and structuring run
  at low effort (tested: same results as higher effort); text and plans run in parallel; one
  structuring call for all files. Fyrishov PDF + plan image + text: ~35 s without cache.
- Gross areas (BTA, combined halls) go to `reported_area_m2`, never `usable_area_m2`.
- Values of different halls are never merged. Unknown gate fields are listed in `missing`.
- Plans (`backend/ingest/plan_reader.py`): one structured call per image (uploaded PNG/JPG, or a
  drawing page / embedded image inside a PDF). It returns the spaces with printed sizes, a box
  around each space and the scale bar. Code then measures spaces without printed sizes:
  metres per pixel from a space whose size IS printed (most accurate), else from the scale bar.
  Tested on Fyrishov: Hall A measured with Hall B's printed size = 44.6 x 22.4 m (printed 44 x 22);
  with the scale bar alone Hall B = 42.9 x 21.1 m (printed 42 x 21). Measured values get
  provenance `measured_from_drawing` and are approximate.
- Trust order for a value: PDF text (`stated`) > printed on a plan (`derived_from_drawing`) >
  user text (`user_provided`) > measured on a plan (`measured_from_drawing`). Measured values
  never create conflicts.
- `prompts/image_parsing_agent.md` (long free-text report) is no longer used by the pipeline.
- LLM calls are cached in `.cache/llm/` (by input + prompt + model).

CLI with the same output as the API:

```bash
uv run python -m backend.ingest data/raw/file.pdf --text "..." --out out/result.json [--analyze]
```
