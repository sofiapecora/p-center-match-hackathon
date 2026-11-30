/* EXCERPT from reference/prototype.html: the deterministic engine (gate tests, verdicts, packing, suggestions).
   It depends on globals defined just above it in the prototype: REC (records), LAY (layout rules), META, byId, CODES, RANK, st (state), variant(), pair().
   Port this to TypeScript in shared/engine with the same behaviour. tests/golden/engine_scenarios.txt is the expected output. */
/* ---- step 1: test one sport variant against one hall, using record gates */
function fits(need, L, W){ const [a,b] = [...need].sort((x,y)=>y-x), [c,d] = [L,W].sort((x,y)=>y-x); return a <= c && b <= d; }
function testGate(r, z){
  const g = r.gate; if (!g) return null;
  if (g.applies_if && g.applies_if.setting && g.applies_if.setting !== z.setting) return null;
  let res;
  switch (g.site_field){
    case "ceiling_height_m": res = g.op === "threshold_unknown" ? "unknown" : (z.ceiling == null ? "unknown" : (z.ceiling >= g.value ? "pass" : "fail")); break;
    case "setting": res = z.setting === g.value ? "pass" : "fail"; break;
    case "clear_rectangle_m": res = fits(g.value, z.L, z.W) ? "pass" : "fail"; break;
    case "usable_area_m2": res = z.L*z.W >= g.value ? "pass" : "fail"; break;
    case "max_clear_length_m": res = Math.max(z.L,z.W) >= g.value ? "pass" : "fail"; break;
    case "water_access": res = z.water === true ? "pass" : z.water === false ? "fail" : "unknown"; break;
    default: return null;
  }
  const site = {ceiling_height_m: z.ceiling, setting: z.setting, clear_rectangle_m: `${z.L} × ${z.W} m`, usable_area_m2: `${Math.round(z.L*z.W)} m²`, max_clear_length_m: `${Math.max(z.L,z.W)} m`, water_access: String(z.water)}[g.site_field];
  return {id: r.id, res, strength: g.strength, field: g.site_field, need: g.op === "threshold_unknown" ? "not published" : `${g.op === "fits" ? "free " + g.value.join(" × ") + " m" : g.op + " " + g.value}`, site};
}
function assess(c, z){
  const v = variant(c), checks = [], notes = [];
  for (const id of v.checks){ const t = testGate(byId[id], z); if (t) checks.push(t); }
  let verdict = "WI";
  const hard = checks.filter(t => t.strength === "hard");
  // alternatives: area gates with an alternative_group pass if any member passes
  const groups = {};
  for (const t of checks){ const g = byId[t.id].gate.alternative_group; if (g && t.field !== "ceiling_height_m"){ (groups[g] ??= []).push(t); } }
  const grouped = new Set(Object.values(groups).flat().map(t => t.id));
  for (const t of hard) if (!grouped.has(t.id) && t.res === "fail") verdict = "NS";
  for (const g of Object.values(groups)){ const h = g.filter(t => t.strength === "hard"); if (h.length && h.every(t => t.res === "fail")) verdict = "NS"; }
  if (verdict !== "NS"){
    if (checks.some(t => (t.strength === "hard" || t.strength === "unknown") && t.res === "unknown")) verdict = "MI";
    if (checks.some(t => t.strength === "soft" && t.res === "fail")) { verdict = "MI"; notes.push("Below a recommended value (preferred, not mandatory)."); }
  }
  if (v.permanent){
    if (st.perm === "no"){ verdict = "NS"; notes.push("Needs a permanent installation, and the site does not allow one."); }
    else if (st.perm === "unknown" && verdict === "WI"){ verdict = "MI"; notes.push("Needs a permanent installation: ask the property owner whether that is allowed."); }
  }
  if (v.floor_rule === "needs_solid_floor" && /sprung/.test(z.surface) && verdict !== "NS"){ verdict = "MI"; notes.push("Glued stone dust needs a clean, solid floor; this hall has a sprung sports floor (BO-surface-002)."); }
  if (v.floor_rule === "heavy_fixed" && /sprung/.test(z.surface)) notes.push("Heavy tables on a sprung sports floor: floor load must be checked (PB-table-weight-001).");
  return {verdict, checks, notes};
}
function best(c){ let b = null; for (const z of st.zones){ const a = assess(c, z); a.zone = z; if (!b || RANK[a.verdict] < RANK[b.verdict]) b = a; } return b; }

