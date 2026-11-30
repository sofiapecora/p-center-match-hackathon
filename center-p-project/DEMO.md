# Two-minute demo

## Before going on stage
1. Start with `start.cmd` (or `npm run build && npm start`) and open http://localhost:8787. Use a window at least 1300 px wide.
2. With an API key: **rehearse the live run at least once.** It has not been run against the real API yet. Then run `npm run demo:record` so demo mode replays a real run.
3. Without a key or with bad wifi: use **Use demo data** instead of the upload. Everything except follow-up questions works.

**Expect this with a live model:** archery and casting pass every numeric check, but the text-requirement check may lower them to "More information needed" (the fact sheet does not mention bow storage, for example). That is the tool being honest. Say: "The sizes fit. These are the facts still to confirm."

## Script
| Time | Do | Say |
|---|---|---|
| 0:00 | Upload `samples/Faktablad-Hall-A-och-B.pdf` (or **Use demo data**) | "A real Swedish fact sheet. No typing." |
| 0:15 | Site card: show a source quote and a low-confidence row. **Confirm all high-confidence values**, tick the two obstacle rows, **Analyse** | "Nothing counts until a person confirms it." |
| 0:30 | Ledger | "Code decides the numeric requirements. The AI cannot raise a verdict." |
| 0:40 | **Play tour** (let two or three steps run, then **Stop tour**) | "The halls at true size, shared across evenings." |
| 1:00 | Pick **Hall A ceiling height**, drag to 6 m | "Casting is placed in Hall A. The red marker shows it wants 7 m." Then **Reset to confirmed values** |
| 1:15 | Permanent installations: **Yes** | "One answer from the owner changes billiards and minigolf." |
| 1:30 | Suggestions: click a record id | "Every requirement links to its federation source. If the AI text cites a wrong number, it is rejected." |
| 1:45 | With a key, ask: "What if the columns are 6 m apart?" Without one, show **Find out next** | "A new fact is proposed, a person confirms it, and the check runs again." |
| 1:55 | Footer | "This is screening, not approval. Here is what is still unknown." |

## Say what is not known
- Every value is preliminary. No federation has verified one.
- Which sports can share a hall is our estimate.
- Shooting ceiling, lighting and ventilation, and the indoor Ultimate ceiling, are missing.
- No columns, doors, irregular rooms or outdoor layouts in the fitting.
- Whether Fyrishov has free hours or allows fixed installations is unknown.

## If something fails
The red error box names the failing step and offers **Retry** and **Use demo data**. If only the AI text fails, the screen already shows text built from records; verdicts and the model are unaffected.
