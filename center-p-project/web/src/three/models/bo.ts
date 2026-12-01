import type { SportModel } from "./types.ts";

/* Record size: piste 4 x 15 m. Ball sizes and people are illustrative. */
export const bo: SportModel<null> = {
  code: "BO",
  build(b, { A, D }) {
    const n = Math.round(A / 4);
    for (let i = 0; i < n; i++) {
      b.rect(i * 4 + 0.05, 0.05, 3.9, D - 0.1, 0.02, [205, 178, 132], { a: 0.95, ord: 1.3, nokey: true });
      b.rect(i * 4 + 0.05, D * 0.12, 3.9, 0.05, 0.025, [255, 255, 255], { a: 0.35, ord: 1.7 });
    }
    for (let i = 0; i <= n; i++) b.box(i * 4 - 0.04, 0, 0, 0.08, 0.17, D, "#a1887f", { sh: false });
    b.box(0, 0, -0.08, A, 0.17, 0.08, "#a1887f", { sh: false });
    b.box(0, 0, D, A, 0.17, 0.08, "#a1887f", { sh: false });
    for (let i = 0; i < n; i++) {
      const cx = i * 4 + 2, R = 0.052;
      b.disk(cx, 1.2, 0.28, 0.025, [255, 255, 255], { a: 0.7, ord: 1.7 });
      ([[-0.5, 10.2], [0.3, 11.6], [-0.9, 12.3], [0.7, 9.4], [0.1, 13.1]] as const).forEach(([dx, dz], k) => b.sphere(cx + dx, R, dz, R, k % 2 ? "#b6bec8" : "#8791a0"));
      b.sphere(cx + 0.1, 0.025, 12.2, 0.026, "#f97316");
    }
    b.person(2, 1.4, "#0ea5e9");
    b.person(10, 1.4, "#f43f5e");
    return null;
  },
};
