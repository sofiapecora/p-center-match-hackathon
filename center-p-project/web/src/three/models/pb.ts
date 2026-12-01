import type { SportModel } from "./types.ts";

/* Record sizes: playing surface 2.54 x 1.27 m, lamp 1.65 m above it. Balls and people are illustrative. */
export const pb: SportModel<null> = {
  code: "PB",
  build(b, { A, D }) {
    const cols = 3, rows = 2, cw = A / cols, rh = D / rows;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const cx = c * cw + cw / 2, cz = r * rh + rh / 2;
        b.rect(cx - 2.32, cz - 1.685, 4.64, 3.37, 0.02, [255, 255, 255], { a: 0.1, ord: 1.3 });
        b.box(cx - 1.3, 0.62, cz - 0.7, 2.6, 0.1, 1.4, "#6b4220");
        b.box(cx - 1.05, 0, cz - 0.5, 0.35, 0.62, 1.0, "#5a381c");
        b.box(cx + 0.7, 0, cz - 0.5, 0.35, 0.62, 1.0, "#5a381c");
        b.box(cx - 1.42, 0.72, cz - 0.785, 2.84, 0.17, 0.15, "#9a5f2e");
        b.box(cx - 1.42, 0.72, cz + 0.635, 2.84, 0.17, 0.15, "#9a5f2e");
        b.box(cx - 1.42, 0.72, cz - 0.635, 0.15, 0.17, 1.27, "#9a5f2e");
        b.box(cx + 1.27, 0.72, cz - 0.635, 0.15, 0.17, 1.27, "#9a5f2e");
        b.box(cx - 1.27, 0.72, cz - 0.635, 2.54, 0.12, 1.27, "#23905c", { sh: false });
        b.sphere(cx - 0.8, 0.865, cz, 0.028, "#f5f5f0");
        ([[0.6, 0, "#c0392b"], [0.66, 0.05, "#f1c40f"], [0.66, -0.05, "#2563eb"], [0.72, 0, "#111111"], [0.72, 0.1, "#e67e22"], [0.72, -0.1, "#7c3aed"]] as const)
          .forEach(([dx, dz, k]) => b.sphere(cx + dx, 0.865, cz + dz, 0.028, k));
        const lamp = 0.8 + 1.65;
        b.box(cx - 1.0, lamp, cz - 0.17, 2.0, 0.1, 0.34, "#c9cdae", { sh: false });
        const beam = (x0: number, z0: number, x1: number, z1: number, xa: number, za: number, xb: number, zb: number) =>
          b.quad([[cx + x0, lamp, cz + z0], [cx + x1, lamp, cz + z1], [cx + xb, 0.84, cz + zb], [cx + xa, 0.84, cz + za]], "#ffe7a0", { a: 0.07, emit: true, flat: true, nokey: true });
        beam(-1, -0.17, 1, -0.17, -1.27, -0.635, 1.27, -0.635);
        beam(-1, 0.17, 1, 0.17, -1.27, 0.635, 1.27, 0.635);
        if (c === 0 && r === 0) b.person(cx - 2.6, cz + 0.2, "#3b82f6");
        if (c === 2 && r === 1) b.person(cx + 2.5, cz - 0.6, "#ef4444");
      }
    return null;
  },
};
