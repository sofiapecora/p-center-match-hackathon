/* The only place that lists sport models. Adding a sport: add <code>.ts here and its --<CODE> colour token. */
import type { SportModel } from "./types.ts";
import { pb } from "./pb.ts";
import { mg } from "./mg.ts";
import { bo } from "./bo.ts";
import { ar } from "./ar.ts";
import { ca } from "./ca.ts";
import { fd } from "./fd.ts";
import { sh } from "./sh.ts";

const registry = new Map<string, SportModel>([pb, mg, bo, ar, ca, fd, sh].map((m) => [m.code, m]));

/** A sport without its own model still appears, as marker posts at the corners of its footprint. */
export const genericModel = (code: string): SportModel<null> => ({
  code,
  build(b, { A, D }) {
    for (const x of [0.2, A - 0.5]) for (const z of [0.2, D - 0.5]) b.box(x, 0, z, 0.3, 1.2, 0.3, "#c9cdae");
    return null;
  },
});
export const getModel = (code: string): SportModel => registry.get(code) ?? genericModel(code);
export const hasModel = (code: string): boolean => registry.has(code);
