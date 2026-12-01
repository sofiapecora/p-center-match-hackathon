import { pointAt, type Vec } from "../geometry.ts";
import type { SportModel } from "./types.ts";

/* Record size: shooter width 0.8 m. Pellet paths and people are illustrative. */
interface State { lineX: number; targetX: number; z: number[]; lanes: number[] }

export const sh: SportModel<State> = {
  code: "SH",
  build(b, { D }) {
    const n = 10, pitch = 1.0, lineX = 4, targetX = lineX + 10, z0 = (D - (n - 1) * pitch) / 2;
    const z = Array.from({ length: n }, (_, i) => z0 + i * pitch);
    b.rect(lineX - 0.04, 0.6, 0.08, D - 1.2, 0.022, [255, 255, 255], { a: 0.9, ord: 1.7 });
    for (let i = 0; i <= n; i++) b.box(lineX - 1.4, 0, z0 - 0.5 + i * pitch - 0.015, 1.4, 1.05, 0.03, "#aab2bd", { sh: false });
    for (const at of z) {
      b.rect(lineX, at - 0.005, 10, 0.01, 0.022, [255, 255, 255], { a: 0.25, ord: 1.6 });
      b.box(lineX - 0.55, 0.93, at - 0.4, 0.5, 0.04, 0.8, "#b8905a", { sh: false });
      b.box(targetX, 0.9, at - 0.14, 0.03, 0.34, 0.28, "#f4f4f1", { sh: false });
      b.disc(targetX - 0.002, 1.07, at, 0.09, 18, "#111111", [-1, 0, 0]);
      b.disc(targetX - 0.003, 1.07, at, 0.045, 14, "#f4f4f1", [-1, 0, 0]);
    }
    b.box(targetX + 0.3, 0, 0.5, 0.45, 2.0, D - 1.0, "#6b7684");
    const lanes = [1, 4, 7];
    lanes.forEach((i, k) => {
      const at = z[i]!;
      b.person(lineX - 0.95, at, ["#e0305a", "#14998c", "#8b5cf6"][k]!);
      b.box(lineX - 0.75, 1.28, at - 0.025, 1.15, 0.05, 0.05, "#c9ced6", { sh: false });
    });
    return { lineX, targetX, z, lanes };
  },
  dynamic(b, { time, state: s }) {
    s.lanes.forEach((i, k) => {
      const at = s.z[i]!, pts: Vec[] = [[s.lineX + 0.45, 1.3, at], [s.targetX, 1.07, at]];
      b.line(pts, "#ff7a96", 1.1, { dash: [4, 4], a: 0.85 });
      const d = pointAt(pts, (time * 0.9 + k * 0.33) % 1);
      b.sphere(d[0], d[1], d[2], 0.04, "#ff7a96", { nokey: true });
    });
  },
};
