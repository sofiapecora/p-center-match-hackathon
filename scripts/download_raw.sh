#!/usr/bin/env bash
# Download the public test documents into data/raw/ (gitignored).
set -u
cd "$(dirname "$0")/../data/raw"

get() {  # get <filename> <url>
  if [[ -s "$1" ]]; then echo "skip  $1 (exists)"; return; fi
  if curl -fsSL --retry 2 -o "$1.part" "$2" && head -c 5 "$1.part" | grep -q '%PDF-'; then
    mv "$1.part" "$1"; echo "ok    $1"
  else
    rm -f "$1.part"; echo "FAIL  $1  <- $2"
  fi
}

get fyrishov_hall_a_b.pdf \
  "https://fyrishov.se/content/uploads/2024/02/Faktablad-Hall-A-och-B.pdf"
get lund_svenshogsvagen_planprogram_2025-05-19.pdf \
  "https://lund.se/download/18.2416aa00197626be2ab1b1dc/1750670755921/Program%20till%20detaljplan%20f%C3%B6r%20Svensh%C3%B6gsv%C3%A4gen%20och%20F%C3%A4ladstorget%202025-05-19.pdf"
get uppsala_lokalforsorjningsplan_2026-2035.pdf \
  "https://www.uppsala.se/contentassets/281eb59f5ae74cda875a0cb23c7ccc66/lokalforsorjningsplan-for-idrotts--och-fritidsanlaggningar-2026-2035.pdf"
get eskilstuna_idrottspolitiskt_program.pdf \
  "https://www.eskilstuna.se/download/18.4baa100518529b2af5e18b1d/1674737615422/08.2%20Idrottspolitiskt%20program.pdf"
get nacka_fisksatra_bygglov_ovre_plan.pdf \
  "https://www.nacka.se/4aa035/globalassets/stadsutveckling-trafik/bilder/fisksatra-multihall/godkant-bygglov-ovre-plan.pdf"
