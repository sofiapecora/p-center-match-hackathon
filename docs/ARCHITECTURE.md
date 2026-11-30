# Architecture

## Structure

- **App:** a single Streamlit app, `streamlit_app.py`, that handles both the UI and the logic in one process. There is no separate backend. It sets the page config, loads `ui/theme.css`, draws the banner (logo and a stick-figure scene of the sports, from `ui/scene.py`), sets up the session state and runs the navigation. The navigation menu is hidden: the flow is linear, so the pages link to each other with buttons.
- **Pages:** `app_pages/request.py` takes the unstructured request (free text plus PNG, JPG or WebP images); `app_pages/results.py` shows the matches. The results page has a top bar with an Overview tab (all matches side by side, plus open questions from the platform) and one tab per match (large concept plan, reasoning, checks against the request, and questions for that match). Without a result it shows an empty state with links to the request page and the example.
- **Matching:** mocked for now, see below. `utils/matching.py` defines the result shape (`MatchResult`, `Match`, `Zone`, ...) and `mock_match`.
- **Plans:** `utils/plans.py` turns a match's zones into an SVG floor plan, one SVG unit per metre. `detailed=False` draws only the building, for the overview cards; `detailed=True` draws a plan sheet with grid axes, dimensions, scale bar, area schedule and title block, for the match tab.
- **UI blocks:** `ui/blocks.py` builds the HTML for the display-only parts of the pages and `ui/theme.css` styles it. See "Frontend design".
- **Logic:** `utils/chat_service.py`, `utils/data_store.py` and `utils/config.py` are empty placeholders. Logic goes in plain Python modules in `utils/` that don't import Streamlit, so they can be tested with plain pytest; `utils/matching.py` and `utils/plans.py` already work that way.
- **Data:** planned as plain `.txt` files in `data/`, read by `utils/data_store.py`. Neither exists yet.
- **Tests:** pytest suite in `tests/`. `test_matching.py` and `test_plans.py` check the mock data and the plans with plain pytest (zones fit the building and don't overlap, no column stands in a sport zone, plans are valid SVG). `test_app.py` drives the UI with `streamlit.testing.v1.AppTest`. `test_chat_service.py` and `test_data_store.py` are empty.

## The matching mock

`mock_match(description, attachments)` returns the same hand-written example for every request: a 48 × 38 m former warehouse with three matches (minigolf and casting, boule and billiards, archery) and three questions about the request as a whole. Only the request ID (derived from the description), the date, the stored description and file names, and the cited source of one fact change with the input.

Replace `mock_match` with a call to the real matching service later. The pages only depend on the data classes in `utils/matching.py`, so the service needs to return a `MatchResult`, or something converted into one. Zone geometry is in metres, with the origin at the north-west corner of the building (x grows east, y grows south). The request page also shows a few timed status steps (`STEP_PAUSE_S`) so the mock reads as an analysis; remove them with the real service.

## Frontend design

### Direction

A "drawing set" look, after Vignelli and Swiss design:

- One typeface, Proxima Nova, as on rf.se, for text, headings and code, with rf.se's fallbacks (`proxima-nova, Arial, Helvetica, sans-serif`). No monospace. The font is commercial: the files in `static/fonts/proxima-nova/` (weights 400, 500, 700) come from rf.se and are used with the sports confederation's agreement for this hackathon. Don't publish them (for example by making this repo public) without checking the licence. They're served through Streamlit's static file serving (`[server] enableStaticServing` and `[[theme.fontFaces]]` in `.streamlit/config.toml`). There is no 600 weight, so semibold text renders bold.
- Hierarchy by size and weight. No decorative numbering, with one exception: "Matched against" on the request page is a team sheet, with shirt numbers 1–7.
- Sport pictograms after Otl Aicher's 1972 Munich set: thin square-capped lines on a 24-unit box, one per Center P sport. They head the "Matched against" list, the overview cards and the match tabs.
- Square corners, no shadows. 1px rules instead of cards: ink for structure, hairline between rows.
- Figures use tabular numerals. The theme is locked to light.

Palette, from [coolors.co/43c59e-f7f4f3-3d7068-14453d-040f0f](https://coolors.co/43c59e-f7f4f3-3d7068-14453d-040f0f):

| Name     | Hex       | Used for |
|----------|-----------|----------|
| mint     | `#43C59E` | The only accent: active tab bar, "fits" mark, bar beside a saved answer, first sport in a plan |
| paper    | `#F7F4F3` | Page ground |
| teal     | `#3D7068` | Secondary text, second sport in a plan |
| pine     | `#14453D` | Buttons and links |
| ink      | `#040F0F` | Text and rules |
| hairline | `#C9D3D0` | Borders and row rules (teal mixed 25 % into paper) |

Input fields are white on the paper ground.

Plans colour sports by their order within a match, not by sport: the first sport is mint, the second teal, so the two sports in a combination always differ. Rooms that aren't sports get fixed greys and hatches.

### How styling works

- Theme tokens (colours, font, corners, borders) are set in `.streamlit/config.toml`. `ui/theme.css` repeats the colours as `--cpm-*` custom properties and `utils/plans.py` has its own constants; keep all three in sync.
- Display-only blocks (headings, fact rows, figure tables, lists, checks, question text, footer) are HTML strings returned by the functions in `ui/blocks.py` and rendered with `st.html`. The functions are pure and escape all text, so callers can pass user input.
- Inputs, buttons, tabs and forms stay native Streamlit widgets, styled by the theme.
- `streamlit_app.py` loads `ui/theme.css` with `st.html` on every run. The CSS targets only:
  - `cpm-` classes from `ui/blocks.py`;
  - keyed containers and widgets, through the class Streamlit adds for the key: `.st-key-` plus the key, e.g. `.st-key-questions`, or `[class*="st-key-sheet_"]` for a family of keys;
  - inside widgets, only ARIA roles and states, e.g. `[role="tab"][aria-selected="true"]`. The one exception is the tab bar's `.react-aria-SelectionIndicator`, a class from the React Aria library the tabs are built on.

  Never target Streamlit's generated class names or test IDs.
- Plans are SVG strings from `utils/plans.py`, shown with `st.image`.
- Pictograms are SVG strings in `ui/pictograms.py`. Since `st.html` strips SVG, `streamlit_app.py` loads them as CSS: each `.cpm-pict-<sport>` class sets `--cpm-icon` to a URL-encoded data URI, and `.cpm-pict` in `ui/theme.css` uses it as a mask, so icons take the text colour. `blocks.pict(sport)` renders one.
- The banner's stick-figure scene is separate, in `ui/scene.py`: each figure is a complete SVG with its own styles, shown as an `<img>` data URI, so it needs no CSS from `streamlit_app.py`. `blocks.banner()` lays the figures out; `.cpm-scene` in `ui/theme.css` sizes them.
- While the mock analysis runs, `blocks.flight` shows an arrow crossing a range to the target; its CSS animation lasts `STEP_PAUSE_S × ANALYSIS_STEPS`, so it lands as the last step ends. It stands still under `prefers-reduced-motion`.

### Keys

Tests and CSS rely on these keys. Renaming one breaks them.

Session state:

- `result`: the `MatchResult`, or `None` before the first request.
- `answers` (question ID to answer text) and `skipped` (set of question IDs). Overview questions use their own ID (`floor`, `heating`, `operator`); questions in a match tab use `<slug>:<id>`.
- `view`: the key of the results tabs, so it holds the open tab's label (`Overview` or a match name). The "Plan and details" buttons set it to open a match.
- `description`: the request text area. "Fill in an example" writes to it.

Widgets used by tests: `find` and `fill_example` (request page), `open_<slug>` (card buttons), `input_<question ID>` (answer fields), `answer_<question ID>` and `skip_<question ID>` (form buttons).

Keys styled by CSS: `view` (tab bar), `read_back` (the "What we read" expander), `sheet_<n>` (overview cards, from 1), `plan_frame_<slug>` (framed plan in a match tab), `questions` (questions block on the overview), `qrow_<question ID>` and `qrow_<slug>_<id>` (question rows), `find_notice` (empty-request warning), and the buttons `find`, `fill_example`, `open_<slug>`, `open_example`, `describe`, `new_request`, `change_<question ID>`, `answer_<question ID>`, `skip_<question ID>`, `unskip`. Give every button an explicit key: Streamlit's generated names for form buttons are internal and may change.

### Gotchas

- **Never put a less-than sign in `ui/theme.css` or in generated CSS such as `ui/pictograms.py`, not even in a comment.** Inline SVG in CSS must be URL-encoded (`%3C`). `st.html` sanitizes with DOMPurify (SAFE_FOR_XML) and silently drops the whole `style` element. There is no error; the page just loses its styles.
- **`st.html` strips SVG** (it uses the HTML-only sanitizer profile), so plans are shown with `st.image`. Inside an image the SVG can't load the self-hosted web font, so plan lettering uses Proxima Nova only where it is installed, otherwise Arial/Helvetica.
- **Restart the dev server after editing imported modules.** A running server may keep old versions of edited Python modules such as `ui/blocks.py` or `utils/plans.py`. `ui/theme.css` is re-read on every run, so CSS changes show up without a restart.
- **Keep the keys above stable**, or update the tests and `ui/theme.css` with them.
