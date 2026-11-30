import { drawArcs, type SportModel } from "./types.ts";

/* Casting arcs, target distances and people are illustrative. */
export const ca: SportModel<null> = {
  code: "CA",
  build(b, { A, D }, variantKey) {
    if (variantKey !== "CA-D") {
      for (let i = 0; i < 4; i++) {
        const z = D / 2 + (i - 1.5) * 4.0;
        b.box(2, 0, z - 0.7, 1.4, 0.14, 1.4, "#3d84ad");
        b.person(2.6, z, ["#12a0bd", "#e0457b", "#79b52c", "#e07b1c"][i]!);
        [8, 13.5, 19].forEach((d, k) => {
          const zz = z + ((i + k) % 2 ? 1 : -1) * 0.9;
          b.disk(3 + d, zz, 0.5, 0.022, [20, 160, 185], { a: 0.95, ord: 1.6, nokey: true });
          b.disk(3 + d, zz, 0.38, 0.024, [238, 243, 248], { a: 1, ord: 1.65, nokey: true });
          b.disk(3 + d, zz, 0.12, 0.026, [220, 38, 38], { a: 1, ord: 1.7, nokey: true });
        });
      }
      b.rect(2, 0, 0.05, D, 0.022, [255, 255, 255], { a: 0.6, ord: 1.7 });
    } else {
      b.box(2, 0, D / 2 - 0.8, 1.6, 0.14, 1.6, "#3d84ad");
      b.person(2.8, D / 2, "#12a0bd");
      b.rect(3, D / 2 - 0.03, 36, 0.06, 0.022, [255, 255, 255], { a: 0.8, ord: 1.7 });
      for (let m = 10; m <= A - 4; m += 5) b.rect(3 + m - 0.03, D / 2 - 0.35, 0.06, 0.7, 0.022, [255, 255, 255], { a: 0.8, ord: 1.7 });
      for (const m of [10, 20, 30]) b.text(3 + m, 0.03, D / 2 + 1.1, `${m} m`, "#7fd6e6", { size: 11 });
    }
    return null;
  },
  dynamic(b, { time, roofY, dims: { D }, variantKey }) {
    const colour = "#4cd0e8";
    if (variantKey === "CA-D") { drawArcs(b, time, roofY, colour, [[[3.6, 2.3, D / 2], [37, 0.05, D / 2], Math.min(9.4, 0.275 * 34 + 1), 0]]); return; }
    drawArcs(b, time, roofY, colour, ([[0, 13.5], [1, 19], [2, 8], [3, 13.5]] as const).map(([i, d], k) => {
      const z = D / 2 + (i - 1.5) * 4.0, zz = z + ((i + (k % 3)) % 2 ? 1 : -1) * 0.9;
      return [[3.6, 2.1, z], [3 + d, 0.05, zz], Math.min(0.27 * d + 1.1, 6.2), k];
    }));
  },
};
