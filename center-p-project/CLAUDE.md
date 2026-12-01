# Project rules for Claude Code

This repository builds the Center P Match tool. **Read `BUILD_INSTRUCTIONS.md` completely first** and follow its build order (section 14), one phase at a time.

- Work autonomously. Ask the user only if blocked; otherwise choose the simplest option and record it in `DECISIONS.md`.
- Never put the Anthropic API key in client code, logs or git. It lives in `.env` as `ANTHROPIC_API_KEY`.
- The LLM must never invent requirement numbers or override code verdicts (BUILD_INSTRUCTIONS section 2). All claims cite record ids from `data/center_p_requirements_v1.1.json`.
- Do not hand-edit values in the JSON data files. Run `npm run validate:data` after any data change.
- Frontend look is a hard requirement: sharp edges, the lichen/ink/chartreuse palette, no rounded corners, no gradients, no generic SaaS look (section 10). Review your own screenshots at 1300 px and 400 px before declaring a phase done.
- After each phase run the checks listed for that phase and fix failures before moving on. Keep `npm test` green.
- Use `reference/prototype.html`, `reference/fit_logic_excerpt.js` and `reference/three_d_renderer.js` as behavioural references. Port behaviour, not styling.
- Keep the engine pure and shared between browser and server. No hard-coded sport list in engine or renderer logic.