/* ---- step 2: fit footprints into halls */
const GAP = 1;
function perms(a){ return a.length < 2 ? [a] : a.flatMap((x,i) => perms([...a.slice(0,i), ...a.slice(i+1)]).map(r => [x, ...r])); }
function pack(codes){
  /* try every hall order for the fixed installations and keep the plan that places the most sports */
  let bestP = null;
  for (const order of perms(st.zones.map((_,i)=>i))){ const p = packOnce(codes, order); if (!bestP || p.unplaced.length < bestP.unplaced.length) bestP = p; }
  return bestP;
}
function packOnce(codes, order){
  const H = st.zones.map(z => ({z, cols: [], fixed: [], slots: [[],[],[]], xEnd: 0}));
  const out = {halls: H, unplaced: []};
  const perm = codes.filter(c => variant(c).permanent).sort((a,b)=> area(b)-area(a));
  const mov = codes.filter(c => !variant(c).permanent).sort((a,b)=> area(b)-area(a));
  for (const c of perm){
    if (st.perm === "no"){ out.unplaced.push([c, "site does not allow permanent installations"]); continue; }
    let done = false;
    for (const h of order.map(i => H[i]).sort((a,b)=> b.fixed.length - a.fixed.length)){
      if (assess(c, h.z).verdict === "NS") continue;
      if (h.fixed.some(p => pair(p.c, c).relation !== "side_by_side")) continue;
      const p = placeFixed(h, variant(c).rect_m); if (p){ h.fixed.push({c, ...p}); done = true; break; }
    }
    if (!done) out.unplaced.push([c, "no hall with room next to compatible sports"]);
  }
  for (const c of mov){
    const cands = H.filter(h => assess(c, h.z).verdict !== "NS" && !h.fixed.length && fitsFree(h, variant(c).rect_m))
      .map(h => ({h, s: h.slots.findIndex(s => s.every(o => pair(o.c, c).relation === "side_by_side") && s.length === 0)}))
      .filter(x => x.s >= 0 && x.h.slots.flat().every(o => ["time_share","side_by_side"].includes(pair(o.c, c).relation)));
    cands.sort((a,b) => RANK[assess(c,a.h.z).verdict] - RANK[assess(c,b.h.z).verdict] || a.s - b.s);
    if (!cands.length){
      const why = H.some(h => h.fixed.length) && H.every(h => h.fixed.length || !fitsFree(h, variant(c).rect_m) || assess(c,h.z).verdict === "NS") ? "halls are taken by fixed installations or too small" : "too large, failed a requirement, or no compatible hall";
      out.unplaced.push([c, why]); continue;
    }
    const {h, s} = cands[0]; const [l, w] = orient(variant(c).rect_m, h.z.L - h.xEnd, h.z.W);
    h.slots[s].push({c, x: h.xEnd ? h.xEnd + GAP : (h.z.L - l)/2, y: (h.z.W - w)/2, l, w});
  }
  return out;
}
const area = c => variant(c).rect_m[0]*variant(c).rect_m[1];
function orient(r, L, W){ const [a,b] = r; return (a <= L && b <= W) ? [a,b] : [b,a]; }
function fitsFree(h, r){ const L = h.z.L - (h.xEnd ? h.xEnd + GAP : 0); return fits(r, L, h.z.W); }
function placeFixed(h, r){
  for (const col of h.cols){ for (const [l,w] of [[r[0],r[1]],[r[1],r[0]]]){ if (l <= col.w && col.y + GAP + w <= h.z.W){ const p = {x: col.x, y: col.y + GAP, l, w}; col.y += GAP + w; return p; } } }
  const x = h.xEnd ? h.xEnd + GAP : 0;
  const opts = [[r[0],r[1]],[r[1],r[0]]].filter(([l,w]) => w <= h.z.W && x + l <= h.z.L).sort((a,b)=> a[0]-b[0]);
  if (!opts.length) return null;
  const [l,w] = opts[0]; h.cols.push({x, w: l, y: w}); h.xEnd = x + l; return {x, y: 0, l, w};
}

/* ---- suggestions: try singles, pairs and triples, keep the best three (at least one combination) */
function suggestions(){
  const res = [];
  const combos = [];
  for (let i=0;i<7;i++){ combos.push([CODES[i]]); for (let j=i+1;j<7;j++){ combos.push([CODES[i],CODES[j]]); for (let k=j+1;k<7;k++) combos.push([CODES[i],CODES[j],CODES[k]]); } }
  for (const cs of combos){
    const v = cs.map(c => best(c).verdict); if (v.includes("NS")) continue;
    const p = pack(cs); if (p.unplaced.length) continue;
    let cond = 0; for (let i=0;i<cs.length;i++) for (let j=i+1;j<cs.length;j++) if (pair(cs[i],cs[j]).conditional) cond++;
    const score = v.reduce((s,x)=> s + (x === "WI" ? 3 : 1), 0) + (cs.length > 1 ? 2 : 0) - cond;
    res.push({cs, v, score, worst: v.reduce((a,b)=> RANK[a] > RANK[b] ? a : b), cond, p});
  }
  res.sort((a,b)=> b.score - a.score || a.v.filter(x=>x!=="WI").length - b.v.filter(x=>x!=="WI").length || a.cs.length - b.cs.length);
  const pick = []; for (const r of res){ if (pick.length >= 3) break; if (pick.some(p => r.cs.every(c => p.cs.includes(c)))) continue; pick.push(r); }
  if (!pick.some(p => p.cs.length > 1)){ const c = res.find(r => r.cs.length > 1); if (c) pick[pick.length-1] = c; }
  return pick;
}
function describe(r){
  const H = r.p.halls, parts = [];
  for (const h of H){ const f = h.fixed.map(x=>name(x.c)), m = h.slots.map(s=>s.map(x=>name(x.c))).filter(s=>s.length);
    if (f.length) parts.push(`${h.z.name}: ${f.join(" + ")}${f.length > 1 ? " side by side" : ""}, fixed installation`);
    if (m.length) parts.push(`${h.z.name}: ${m.flat().join(", ")}${m.length > 1 ? " on different evenings" : ""}`); }
  return parts.join(". ") + ". Shared entrance, toilets and café.";
}
const name = c => META.sports[c];

