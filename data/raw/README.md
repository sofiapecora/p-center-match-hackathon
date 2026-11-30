# data/raw

Source documents for testing ingestion. **Everything here except this README is gitignored.**
Municipal PDFs, photos and drawings are not licensed for republication, so don't commit them
or embed them in a public demo.

Download them all with:

```bash
bash scripts/download_raw.sh
```

| File | Source | Use |
|---|---|---|
| `fyrishov_hall_a_b.pdf` | https://fyrishov.se/content/uploads/2024/02/Faktablad-Hall-A-och-B.pdf | Main fixture. Hall B: 42 × 21 m sprung floor, 9,9 m ceiling. Page 2 is a floor plan (drawing). |
| `lund_svenshogsvagen_planprogram_2025-05-19.pdf` | https://lund.se/download/18.2416aa00197626be2ab1b1dc/1750670755921/Program%20till%20detaljplan%20f%C3%B6r%20Svensh%C3%B6gsv%C3%A4gen%20och%20F%C3%A4ladstorget%202025-05-19.pdf | Planning programme: maps and illustrations, no activity dimensions. |
| `uppsala_lokalforsorjningsplan_2026-2035.pdf` | https://www.uppsala.se/contentassets/281eb59f5ae74cda875a0cb23c7ccc66/lokalforsorjningsplan-for-idrotts--och-fritidsanlaggningar-2026-2035.pdf | Long text-heavy PDF (64 pp.). |
| `eskilstuna_idrottspolitiskt_program.pdf` | https://www.eskilstuna.se/download/18.4baa100518529b2af5e18b1d/1674737615422/08.2%20Idrottspolitiskt%20program.pdf | Strategy doc (48 pp.); must produce no site facts. |
| `nacka_fisksatra_bygglov_ovre_plan.pdf` | https://www.nacka.se/4aa035/globalassets/stadsutveckling-trafik/bilder/fisksatra-multihall/godkant-bygglov-ovre-plan.pdf | Building permit drawing. Link unverified. |

Your own test files (PNG/JPG plans, photos, other PDFs) can go here too.
