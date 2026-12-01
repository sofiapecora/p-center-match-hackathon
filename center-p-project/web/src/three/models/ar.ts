import { drawArcs, type SportModel } from "./types.ts";

/* The 18 m shooting distance, arrows and people are illustrative. */
interface State { lineX: number; targetX: number; z: number[]; lanes: number[] }

export const ar: SportModel<State> = {
  code: "AR",
  build(b, { D }, variantKey) {
    const competition = variantKey === "AR-C";
    const lineX = competition ? 6 : 4, targetX = lineX + 18, netX = targetX + 2.2, pitch = competition ? 1.5 : 1.25;
    const n = Math.floor((D - 1.6) / pitch) + 1, z0 = (D - (n - 1) * pitch) / 2;
    const z = Array.from({ length: n }, (_, i) => z0 + i * pitch);
    b.rect(lineX - 0.04, 0, 0.08, D, 0.022, [255, 255, 255], { a: 0.9, ord: 1.7 });
    b.rect(lineX - 3, 0, 0.05, D, 0.022, [255, 255, 255], { a: 0.35, ord: 1.7 });
    for (const at of z) {
      b.box(targetX + 0.02, 0.9, at - 0.4, 0.1, 0.8, 0.8, "#d9b36c");
      b.box(targetX + 0.1, 0, at - 0.3, 0.05, 0.9, 0.05, "#8a8f98", { sh: false });
      b.box(targetX + 0.1, 0, at + 0.25, 0.05, 0.9, 0.05, "#8a8f98", { sh: false });
      ([["#f4f4f1", 0.2], ["#202020", 0.16], ["#2f6fdb", 0.12], ["#d93b3b", 0.08], ["#f2c230", 0.04]] as const)
        .forEach(([k, r], j) => b.disc(targetX + 0.018 - j * 0.0015, 1.3, at, r, 22, k, [-1, 0, 0]));
    }
    b.quad([[netX, 0, 0], [netX, 3.3, 0], [netX, 3.3, D], [netX, 0, D]], "#8fb4da", { a: 0.18, nokey: true });
    for (const at of [0, D / 2, D]) b.box(netX - 0.03, 0, at - 0.03, 0.06, 3.3, 0.06, "#9aa3af", { sh: false });
    const lanes = [1, Math.floor(n / 2), n - 2];
    lanes.forEach((i, k) => {
      const at = z[i]!;
      b.person(lineX - 0.55, at, ["#ea580c", "#4f86f7", "#22a34a"][k]!);
      b.line([[lineX + 0.3, 1.05, at + 0.28], [lineX + 0.38, 1.25, at + 0.28], [lineX + 0.44, 1.45, at + 0.28], [lineX + 0.38, 1.65, at + 0.28], [lineX + 0.3, 1.85, at + 0.28]], "#c8a06a", 2.2);
      b.line([[lineX + 0.3, 1.05, at + 0.28], [lineX - 0.1, 1.45, at + 0.1], [lineX + 0.3, 1.85, at + 0.28]], "#e5e7eb", 0.8, { a: 0.8 });
    });
    return { lineX, targetX, z, lanes };
  },
  dynamic(b, { time, roofY, state: s }) {
    drawArcs(b, time, roofY, "#ff8a4c", s.lanes.map((i, k) => [[s.lineX + 0.4, 1.5, s.z[i]!], [s.targetX - 0.004, 1.3, s.z[i]!], 2.7, k]));
  },
};
