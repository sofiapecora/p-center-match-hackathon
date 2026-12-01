import type { SportModel } from "./types.ts";

/* Record size: lane 6.25 x 0.9 m. Obstacles and people are illustrative. */
const LANE = 6.25, WIDTH = 0.9;
const lanePosition = (i: number, A: number, D: number) => ({ x: (i % 3) * (A / 3) + (A / 3 - LANE) / 2, z: Math.floor(i / 3) * (D / 6) + (D / 6 - WIDTH) / 2 });

export const mg: SportModel<null> = {
  code: "MG",
  build(b, { A, D }) {
    for (let i = 0; i < 18; i++) {
      const { x: lx, z: lz } = lanePosition(i, A, D);
      b.box(lx, 0, lz, LANE, 0.07, WIDTH, "#37b46a", { sh: false });
      b.box(lx - 0.05, 0, lz - 0.06, LANE + 0.1, 0.16, 0.06, "#e7e9d6", { sh: false });
      b.box(lx - 0.05, 0, lz + WIDTH, LANE + 0.1, 0.16, 0.06, "#e7e9d6", { sh: false });
      b.box(lx + LANE, 0, lz, 0.06, 0.16, WIDTH, "#e7e9d6", { sh: false });
      b.box(lx - 0.05, 0, lz, 0.06, 0.16, WIDTH, "#e7e9d6", { sh: false });
      b.box(lx + 0.2, 0.07, lz + 0.2, 0.5, 0.012, 0.5, "#1b1b1b", { sh: false });
      b.prism(lx + LANE - 0.4, lz + WIDTH / 2, 0.07, 0.01, 0.07, 10, "#050505", { sh: false });
      b.prism(lx + LANE - 0.4, lz + WIDTH / 2, 0.07, 0.5, 0.008, 5, "#e5e7eb", { sh: false });
      b.quad([[lx + LANE - 0.4, 0.57, lz + WIDTH / 2], [lx + LANE - 0.4, 0.43, lz + WIDTH / 2], [lx + LANE - 0.7, 0.5, lz + WIDTH / 2]], "#e11d48");
      const kind = i % 4, ox = lx + 2.8, oz = lz + WIDTH / 2;
      if (kind === 0) b.box(ox - 0.2, 0.07, oz - 0.2, 0.4, 0.35, 0.4, "#ef4444", { sh: false });
      else if (kind === 1) b.prism(ox, oz, 0.07, 0.45, 0.2, 12, "#5b93f6", { sh: false });
      else if (kind === 3) { b.cone(ox - 0.3, oz - 0.2, 0.07, 0.12, 0.3, 8, "#f59e0b", { sh: false }); b.cone(ox + 0.3, oz + 0.2, 0.07, 0.12, 0.3, 8, "#f59e0b", { sh: false }); }
      else b.box(ox - 0.15, 0.07, oz - 0.15, 0.3, 0.9, 0.3, "#f8fafc", { sh: false });
    }
    b.person(2.2, (D / 6) * 3, "#22b45a");
    b.person(A - 3, (D / 6) * 1.5, "#f59e0b");
    return null;
  },
  dynamic(b, { time, dims: { A, D } }) {
    for (let i = 2; i < 18; i += 4) {
      const { x, z } = lanePosition(i, A, D), hx = x + 2.8, hz = z + 0.45;
      for (let k = 0; k < 4; k++) {
        const th = time * 2.2 + (k * Math.PI) / 2, dz = Math.cos(th), dy = Math.sin(th), w = 0.06;
        b.quad([[hx + 0.18, 0.85 + dy * 0.05, hz + dz * 0.05], [hx + 0.18, 0.85 + dy * 0.5, hz + dz * 0.5], [hx + 0.18, 0.85 + dy * 0.5 + w * dz, hz + dz * 0.5 - w * dy], [hx + 0.18, 0.85 + dy * 0.05 + w * dz, hz + dz * 0.05 - w * dy]], "#dc2626", { nokey: true });
      }
    }
  },
};
