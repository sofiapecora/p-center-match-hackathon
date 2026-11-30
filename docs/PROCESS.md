# Center P Match: how the matching process works

Center P Match takes documents and plans of a venue, plus an optional location, and returns which precision sports the venue could host, with the reasons for each verdict.

## Overview

```
 Upload (PDF / PNG / JPG)   Text description   Location (optional)
            │                      │                   │
            ▼                      ▼                   ▼
 ┌──────────────────────────────────────┐   ┌──────────────────────┐
 │ 1. Parse documents and plans         │   │ Map lookup           │
 │    (LLM-assisted, verbatim checks)   │   │ (free OpenStreetMap  │
 └──────────────────────────────────────┘   │  and elevation APIs) │
            │                               └──────────────────────┘
            ▼                                          │
 ┌──────────────────────────────────────┐              │
 │ 2. Structure facts per zone          │              │
 │    (hall, room, outdoor area)        │              │
 └──────────────────────────────────────┘              │
            │                                          │
            ▼                                          │
 ┌──────────────────────────────────────┐              │
 │ 3. Build site cards (deterministic)  │              │
 └──────────────────────────────────────┘              │
            │                                          │
            ▼                                          ▼
 ┌──────────────────────────────────────────────────────────┐
 │ 4. Venue analysis (matching) per site card, using the    │
 │    sport requirements in data/ as the reference          │
 └──────────────────────────────────────────────────────────┘
            │
            ▼
 JSON response: site cards + analyses (verdicts, reasons, plain-text reply)
```

The upload endpoint `POST /api/chat/upload` runs the whole flow. Step 4 (matching) is the last step and runs by default.

## Inputs

| Input | Required | Notes |
|---|---|---|
| Documents and plans | Yes (at least one file) | PDF, PNG or JPG. Other types are rejected. |
| Text description | No | The user's own words about the site and its intended use. Context only, never a source of facts. |
| Location | No | A Google Maps link or `lat, lon` coordinates. |

## Step 1: Parse documents and plans

Implemented in `backend/ingest/` (`pipeline.py`, `extract.py`, `text_filter.py`, `vision.py`, `floorplan.py`).

1. **Extract:** PDF pages are split into text, and page images are rendered or taken from the file. Each page is classified as text, scanned, drawing, photo or mixed. Scanned pages without a text layer are reported as a warning.
2. **Select text (LLM):** each page's text is reduced to the passages that state site facts (dimensions, area, ceiling height, surface, obstacles, spectators, accessibility, and so on). Every passage must match the page text verbatim. Quotes that do not match are discarded. If the LLM call fails, a keyword filter is used instead.
3. **Select images (LLM):** each image is classified. Only plans and drawings of a site, area or building are kept. Photos, logos and charts are dropped.
4. **Read plans (LLM):** each kept plan gets a plain-text report from the image parsing agent. Only values read or measured from the drawing are used.

## Step 2: Structure facts per zone

Implemented in `backend/ingest/structure.py`.

The LLM groups the selected passages and plan reports into zones: each hall, room or outdoor area, plus facility-wide facts (parking, lifts, toilets) and combined areas. For each fact it records the value, unit, and the IDs of the passages that state it.

Deterministic checks then run in code, not by the LLM:

- Each cited passage ID must exist. Facts without a valid source are dropped.
- The stated value must appear in the cited passage.
- Conflicting values for the same measurement are flagged.
- Key fields with no value are listed as missing.

## Step 3: Build site cards

Implemented in `backend/ingest/site_card.py`. No LLM is used.

Each zone becomes a site card in the format of the requirements data (for example: setting, ceiling height, dimensions, usable area, clear rectangle, surface, parking, available hours). Each value carries its provenance:

- `stated`: taken from a document
- `derived_from_drawing`: read from a plan
- `assumed`: calculated by the rules in the requirements data (for example, usable area = length × width), always with a note
- `unknown`: not found

Service facts that a hall does not state are inherited from the facility-wide zone, marked "facility-wide". Facts that cannot be tied to a place are listed as unassigned.

## Step 4: Venue analysis (matching)

Implemented in `backend/venue_analysis.py`. Each site card is turned into text and checked against the sport requirements.

- **Reference data:** every JSON file in `data/` is sent as the system context. It holds the requirements for each sport.
- **Rules given to the model:**
  1. Suggest only sports whose hard requirements the venue meets. If a value is missing, include the sport with a warning.
  2. Leave out any sport that fails a requirement the venue data already settles.
  3. For each suggested sport, summarise the conditions it needs that the venue meets or fails.
  4. Mark only values that are missing as "More information needed". A missing value is never a reason to reject a sport.
  5. Write a short, conversational `reply` in the language of the venue description.
  6. Consider social and economic factors where the data gives them: public transport and walking access, parking, accessibility for people with disabilities, the surrounding area and likely users, opening hours and operating cost.
- **Output:** a structured result, validated against a schema. It has `venue_summary`, a list of `sports` (each with a verdict and per-requirement checks), and `reply`.
- Sites are analysed in parallel (up to 4 at a time). If the analysis of one site fails, the other sites and the parsed data are still returned, with a warning.

### Location context (optional)

Implemented in `backend/map_tool.py`. It uses free sources only: OpenStreetMap (Nominatim for the address, Overpass for public transport, nearby services and land cover) and an open elevation service for altitude and slope. The result is added to the venue text for every site. The lookup is limited to 60 seconds. If it fails, the documents are still processed.

## Output

The response is JSON, with one entry per part of the flow:

| Field | Content |
|---|---|
| `documents` | Names of the uploaded documents |
| `sites` | One site card per hall, room or outdoor area |
| `facility` | Facility-wide facts (parking, lifts, toilets, ...) |
| `plan_reports` | Plain-text reports for each kept plan |
| `unassigned_facts` | Facts that could not be tied to a place |
| `map_features` | Location context, when a location was given |
| `analyses` | Site name → venue analysis (`venue_summary`, `sports`, `reply`) |
| `warnings` | Anything that failed or could not be checked |

Example shape of one analysis:

Illustrative example (values invented for the example):

```json
{
  "analyses": {
    "Hall B": {
      "venue_summary": "Indoor hall, 42 × 21 m, 9.9 m ceiling, sports floor.",
      "sports": [
        {
          "sport_code": "PB",
          "sport_name": "Pool and billiards",
          "verdict": "suitable",
          "requirements": [
            {"requirement_id": "PB-ceiling-001", "hard": true, "status": "met",
             "detail": "Ceiling 9.9 m meets the 2.4 m minimum."}
          ]
        }
      ],
      "reply": "Hall B could suit pool and billiards well. Transport access and parking are not stated yet."
    }
  }
}
```

## Key points for a presentation

- Documents and plans go in; the output is structured, checked JSON plus a readable reply.
- The LLM is used where reading is needed (selecting passages, reading plans, structuring, matching). Quotes and values are checked in code.
- Missing information is shown as missing, never guessed.
- Every fact links to its source passage or plan report.
- Location and social or economic factors add context to the verdicts.
