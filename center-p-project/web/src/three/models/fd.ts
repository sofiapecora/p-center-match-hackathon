import { arcPoints, pointAt, type Vec } from "../geometry.ts";
import type { SportModel } from "./types.ts";

/* Pitch markings, players and the disc are illustrative. */
export const fd: SportModel<{ from: Vec; to: Vec }> = {
  code: "FD",
  build(b, { A, D }) {
    b.rect(0.4, 0.4, A - 0.8, D - 0.8, 0.02, [84, 160, 120], { a: 0.75, ord: 1.3, nokey: true });
    ([[0.4, 0.4, A - 0.8, 0.08], [0.4, D - 0.48, A - 0.8, 0.08], [0.4, 0.4, 0.08, D - 0.8], [A - 0.48, 0.4, 0.08, D - 0.8], [6.4, 0.4, 0.08, D - 0.8], [A - 6.48, 0.4, 0.08, D - 0.8]] as const)
      .forEach(([x, z, dx, dz]) => b.rect(x, z, dx, dz, 0.025, [255, 255, 255], { a: 0.85, ord: 1.7 }));
    ([[0.4, 0.4], [0.4, D - 0.4], [A - 0.4, 0.4], [A - 0.4, D - 0.4], [6.4, 0.4], [6.4, D - 0.4], [A - 6.4, 0.4], [A - 6.4, D - 0.4]] as const)
      .forEach(([x, z]) => b.cone(x, z, 0, 0.13, 0.32, 8, "#f97316"));
    ([[3, 5], [4.5, 13], [9, 7], [12, 15], [15, 9]] as const).forEach(([x, z]) => b.person(x, z, "#a56bd6"));
    ([[A - 3, 6], [A - 5, 14], [A - 9, 8], [A - 12, 15], [A - 14, 10]] as const).forEach(([x, z]) => b.person(x, z, "#f59e0b"));
    return { from: [15, 1.5, 9.5], to: [A - 12.5, 1.4, 11.2] };
  },
  dynamic(b, { time, state }) {
    const pts = arcPoints(state.from, state.to, 3.6);
    b.line(pts, "#c79bec", 1.4, { dash: [5, 4], a: 0.85 });
    const d = pointAt(pts, (time * 0.22) % 1);
    b.prism(d[0], d[2], d[1], 0.025, 0.14, 12, "#e9e2ff", { sh: false });
  },
};
