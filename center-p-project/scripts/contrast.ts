/** Checks WCAG contrast for every text/background token pair used by the interface. */
import { readFileSync } from "node:fs";
import { ROOT } from "../server/src/data.ts";

const css = readFileSync(`${ROOT}web/src/styles/tokens.css`, "utf8");
const tokens = Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };

const PAIRS: [string, string][] = [
  ["ink", "paper"], ["ink", "paper-2"], ["ink", "paper-3"], ["ink-2", "paper"], ["ink-2", "paper-2"], ["ink-2", "paper-3"],
  ["paper", "ink"], ["slab-ink", "slab"], ["slab", "slab-ink"], ["ink", "go"], ["go", "ink"], ["ink", "maybe"], ["no-ink", "no"], ["hi", "paper"], ["hi", "paper-3"],
];
let failed = 0;
for (const [fg, bg] of PAIRS) {
  const r = ratio(tokens[fg]!, tokens[bg]!);
  console.log(`${r >= 4.5 ? "ok  " : "FAIL"} ${r.toFixed(2).padStart(5)}  --${fg} on --${bg}`);
  if (r < 4.5) failed++;
}
process.exit(failed ? 1 : 0);
