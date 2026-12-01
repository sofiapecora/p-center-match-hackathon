/* ================= 3D view: a small self-contained renderer (no libraries, works offline) =================
   World: x along the hall length, y up, z across the hall. Metres. Same fit results as the 2D plan. */
const G3 = (() => {
const cv = document.getElementById("view3d");
if (!cv || !cv.getContext) return {sync(){}, show(){}, go(){}, toggleAuto(){}, isAuto(){ return false; }, active:false};
const ctx = cv.getContext("2d");
const tipEl = document.getElementById("tip3");
const RM = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const FOV = 40*Math.PI/180, NEAR = 0.3;
let W = 0, H = 0, dpr = 1, pal = null;
const cam = {yaw:-0.62, pitch:0.5, dist:100, t:[22,1,15]};
let camAnim = null, auto = !RM, running = false, last = 0, time = 0, hover = null, pinned = null, hitsTop = [], hitsFloor = [], drag = null, firstFit = true;
const items = new Map(), hs = [];

/* ---------- small maths ---------- */
const sub = (a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]], dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = a => { const l = Math.hypot(a[0],a[1],a[2]) || 1; return [a[0]/l,a[1]/l,a[2]/l]; };
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const hex = h => typeof h !== "string" ? h : [parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
const mix = (a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const rgba = (c,a)=>`rgba(${c[0]|0},${c[1]|0},${c[2]|0},${a})`;
const easeOut = t => 1-Math.pow(1-t,3), easeIO = t => t<.5 ? 4*t*t*t : 1-Math.pow(-2*t+2,3)/2;
const LD = norm([-0.42,0.85,-0.30]), SX = 0.49, SZ = 0.35;

function readPal(){
  const px = (css, prop) => { const e = document.createElement("div"); e.style.cssText = "position:absolute;visibility:hidden;"+prop+":"+css; document.body.appendChild(e); const v = getComputedStyle(e)[prop === "color" ? "color" : "backgroundColor"]; e.remove(); const m = v.match(/[\d.]+/g) || [128,128,128]; const n = m.slice(0,3).map(Number); return /^color\(/.test(v) && n.every(x=>x<=1) ? n.map(x=>x*255) : n; };
  pal = {bg: px("var(--bg)","background-color"), floor: px("var(--floor)","background-color"), ink: px("var(--ink)","color"), mute: px("var(--mute)","color"), rule: px("var(--rule)","background-color"), wi: px("var(--wi)","color"), mi: px("var(--mi)","color"), ns: px("var(--ns)","color")};
  pal.dark = (pal.bg[0]+pal.bg[1]+pal.bg[2])/3 < 110;
}

/* ---------- geometry builder ---------- */
function hull(pts){ pts = pts.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]); const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]); const lo=[]; for (const p of pts){ while (lo.length>=2 && cr(lo[lo.length-2],lo[lo.length-1],p)<=0) lo.pop(); lo.push(p); } const up=[]; for (let i=pts.length-1;i>=0;i--){ const p=pts[i]; while (up.length>=2 && cr(up[up.length-2],up[up.length-1],p)<=0) up.pop(); up.push(p); } up.pop(); lo.pop(); return lo.concat(up); }
function normalOf(p){ const u=sub(p[1],p[0]), v=sub(p[2],p[0]); return norm(cross(u,v)); }
function centroid(p){ let x=0,y=0,z=0; for (const q of p){ x+=q[0]; y+=q[1]; z+=q[2]; } const n=p.length; return [x/n,y/n,z/n]; }

function makeB(rot, s, alpha, key){
  const out = []; let top = 0;
  const P = (x,y,z) => rot ? [z,y*s,x] : [x,y*s,z];
  const NV = (x,y,z) => rot ? [z,y,x] : [x,y,z];
  function add(pts, col, o = {}){
    const f = {p:pts, col:hex(col), a:(o.a ?? 1)*alpha, layer:o.layer ?? 2, ord:o.ord ?? 0, cull:!!o.cull, flat:!!o.flat, emit:!!o.emit, key:o.nokey ? null : key, stroke:o.stroke, c:centroid(pts)};
    if (o.n) f.n = norm(o.n);
    else if (o.ref){ let n = normalOf(pts); if (dot(n, sub(f.c, o.ref)) < 0) n = [-n[0],-n[1],-n[2]]; f.n = n; }
    else f.n = normalOf(pts);
    out.push(f); return f;
  }
  function shadow(base, h){ if (h < 0.05) return; const pts = base.map(p=>[p[0],p[1]]).concat(base.map(p=>[p[0]+SX*h,p[1]+SZ*h])); add(hull(pts).map(p=>[p[0],0.012,p[1]]), [0,0,0], {layer:1, ord:1.5, flat:true, a:0.17, nokey:true}); }
  const B = {out, key,
    get top(){ return top; },
    P,
    box(x,y,z,dx,dy,dz,col,o = {}){
      const x1=x+dx, y1=y+dy, z1=z+dz, ref = P(x+dx/2,y+dy/2,z+dz/2), V = P, oo = {...o, cull:true, ref};
      add([V(x,y1,z),V(x1,y1,z),V(x1,y1,z1),V(x,y1,z1)], col, oo);
      add([V(x,y,z),V(x1,y,z),V(x1,y1,z),V(x,y1,z)], col, oo);
      add([V(x,y,z1),V(x1,y,z1),V(x1,y1,z1),V(x,y1,z1)], col, oo);
      add([V(x,y,z),V(x,y,z1),V(x,y1,z1),V(x,y1,z)], col, oo);
      add([V(x1,y,z),V(x1,y,z1),V(x1,y1,z1),V(x1,y1,z)], col, oo);
      if (y > 0.02) add([V(x,y,z),V(x1,y,z),V(x1,y,z1),V(x,y,z1)], col, oo);
      top = Math.max(top, y+dy);
      if (o.sh !== false && y < 0.02) shadow([V(x,0,z),V(x1,0,z),V(x1,0,z1),V(x,0,z1)].map(p=>[p[0],p[2]]), dy*s);
    },
    prism(cx,cz,y,h,r,n,col,o = {}){
      const ref = P(cx,y+h/2,cz), ring = a => { const q=[]; for (let i=0;i<n;i++){ const t=i/n*Math.PI*2+(o.rot0||0); q.push([cx+r*Math.cos(t), a, cz+r*Math.sin(t)]); } return q; };
      const b = ring(y), t = ring(y+h), oo = {...o, cull:true, ref};
      for (let i=0;i<n;i++){ const j=(i+1)%n; add([P(...b[i]),P(...b[j]),P(...t[j]),P(...t[i])], col, oo); }
      add(t.map(q=>P(...q)), col, oo);
      top = Math.max(top, y+h);
      if (o.sh !== false && y < 0.02) shadow(b.map(q=>{ const p=P(...q); return [p[0],p[2]]; }), h*s);
    },
    cone(cx,cz,y,r,h,n,col,o = {}){
      const ref = P(cx,y+h/3,cz), apex = P(cx,y+h,cz), b = []; for (let i=0;i<n;i++){ const t=i/n*Math.PI*2; b.push(P(cx+r*Math.cos(t),y,cz+r*Math.sin(t))); }
      for (let i=0;i<n;i++) add([b[i],b[(i+1)%n],apex], col, {...o, cull:true, ref});
      top = Math.max(top, y+h);
      if (o.sh !== false && y < 0.02) shadow(b.map(p=>[p[0],p[2]]), h*s);
    },
    /* flat round face, normal given in local axes, e.g. [-1,0,0] */
    disc(cx,cy,cz,r,n,col,nl,o = {}){
      const pts = []; for (let i=0;i<n;i++){ const t=i/n*Math.PI*2; pts.push(Math.abs(nl[0])>.5 ? P(cx,cy+r*Math.sin(t),cz+r*Math.cos(t)) : P(cx+r*Math.cos(t),cy,cz+r*Math.sin(t))); }
      add(pts, col, {...o, cull:true, n:NV(...nl)});
    },
    quad(pts, col, o = {}){ add(pts.map(q=>P(...q)), col, o); },
    decal(pts2, y, col, o = {}){ add(pts2.map(q=>P(q[0],y,q[1])), col, {layer:1, flat:true, nokey:true, ord:1.2, ...o}); },
    rect(x,z,dx,dz,y,col,o = {}){ B.decal([[x,z],[x+dx,z],[x+dx,z+dz],[x,z+dz]], y, col, o); },
    disk(cx,cz,r,y,col,o = {}){ const q=[]; for (let i=0;i<24;i++){ const t=i/24*Math.PI*2; q.push([cx+r*Math.cos(t),cz+r*Math.sin(t)]); } B.decal(q, y, col, o); },
    sphere(cx,cy,cz,r,col,o = {}){ out.push({sph:true, c:P(cx,cy,cz), r:r*s, col:hex(col), a:(o.a ?? 1)*alpha, key:o.nokey ? null : key, layer:2}); top = Math.max(top, cy+r); },
    line(pts,col,w,o = {}){ out.push({line:true, p:pts.map(q=>P(...q)), col:hex(col), lw:w, dash:o.dash, a:(o.a ?? 1)*alpha, layer:o.layer ?? 3, ord:o.ord ?? 2, key:null}); },
    text(x,y,z,txt,col,o = {}){ out.push({txt, p:P(x,y,z), col:hex(col), a:(o.a ?? 1)*alpha, size:o.size || 12, layer:4, pill:o.pill, key:null}); },
    person(x,z,shirt,o = {}){
      B.box(x-.11,0,z-.08,.09,.82,.16,[48,54,72],{sh:false}); B.box(x+.02,0,z-.08,.09,.82,.16,[48,54,72],{sh:false});
      B.box(x-.17,.82,z-.1,.34,.6,.2,shirt,{sh:false}); B.box(x-.23,.86,z-.06,.06,.5,.12,shirt,{sh:false}); B.box(x+.17,.86,z-.06,.06,.5,.12,shirt,{sh:false});
      B.sphere(x,1.62,z,.11,"#e8b48a");
      shadow([P(x-.2,0,z-.12),P(x+.2,0,z-.12),P(x+.2,0,z+.12),P(x-.2,0,z+.12)].map(p=>[p[0],p[2]]), 1.7*s);
    },
  };
  return B;
}

/* ---------- sport models (local coordinates, x along the first rect side, z along the second) ---------- */
const HV = {};  // helpers
function arcPts(p0, p1, apex, n = 28){ const pts = []; for (let i=0;i<=n;i++){ const t=i/n, y = p0[1]+(p1[1]-p0[1])*t + 4*(apex-(p0[1]+p1[1])/2)*t*(1-t); pts.push([p0[0]+(p1[0]-p0[0])*t, y, p0[2]+(p1[2]-p0[2])*t]); } return pts; }
function pathAt(pts, u){ const n = pts.length-1, f = clamp(u,0,1)*n, i = Math.min(n-1, Math.floor(f)), t = f-i, a = pts[i], b = pts[i+1]; return [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t]; }

const MODEL = {
  PB(b, A, D){
    const cols=3, rows=2, cw=A/cols, rh=D/rows;
    for (let r=0;r<rows;r++) for (let c=0;c<cols;c++){
      const cx=c*cw+cw/2, cz=r*rh+rh/2;
      b.rect(cx-1.42-.9, cz-.785-.9, 2.84+1.8, 1.57+1.8, .02, [255,255,255], {a:.16, ord:1.3});
      b.box(cx-1.3,.62,cz-.7,2.6,.1,1.4,"#4a2c12");
      b.box(cx-1.05,0,cz-.5,.35,.62,1.0,"#3b230f"); b.box(cx+.7,0,cz-.5,.35,.62,1.0,"#3b230f");
      b.box(cx-1.42,.72,cz-.785,2.84,.17,.15,"#7b4a22"); b.box(cx-1.42,.72,cz+.635,2.84,.17,.15,"#7b4a22");
      b.box(cx-1.42,.72,cz-.635,.15,.17,1.27,"#7b4a22"); b.box(cx+1.27,.72,cz-.635,.15,.17,1.27,"#7b4a22");
      b.box(cx-1.27,.72,cz-.635,2.54,.12,1.27,"#1f7a4d",{sh:false});
      b.sphere(cx-.8,.865,cz,.028,"#f5f5f0"); [[.6,0,"#c0392b"],[.66,.05,"#f1c40f"],[.66,-.05,"#2563eb"],[.72,0,"#111111"],[.72,.1,"#e67e22"],[.72,-.1,"#7c3aed"]].forEach(([dx,dz,k])=>b.sphere(cx+dx,.865,cz+dz,.028,k));
      const ly = .8+1.65;
      b.box(cx-1.0,ly,cz-.17,2.0,.1,.34,"#26332b",{sh:false});
      const cone = (x0,z0,x1,z1,xa,za,xb,zb) => b.quad([[cx+x0,ly,cz+z0],[cx+x1,ly,cz+z1],[cx+xb,.84,cz+zb],[cx+xa,.84,cz+za]], "#ffe7a0", {a:.07, emit:true, flat:true, nokey:true});
      cone(-1,-.17,1,-.17,-1.27,-.635,1.27,-.635); cone(-1,.17,1,.17,-1.27,.635,1.27,.635);
      if (c === 0 && r === 0) b.person(cx-2.6, cz+.2, "#3b82f6");
      if (c === 2 && r === 1) b.person(cx+2.5, cz-.6, "#ef4444");
    }
  },
  MG(b, A, D){
    const cw=A/3, rh=D/6, LW=6.25, LB=.9;
    for (let i=0;i<18;i++){
      const c=i%3, r=Math.floor(i/3), lx=c*cw+(cw-LW)/2, lz=r*rh+(rh-LB)/2;
      b.box(lx,0,lz,LW,.07,LB,"#2fa05a",{sh:false});
      b.box(lx-.05,0,lz-.06,LW+.1,.16,.06,"#f1f5f9",{sh:false}); b.box(lx-.05,0,lz+LB,LW+.1,.16,.06,"#f1f5f9",{sh:false}); b.box(lx+LW,0,lz,.06,.16,LB,"#f1f5f9",{sh:false}); b.box(lx-.05,0,lz,.06,.16,LB,"#f1f5f9",{sh:false});
      b.box(lx+.2,.07,lz+.2,.5,.012,.5,"#1b1b1b",{sh:false});
      b.prism(lx+LW-.4,lz+LB/2,.07,.01,.07,10,"#050505",{sh:false});
      b.prism(lx+LW-.4,lz+LB/2,.07,.5,.008,5,"#e5e7eb",{sh:false});
      b.quad([[lx+LW-.4,.57,lz+LB/2],[lx+LW-.4,.43,lz+LB/2],[lx+LW-.7,.5,lz+LB/2]], "#e11d48", {});
      const m = i % 4, ox = lx+2.8, oz = lz+LB/2;
      if (m === 0) b.box(ox-.2,.07,oz-.2,.4,.35,.4,"#ef4444",{sh:false});
      else if (m === 1) b.prism(ox,oz,.07,.45,.2,12,"#3b82f6",{sh:false});
      else if (m === 3){ b.cone(ox-.3,oz-.2,.07,.12,.3,8,"#f59e0b",{sh:false}); b.cone(ox+.3,oz+.2,.07,.12,.3,8,"#f59e0b",{sh:false}); }
      else b.box(ox-.15,.07,oz-.15,.3,.9,.3,"#f8fafc",{sh:false});
    }
    b.person(2.2, rh*3, "#16a34a"); b.person(A-3, rh*1.5, "#f59e0b");
  },
  BO(b, A, D){
    const n = Math.round(A/4);
    for (let i=0;i<n;i++){ b.rect(i*4+.05,.05,3.9,D-.1,.02,[205,178,132],{a:.95, ord:1.3, nokey:true}); b.rect(i*4+.05,D*.12,3.9,.05,.025,[255,255,255],{a:.35, ord:1.7}); }
    for (let i=0;i<=n;i++) b.box(i*4-.04,0,0,.08,.17,D,"#8d6e63",{sh:false});
    b.box(0,0,-.08,A,.17,.08,"#8d6e63",{sh:false}); b.box(0,0,D,A,.17,.08,"#8d6e63",{sh:false});
    for (let i=0;i<n;i++){ const cx=i*4+2; b.disk(cx,1.2,.28,.025,[255,255,255],{a:.7, ord:1.7});
      const R=.052, bx=[[ -.5,10.2],[.3,11.6],[-.9,12.3],[.7,9.4],[.1,13.1]]; bx.forEach(([dx,dz],k)=>b.sphere(cx+dx,R,dz,R,k%2?"#9aa3ad":"#6b7480"));
      b.sphere(cx+.1,.025,12.2,.026,"#f97316"); }
    b.person(2, 1.4, "#0ea5e9"); b.person(10, 1.4, "#f43f5e");
  },
  AR(b, A, D, key){
    const comp = key === "AR-C", lineX = comp ? 6 : 4, tgtX = lineX+18, netX = tgtX+2.2, pitch = comp ? 1.5 : 1.25;
    const n = Math.floor((D-1.6)/pitch)+1, z0 = (D-(n-1)*pitch)/2, zi = i => z0+i*pitch;
    b.rect(lineX-.04,0,.08,D,.022,[255,255,255],{a:.9, ord:1.7}); b.rect(lineX-3,0,.05,D,.022,[255,255,255],{a:.35, ord:1.7});
    for (let i=0;i<n;i++){
      const z = zi(i);
      b.box(tgtX+.02,.9,z-.4,.1,.8,.8,"#d9b36c",{sh:true});
      b.box(tgtX+.1,0,z-.3,.05,.9,.05,"#555",{sh:false}); b.box(tgtX+.1,0,z+.25,.05,.9,.05,"#555",{sh:false});
      [["#f4f4f1",.2],["#202020",.16],["#2f6fdb",.12],["#d93b3b",.08],["#f2c230",.04]].forEach(([k,r],j)=>b.disc(tgtX+.018-j*.0015,1.3,z,r,22,k,[-1,0,0]));
    }
    b.quad([[netX,0,0],[netX,3.3,0],[netX,3.3,D],[netX,0,D]], "#8fb4da", {a:.18, nokey:true});
    [0,D/2,D].forEach(z=>b.box(netX-.03,0,z-.03,.06,3.3,.06,"#6b7280",{sh:false}));
    [1,Math.floor(n/2),n-2].forEach((i,k)=>{ const z=zi(i); b.person(lineX-.55, z, ["#ea580c","#2563eb","#16a34a"][k]);
      b.line([[lineX+.3,1.05,z+.28],[lineX+.38,1.25,z+.28],[lineX+.44,1.45,z+.28],[lineX+.38,1.65,z+.28],[lineX+.3,1.85,z+.28]], "#3a2a1a", 2.2, {a:1}); b.line([[lineX+.3,1.05,z+.28],[lineX-.1,1.45,z+.1],[lineX+.3,1.85,z+.28]], "#e5e7eb", .8, {a:.8}); });
    HV.AR = {lineX, tgtX, zi, n, lanes:[1,Math.floor(n/2),n-2]};
  },
  CA(b, A, D, key){
    const dist = key === "CA-D";
    if (!dist){
      for (let i=0;i<4;i++){ const z = D/2+(i-1.5)*4.0;
        b.box(2,0,z-.7,1.4,.14,1.4,"#2d6a8f"); b.person(2.6,z,["#0e7490","#be185d","#4d7c0f","#b45309"][i]);
        [8,13.5,19].forEach((d,k)=>{ const zz = z+((i+k)%2?1:-1)*.9; b.disk(3+d,zz,.5,.022,[14,116,144],{a:.95, ord:1.6, nokey:true}); b.disk(3+d,zz,.38,.024,[238,243,248],{a:1, ord:1.65, nokey:true}); b.disk(3+d,zz,.12,.026,[220,38,38],{a:1, ord:1.7, nokey:true}); }); }
      b.rect(2,0,.05,D,.022,[255,255,255],{a:.6, ord:1.7});
    } else {
      b.box(2,0,D/2-.8,1.6,.14,1.6,"#2d6a8f"); b.person(2.8,D/2,"#0e7490");
      b.rect(3,D/2-.03,36,.06,.022,[255,255,255],{a:.8, ord:1.7});
      for (let m=10;m<=A-4;m+=5) b.rect(3+m-.03,D/2-.35,.06,.7,.022,[255,255,255],{a:.8, ord:1.7});
      [10,20,30].forEach(m=>b.text(3+m,.03,D/2+1.1,m+" m","#0e7490",{size:11}));
    }
    HV.CA = {dist};
  },
  FD(b, A, D){
    b.rect(.4,.4,A-.8,D-.8,.02,[84,160,120],{a:.9, ord:1.3, nokey:true});
    const ln = [[.4,.4,A-.8,.08],[.4,D-.48,A-.8,.08],[.4,.4,.08,D-.8],[A-.48,.4,.08,D-.8],[6.4,.4,.08,D-.8],[A-6.48,.4,.08,D-.8]];
    ln.forEach(([x,z,dx,dz])=>b.rect(x,z,dx,dz,.025,[255,255,255],{a:.85, ord:1.7}));
    [[.4,.4],[.4,D-.4],[A-.4,.4],[A-.4,D-.4],[6.4,.4],[6.4,D-.4],[A-6.4,.4],[A-6.4,D-.4]].forEach(([x,z])=>b.cone(x,z,0,.13,.32,8,"#f97316"));
    const P1=[[3,5],[4.5,13],[9,7],[12,15],[15,9]], P2=[[A-3,6],[A-5,14],[A-9,8],[A-12,15],[A-14,10]];
    P1.forEach(([x,z])=>b.person(x,z,"#7c3aed")); P2.forEach(([x,z])=>b.person(x,z,"#f59e0b"));
    HV.FD = {from:[15,1.5,9.5], to:[A-12.5,1.4,11.2]};
  },
  SH(b, A, D){
    const n=10, pitch=1.0, fx=4, tx=fx+10, z0=(D-(n-1)*pitch)/2, zi=i=>z0+i*pitch;
    b.rect(fx-.04,.6,.08,D-1.2,.022,[255,255,255],{a:.9, ord:1.7});
    for (let i=0;i<=n;i++){ const z = z0-.5+i*pitch; b.box(fx-1.4,0,z-.015,1.4,1.05,.03,"#9aa3af",{sh:false}); }
    for (let i=0;i<n;i++){ const z=zi(i);
      b.rect(fx,z-.005,10,.01,.022,[255,255,255],{a:.25, ord:1.6});
      b.box(fx-.55,.93,z-.4,.5,.04,.8,"#b8905a",{sh:false});
      b.box(tx,.9,z-.14,.03,.34,.28,"#f4f4f1",{sh:false}); b.disc(tx-.002,1.07,z,.09,18,"#111",[-1,0,0]); b.disc(tx-.003,1.07,z,.045,14,"#f4f4f1",[-1,0,0]);
    }
    b.box(tx+.3,0,.5,.45,2.0,D-1.0,"#4b5563",{sh:true});
    [1,4,7].forEach((i,k)=>{ const z=zi(i); b.person(fx-.95,z,["#be123c","#0f766e","#6d28d9"][k]); b.box(fx-.75,1.28,z-.025,1.15,.05,.05,"#1f2937",{sh:false}); });
    HV.SH = {fx, tx, zi, lanes:[1,4,7]};
  },
};

/* dynamic parts: arcs, moving dots, windmills. They depend on the roof height, so they are rebuilt every frame. */
function dyn(it, b, roofY){
  const c = it.c, key = it.vkey;
  const arcs = (list, col, apex) => list.forEach(([p0,p1,ap,k]) => {
    const pts = arcPts(p0, p1, ap ?? apex); let seg = [], red = false;
    const flush = () => { if (seg.length > 1) b.line(seg, red ? [228,0,43] : col, red ? 2.2 : 1.4, {dash: red ? null : [5,4], a: red ? 1 : .85}); };
    pts.forEach((q,i) => { const r = q[1] > roofY; if (i && r !== red){ seg.push(q); flush(); seg = [q]; red = r; } else { if (!i) red = r; seg.push(q); } });
    flush();
    const d = pathAt(pts, ((time*.28 + (k||0)*.31) % 1)); b.sphere(d[0],d[1],d[2],.09, red||d[1]>roofY ? [228,0,43] : col, {nokey:true});
  });
  if (c === "AR"){ const h = HV.AR; arcs(h.lanes.map((i,k)=>[[h.lineX+.4,1.5,h.zi(i)],[h.tgtX-.004,1.3,h.zi(i)],2.7,k]), hex("#d9480f")); }
  if (c === "CA"){ const dist = key === "CA-D";
    if (dist) arcs([[[3.6,2.3,it.b/2],[3+34,.05,it.b/2],Math.min(9.4,.275*34+1),0]], hex("#0e7490"));
    else [[0,13.5],[1,19],[2,8],[3,13.5]].forEach(([i,d],k) => { const z = it.b/2+(i-1.5)*4.0, zz = z+((i+(k%3))%2?1:-1)*.9; arcs([[[3.6,2.1,z],[3+d,.05,zz],Math.min(.27*d+1.1,6.2),k]], hex("#0e7490")); }); }
  if (c === "FD"){ const h = HV.FD, pts = arcPts(h.from, h.to, 3.6); b.line(pts, hex("#7c3aed"), 1.4, {dash:[5,4], a:.8}); const u = (time*.22)%1, d = pathAt(pts,u); b.prism(d[0],d[2],d[1],.025,.14,12,"#e9e2ff",{sh:false}); }
  if (c === "SH"){ const h = HV.SH; h.lanes.forEach((i,k) => { const z = h.zi(i), pts = [[h.fx+.45,1.3,z],[h.tx,1.07,z]]; b.line(pts, hex("#be123c"), 1.1, {dash:[4,4], a:.8}); const d = pathAt(pts, (time*.9+k*.33)%1); b.sphere(d[0],d[1],d[2],.04,hex("#be123c"),{nokey:true}); }); }
  if (c === "MG"){ const cw = it.a0/3, rh = it.b/6; for (let i=2;i<18;i+=4){ const col=i%3, row=Math.floor(i/3), lx=col*cw+(cw-6.25)/2, lz=row*rh+(rh-.9)/2, hx=lx+2.8, hz=lz+.45;
      for (let k=0;k<4;k++){ const th = time*2.2+k*Math.PI/2, dz=Math.cos(th), dy=Math.sin(th), w=.06; b.quad([[hx+.18,.85+dy*.05,hz+dz*.05],[hx+.18,.85+dy*.5,hz+dz*.5],[hx+.18,.85+dy*.5+w*dz,hz+dz*.5-w*dy],[hx+.18,.85+dy*.05+w*dz,hz+dz*.05-w*dy]], "#dc2626", {nokey:true}); } } }
}

/* ---------- layout, halls, stands (animated size) ---------- */
function syncHalls(dt){
  const zs = st.zones, k = RM ? 1 : 1-Math.exp(-dt*7);
  zs.forEach((z,i) => { const h = hs[i] ||= {L:z.L, W:z.W, roof:z.ceiling, stands:null, sk:""}; h.z = z; h.L += (z.L-h.L)*k; h.W += (z.W-h.W)*k; h.roof += (z.ceiling-h.roof)*k; if (Math.abs(h.L-z.L)<.005) h.L=z.L; if (Math.abs(h.W-z.W)<.005) h.W=z.W; if (Math.abs(h.roof-z.ceiling)<.005) h.roof=z.ceiling; });
  hs.length = zs.length;
  let zc = 0; const maxL = Math.max(...hs.map(h=>h.L));
  hs.forEach(h => { const sb = h.z.stand_sides>=1 ? 3 : 0, sa = h.z.stand_sides>=2 ? 3 : 0; h.x0 = (maxL-h.L)/2; h.zS = zc; h.zF = zc+sb; h.zE = h.zF+h.W+sa; zc = h.zE+7; h.sb = sb; h.sa = sa; });
  scene.maxL = maxL; scene.depth = zc-7;
}
const scene = {maxL:44, depth:60};

function buildHallStatic(h){
  const key = [h.L.toFixed(2),h.W.toFixed(2),h.z.stand_sides,h.z.stands].join("|"); if (h.sk === key) return;
  h.sk = key; const b = makeB(false,1,1,null); const F = [];
  const x0 = h.x0, zf = h.zF;
  b.rect(x0,zf,h.L,h.W,.0,pal.floor,{layer:0.5, ord:0.5, a:1, flat:true});
  for (let z=zf+.8; z<zf+h.W; z+=.8) b.line([[x0,.005,z],[x0+h.L,.005,z]], pal.ink, .5, {layer:1, ord:.6, a:pal.dark?.07:.06});
  b.line([[x0,.01,zf],[x0+h.L,.01,zf],[x0+h.L,.01,zf+h.W],[x0,.01,zf+h.W],[x0,.01,zf]], pal.ink, 2, {layer:1, ord:.7, a:.9});
  const seats = (/([\d,]+)\s*seats/.exec(h.z.stands||"")||[])[1];
  const stand = (dir, zEdge) => {
    const T=6, td=.5, seg=6;
    for (let k=0;k<T;k++){ const hh=.45*(k+1), za = dir<0 ? zEdge-td*(k+1) : zEdge+td*k;
      for (let x=0; x<h.L; x+=seg){ const dx=Math.min(seg,h.L-x);
        b.box(x0+x,0,za,dx,hh,td,k%2?"#8e97a6":"#99a2b0",{sh:false}); b.box(x0+x,hh,za+(dir<0?.06:.02),dx,.045,td-.08,"#2f5f9e",{sh:false}); } }
    b.box(x0,0,dir<0 ? zEdge-3.1 : zEdge+3,h.L,3.1,.1,"#7b8494",{sh:false});
  };
  if (h.sb) stand(-1, zf); if (h.sa) stand(1, zf+h.W);
  h.static = b.out;
}

/* ---------- pieces ---------- */
function pieceFaces(it, s, alpha){
  const [na, nb] = it.v.rect_m, b = makeB(it.rot, s, alpha, it.key);
  MODEL[it.c](b, na, nb, it.vkey);
  b.out.push(...footprint(b, na, nb, it));
  it.top = b.top;
  return b.out;
}
function footprint(b, na, nb, it){
  const col = hex(COL[it.c]), pts = [b.P(0,.025,0),b.P(na,.025,0),b.P(na,.025,nb),b.P(0,.025,nb)];
  return [{p:pts, col, a:.13, layer:1, ord:1.1, flat:true, key:it.key, pick:true, stroke:{col, lw:1.6, dash:[7,5]}, c:centroid(pts), n:[0,1,0]}];
}
function stepAnim(dt){
  const k = RM ? 1 : 1-Math.exp(-dt*9);
  for (const [key,it] of items){
    const sp = RM ? 1 : dt/(it.target ? .55 : .35); it.a = clamp(it.a + (it.target ? sp : -sp), 0, 1);
    it.cur.x += (it.tx-it.cur.x)*k; it.cur.y += (it.ty-it.cur.y)*k; if (Math.abs(it.tx-it.cur.x)<.003) it.cur.x = it.tx; if (Math.abs(it.ty-it.cur.y)<.003) it.cur.y = it.ty;
    if (!it.target && it.a <= 0){ items.delete(key); if (pinned === key) pinned = null; if (hover === key) hover = null; }
  }
}
function sync(plan){
  const want = new Set();
  plan.halls.forEach((h,hi) => {
    [...h.fixed.map(p=>({...p,fixed:true})), ...h.slots[st.slot].map(p=>({...p,fixed:false}))].forEach(p => {
      const key = hi+":"+p.c, v = variant(p.c), [na,nb] = v.rect_m, rot = na !== nb && !(p.l === na && p.w === nb), as = assess(p.c, h.z);
      let it = items.get(key); if (!it){ it = {key, c:p.c, hi, a:0, cur:{x:p.x,y:p.y}, cache:null, ck:""}; items.set(key,it); }
      Object.assign(it, {tx:p.x, ty:p.y, l:p.l, w:p.w, rot, vkey:v.key, v, a0:na, b:nb, fixed:p.fixed, ghost:p.fixed && st.perm === "unknown", verdict:as.verdict, notes:as.notes, checks:as.checks, zone:h.z, target:1});
      want.add(key);
    });
  });
  for (const [k,it] of items) if (!want.has(k)) it.target = 0;
}

/* ---------- camera ---------- */
let E=[0,0,0], Fw=[0,0,-1], Rt=[1,0,0], Up=[0,1,0], FL=1;
function setupCam(){ const cp = Math.cos(cam.pitch); E = [cam.t[0]+cam.dist*cp*Math.sin(cam.yaw), cam.t[1]+cam.dist*Math.sin(cam.pitch), cam.t[2]+cam.dist*cp*Math.cos(cam.yaw)]; Fw = norm(sub(cam.t,E)); Rt = norm(cross(Fw,[0,1,0])); Up = cross(Rt,Fw); FL = (H/2)/Math.tan(FOV/2); }
const toView = (p,dx,dz) => { const x=p[0]+dx-E[0], y=p[1]-E[1], z=p[2]+dz-E[2]; return [x*Rt[0]+y*Rt[1]+z*Rt[2], x*Up[0]+y*Up[1]+z*Up[2], x*Fw[0]+y*Fw[1]+z*Fw[2]]; };
const scr = v => [W/2+v[0]/v[2]*FL, H/2-v[1]/v[2]*FL];
function clipPoly(v){ const o=[]; for (let i=0;i<v.length;i++){ const a=v[i], b=v[(i+1)%v.length], ia=a[2]>=NEAR, ib=b[2]>=NEAR; if (ia) o.push(a); if (ia !== ib){ const t=(NEAR-a[2])/(b[2]-a[2]); o.push([a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, NEAR]); } } return o; }
function fitDist(pitch){ const tv = Math.tan(FOV/2), th = tv*(W/H), R = Math.hypot(scene.maxL, scene.depth)/2; return clamp(R*1.0/Math.min(tv,th)*(pitch > 1 ? .8 : .92), 20, 400); }
function preset(name){
  syncHalls(0); const hx = i => hs[i] || hs[0];
  const mid = [scene.maxL/2, 1, scene.depth/2];
  if (name === "overview") return {yaw:-0.5, pitch:0.8, dist:fitDist(.8)*1.18, t:[mid[0],0,mid[2]]};
  if (name === "top"){ const tv = Math.tan(FOV/2), th = tv*(W/H); return {yaw:0, pitch:1.5, dist:Math.max(scene.depth/(2*tv), scene.maxL/(2*th))*1.12, t:[scene.maxL/2,0,scene.depth/2]}; }
  if (/^in/.test(name)){ const h = hx(+name.slice(2)), tx = h.x0+h.L*.62, ex = h.x0+1.4; return {yaw:-Math.PI/2, pitch:.07, dist:tx-ex, t:[tx,.55,h.zF+h.W/2]}; }
  if (/^st/.test(name)){ const h = hx(+name.slice(2)); { const d = h.W/2+2.4; return {yaw:h.sb ? Math.PI : 0, pitch:Math.asin(clamp(3.9/d,0,.9)), dist:d, t:[h.x0+h.L*.5,.8,h.zF+h.W/2]}; } }
  return {...cam};
}
function go(name){
  const to = preset(name); auto = false; syncAutoBtn();
  if (RM){ Object.assign(cam, to); return; }
  let dy = to.yaw-cam.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  camAnim = {f:{yaw:cam.yaw, pitch:cam.pitch, dist:cam.dist, t:cam.t.slice()}, to:{...to, yaw:cam.yaw+dy}, u:0};
}
function stepCam(dt){
  if (camAnim){ camAnim.u = Math.min(1, camAnim.u+dt/.95); const e = easeIO(camAnim.u), f = camAnim.f, t = camAnim.to; cam.yaw = f.yaw+(t.yaw-f.yaw)*e; cam.pitch = f.pitch+(t.pitch-f.pitch)*e; cam.dist = f.dist+(t.dist-f.dist)*e; cam.t = [0,1,2].map(i=>f.t[i]+(t.t[i]-f.t[i])*e); if (camAnim.u >= 1) camAnim = null; }
  else if (auto) cam.yaw += dt*.12;
}
function syncAutoBtn(){ const b = document.getElementById("autorot"); if (b) b.setAttribute("aria-pressed", String(!!auto)); }
function toggleAuto(){ auto = !auto; camAnim = null; syncAutoBtn(); }

/* ---------- draw ---------- */
function verdictCol(v){ return v === "WI" ? pal.wi : v === "MI" ? pal.mi : pal.ns; }
function shade(f, it, hot){
  let k;
  if (f.flat || f.emit) k = 1; else { const d = dot(f.n, LD), df = Math.abs(d); k = f.cull ? .5+.62*Math.max(0,d)+.05*Math.max(0,-d) : .55+.5*df; }
  if (hot) k += .14;
  return k;
}
function draw(dt){
  const r = cv.getBoundingClientRect(); const nw = Math.max(1, Math.round(r.width)), nh = Math.max(1, Math.round(r.height)), nd = window.devicePixelRatio || 1;
  if (nw !== W || nh !== H || nd !== dpr){ W = nw; H = nh; dpr = nd; cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr); if (firstFit){ firstFit = false; Object.assign(cam, preset("overview")); } }
  if (!pal) readPal();
  ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H);
  setupCam();
  const list = [];
  const push = (f, dx, dz, it) => list.push({f, dx, dz, it});
  hs.forEach(h => {
    buildHallStatic(h); h.static.forEach(f => push(f, 0, 0, null));
    const x0=h.x0, zS=h.zS, zE=h.zE, L=h.L, Y=h.roof, b = makeB(false,1,1,null);
    // walls that face away from the camera, drawn as a faint backdrop
    [[[x0,0,zS],[x0+L,0,zS],[x0+L,Y,zS],[x0,Y,zS],[0,0,-1]],[[x0,0,zE],[x0+L,0,zE],[x0+L,Y,zE],[x0,Y,zE],[0,0,1]],[[x0,0,zS],[x0,0,zE],[x0,Y,zE],[x0,Y,zS],[-1,0,0]],[[x0+L,0,zS],[x0+L,0,zE],[x0+L,Y,zE],[x0+L,Y,zS],[1,0,0]]].forEach(w => {
      const n = w[4], c = [(w[0][0]+w[2][0])/2,(w[0][1]+w[2][1])/2,(w[0][2]+w[2][2])/2];
      if (dot(n, sub(E,c)) < 0) b.quad(w.slice(0,4), pal.ink, {layer:0, a:pal.dark?.10:.06, flat:true, nokey:true, stroke:{col:pal.ink, lw:1, a:.25}});
    });
    const fr = [[x0,Y,zS],[x0+L,Y,zS],[x0+L,Y,zE],[x0,Y,zE],[x0,Y,zS]];
    b.line(fr, pal.ink, 1.6, {a:.7}); [[x0,zS],[x0+L,zS],[x0+L,zE],[x0,zE]].forEach(([x,z])=>b.line([[x,0,z],[x,Y,z]], pal.ink, 1, {a:.35}));
    for (let x=x0+6; x<x0+L-1; x+=6) b.line([[x,Y,zS],[x,Y,zE]], pal.ink, .7, {a:.2});
    if (cam.pitch < 1.1) for (const zr of [zS+(zE-zS)*.25, zS+(zE-zS)*.5, zS+(zE-zS)*.75]) for (let x=x0+4; x<x0+L-2; x+=6) b.box(x,Y-.35,zr-.15,1.6,.1,.3,[250,244,214],{emit:true, sh:false, nokey:true});
    b.line([[x0-1.6,0,h.zF],[x0-1.6,Y,h.zF]], pal.ink, 2, {a:.9}); b.line([[x0-2.1,Y,h.zF],[x0-1.1,Y,h.zF]], pal.ink, 2, {a:.9}); b.line([[x0-2.1,0,h.zF],[x0-1.1,0,h.zF]], pal.ink, 2, {a:.9});
    b.text(x0-1.6,Y/2,h.zF,`${h.z.name} · ceiling ${(+h.roof).toFixed(1)} m`,pal.ink,{size:12, pill:1});
    b.text(x0+L/2,.05,zE+.9,`${(+h.L).toFixed(h.L%1?1:0)} m`,pal.mute,{size:12}); b.text(x0+L+1.6,.05,h.zF+h.W/2,`${(+h.W).toFixed(h.W%1?1:0)} m`,pal.mute,{size:12});
    b.out.forEach(f => push(f,0,0,null));
  });
  // shared support block between halls
  if (hs.length > 1) for (let i=0;i<hs.length-1;i++){ const a = hs[i], c = hs[i+1], z0 = a.zE+.6, z1 = c.zS-.6, b = makeB(false,1,1,null); b.rect(scene.maxL*.12, z0, scene.maxL*.76, z1-z0, .01, pal.rule, {a:.5, ord:.9, layer:1}); b.text(scene.maxL/2,.1,(z0+z1)/2,"Shared foyer, toilets, café (not modelled)",pal.mute,{size:12}); b.out.forEach(f=>push(f,0,0,null)); }
  // pieces
  const pieceTop = [];
  for (const it of items.values()){
    const h = hs[it.hi]; if (!h) continue;
    const s = RM ? 1 : easeOut(it.a), alpha = clamp(it.a*1.7,0,1)*(it.ghost ? .74 : 1), ck = [it.c,it.vkey,it.rot].join("|");
    let faces;
    if (it.a >= 1){ if (!it.cache || it.ck !== ck){ it.cache = pieceFaces(it,1,1); it.ck = ck; it.cacheTop = it.top; } faces = it.cache; it.top = it.cacheTop; }
    else { it.ck = ""; it.cache = null; faces = pieceFaces(it, Math.max(s,.02), 1); }
    const dx = h.x0+it.cur.x, dz = h.zF+it.cur.y, bd = makeB(it.rot, 1, 1, it.key); dyn(it, bd, h.roof);
    faces.forEach(f => push(f, dx, dz, it)); bd.out.forEach(f => push(f, dx, dz, it));
    it.dx = dx; it.dz = dz; it.alpha = alpha; it.s = s;
    // requirement markers from the record gates
    markers(it, h, dx, dz, alpha).forEach(f => push(f, dx, dz, it));
  }
  // project
  const L0=[], L1=[], L2=[], L3=[], L4=[], Lg=[];
  for (const e of list){
    const f = e.f, it = e.it, dx = e.dx, dz = e.dz, am = it ? it.alpha : 1;
    if (f.sph){ const v = toView(f.c,dx,dz); if (v[2] < NEAR) continue; const q = scr(v), rr = f.r/v[2]*FL; if (rr < .5 || q[0]<-50||q[0]>W+50||q[1]<-50||q[1]>H+50) continue; L2.push({k:1, dep:v[0]*v[0]+v[1]*v[1]+v[2]*v[2], sph:true, q, rr, f, am, hot: hover===f.key}); continue; }
    if (f.txt){ const v = toView(f.p,dx,dz); if (v[2] < NEAR) continue; L4.push({q:scr(v), f, am, dep:v[2]}); continue; }
    if (f.line){ const v = f.p.map(p=>toView(p,dx,dz)); (f.layer <= 1 ? Lg : L3).push({v, f, am}); continue; }
    if (f.cull){ const c = [f.c[0]+dx, f.c[1], f.c[2]+dz]; if (dot(f.n, sub(E,c)) <= 0) continue; }
    let v = f.p.map(p=>toView(p,dx,dz)); if (v.some(q=>q[2] < NEAR)){ v = clipPoly(v); if (v.length < 3) continue; }
    const pts = v.map(scr); const rec = {pts, f, am, hot: hover===f.key};
    if (f.layer === 0){ L0.push(rec); continue; }
    if (f.layer <= 1){ L1.push(rec); continue; }
    const c = [f.c[0]+dx-E[0], f.c[1]-E[1], f.c[2]+dz-E[2]]; rec.dep = c[0]*c[0]+c[1]*c[1]+c[2]*c[2]; rec.k = shade(f, it, rec.hot); L2.push(rec);
  }
  L1.sort((a,b)=>a.f.ord-b.f.ord);
  L2.sort((a,b)=>b.dep-a.dep);
  hitsTop = []; hitsFloor = [];
  const poly = pts => { ctx.beginPath(); ctx.moveTo(pts[0][0],pts[0][1]); for (let i=1;i<pts.length;i++) ctx.lineTo(pts[i][0],pts[i][1]); ctx.closePath(); };
  for (const r of L0){ poly(r.pts); ctx.fillStyle = rgba(r.f.col, r.f.a*r.am); ctx.fill(); if (r.f.stroke){ ctx.strokeStyle = rgba(r.f.stroke.col, r.f.stroke.a); ctx.lineWidth = r.f.stroke.lw; ctx.stroke(); } }
  for (const r of L1){ const f = r.f; poly(r.pts); let a = f.a*r.am; if (f.pick && r.hot) a = .3; ctx.fillStyle = rgba(f.col, a); ctx.fill(); if (f.stroke){ ctx.setLineDash(f.stroke.dash||[]); ctx.strokeStyle = rgba(f.stroke.col, (r.hot?1:.8)*Math.min(1,r.am*1.4+.2)); ctx.lineWidth = r.hot ? 3 : f.stroke.lw; ctx.stroke(); ctx.setLineDash([]); } if (f.pick) hitsFloor.push({key:f.key, pts:r.pts}); }
  for (const l of Lg) strokeLine(l);
  const fog = dep => clamp((Math.sqrt(dep)-cam.dist*.9)/(cam.dist*1.3), 0, .42);
  for (const r of L2){
    const f = r.f, fg = fog(r.dep);
    if (r.sph){ const base = mix(f.col, pal.floor, fg), k = r.hot ? 1.15 : 1; const g = ctx.createRadialGradient(r.q[0]-r.rr*.35, r.q[1]-r.rr*.35, r.rr*.1, r.q[0], r.q[1], r.rr); g.addColorStop(0, rgba(mix(base,[255,255,255],.55),f.a*r.am)); g.addColorStop(1, rgba(mix(base,[0,0,0],.25*k),f.a*r.am)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(r.q[0], r.q[1], r.rr, 0, 7); ctx.fill(); if (f.key) hitsTop.push({key:f.key, circle:[r.q[0],r.q[1],Math.max(r.rr,3)]}); continue; }
    const base = f.emit ? f.col : [f.col[0]*r.k, f.col[1]*r.k, f.col[2]*r.k].map(x=>clamp(x,0,255)), col = mix(base, pal.floor, fg);
    poly(r.pts); ctx.fillStyle = rgba(col, f.a*r.am); ctx.fill();
    if (f.a*r.am > .5){ ctx.strokeStyle = rgba(mix(col,[0,0,0],.35), .55*r.am); ctx.lineWidth = .6; ctx.stroke(); } else if (f.a > .5){ ctx.strokeStyle = rgba(col, .5*r.am); ctx.lineWidth = .5; ctx.stroke(); }
    if (f.key && f.a >= .5) hitsTop.push({key:f.key, pts:r.pts});
  }
  // overlay lines
  for (const l of L3) strokeLine(l);
  // labels
  ctx.textBaseline = "middle"; L4.sort((a,b)=>b.dep-a.dep);
  for (const l of L4){
    const f = l.f, size = f.size; ctx.font = `700 ${size}px Archivo, system-ui, sans-serif`;
    const tw = ctx.measureText(f.txt).width, y = l.q[1], al = f.a*l.am, x = (f.pill || f.pill2) ? clamp(l.q[0], tw/2+12, W-tw/2-12) : l.q[0];
    if (al <= .02 || x < -200 || x > W+200) continue;
    if (f.pill || f.pill2){ const pw = tw+14, ph = size+8; ctx.fillStyle = rgba(pal.bg, .9*al); ctx.beginPath(); ctx.roundRect(x-pw/2, y-ph/2, pw, ph, ph/2); ctx.fill(); ctx.strokeStyle = rgba(f.dot ? f.dot : f.col, al); ctx.lineWidth = 1.5; ctx.stroke(); if (f.dot){ ctx.fillStyle = rgba(f.dot, al); ctx.beginPath(); ctx.arc(x-pw/2+9, y, 4, 0, 7); ctx.fill(); } ctx.fillStyle = rgba(f.tcol || pal.ink, al); ctx.textAlign = "center"; ctx.fillText(f.txt, x+(f.dot?5:0), y+.5); }
    else { ctx.textAlign = "center"; ctx.lineWidth = 3.5; ctx.strokeStyle = rgba(pal.bg, .85*al); ctx.strokeText(f.txt, x, y); ctx.fillStyle = rgba(f.col, al); ctx.fillText(f.txt, x, y); }
  }
  // piece name pills
  for (const it of items.values()){
    if (it.alpha < .5 || it.dx == null) continue; const v = toView([(it.rot ? it.b : it.a0)/2, (it.top||1)+.9, (it.rot ? it.a0 : it.b)/2], it.dx, it.dz); if (v[2] < NEAR) continue;
    const q = scr(v), ttl = META.sports[it.c] || it.c, sub2 = `${it.l} × ${it.w} m`; ctx.font = "700 13px Archivo, system-ui, sans-serif"; const tw = ctx.measureText(ttl+"  "+sub2).width, pw = tw+30, ph = 24, hot = hover === it.key || pinned === it.key;
    const dcol = verdictCol(it.verdict); ctx.fillStyle = rgba(pal.bg, (hot?1:.92)*it.alpha); ctx.beginPath(); ctx.roundRect(q[0]-pw/2, q[1]-ph/2, pw, ph, 12); ctx.fill(); ctx.strokeStyle = rgba(hex(COL[it.c]), it.alpha); ctx.lineWidth = hot ? 3 : 2; ctx.setLineDash(it.ghost ? [4,3] : []); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = rgba(dcol, it.alpha); ctx.beginPath(); ctx.arc(q[0]-pw/2+11, q[1], 4.5, 0, 7); ctx.fill();
    ctx.textAlign = "left"; ctx.fillStyle = rgba(pal.ink, it.alpha); ctx.fillText(ttl, q[0]-pw/2+21, q[1]+.5); const w1 = ctx.measureText(ttl+"  ").width; ctx.font = "500 12px Archivo, system-ui, sans-serif"; ctx.fillStyle = rgba(pal.mute, it.alpha); ctx.fillText(sub2, q[0]-pw/2+21+w1, q[1]+.5);
    hitsTop.push({key:it.key, pts:[[q[0]-pw/2,q[1]-ph/2],[q[0]+pw/2,q[1]-ph/2],[q[0]+pw/2,q[1]+ph/2],[q[0]-pw/2,q[1]+ph/2]]});
  }
}

function strokeLine(l){
  const f = l.f; ctx.beginPath(); let any = false;
  for (let i=0;i<l.v.length-1;i++){ let a = l.v[i], b = l.v[i+1]; if (a[2]<NEAR && b[2]<NEAR) continue; if (a[2]<NEAR){ const t=(NEAR-a[2])/(b[2]-a[2]); a=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,NEAR]; } else if (b[2]<NEAR){ const t=(NEAR-a[2])/(b[2]-a[2]); b=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,NEAR]; } const p = scr(a), q = scr(b); ctx.moveTo(p[0],p[1]); ctx.lineTo(q[0],q[1]); any = true; }
  if (!any) return; ctx.setLineDash(f.dash||[]); ctx.strokeStyle = rgba(f.col, f.a*l.am); ctx.lineWidth = f.lw; ctx.lineCap = "round"; ctx.stroke(); ctx.setLineDash([]);
}

/* requirement markers: how tall each sport needs the room, taken from the record gates */
function markers(it, h, dx, dz, alpha){
  const out = [], b = makeB(it.rot, 1, alpha, null), nb = it.rot ? it.a0 : it.b;
  const vals = [];
  for (const id of it.v.checks){ const r = byId[id], g = r && r.gate; if (g && g.site_field === "ceiling_height_m"){ if (typeof g.value === "number") vals.push({v:g.value, strength:g.strength, id}); else vals.push({v:null, id}); } }
  const known = vals.filter(x=>x.v != null).sort((a,c)=>a.v-c.v), unknown = vals.find(x=>x.v == null);
  const px = it.a0+.7, pz = 0, col = hex(COL[it.c]); // local corner
  if (known.length){
    const top = known[known.length-1].v;
    b.line([[px,0,pz],[px,top,pz]], col, 1.6, {a:1, dash:[4,3]});
    known.forEach(k => { const bad = k.v > h.roof+.001, kc = bad ? [228,0,43] : col; b.line([[px-.3,k.v,pz],[px+.3,k.v,pz]], kc, 2.4, {a:1}); if (bad || hover === it.key || pinned === it.key) b.out.push({txt:`${k.strength === "hard" ? "needs" : "better with"} ${k.v} m${bad ? ", hall has "+(+h.roof).toFixed(1) : ""}`, p:b.P(px+.5,k.v,pz), col:kc, a:alpha, size:11, layer:4, pill:1, dot:null, key:null}); });
  } else if (unknown && (hover === it.key || pinned === it.key)) b.out.push({txt:"ceiling need not published", p:b.P(px+.4,2.2,pz), col:pal.mi, a:alpha, size:11, layer:4, pill:1, key:null});
  out.push(...b.out); return out;
}

/* ---------- interaction ---------- */
function inPoly(x,y,p){ let c=false; for (let i=0,j=p.length-1;i<p.length;j=i++){ if (((p[i][1]>y) !== (p[j][1]>y)) && (x < (p[j][0]-p[i][0])*(y-p[i][1])/(p[j][1]-p[i][1])+p[i][0])) c = !c; } return c; }
function pick(x,y){ for (let i=hitsTop.length-1;i>=0;i--){ const h = hitsTop[i]; if (h.circle ? Math.hypot(x-h.circle[0],y-h.circle[1]) <= h.circle[2] : inPoly(x,y,h.pts)) return h.key; } for (let i=hitsFloor.length-1;i>=0;i--) if (inPoly(x,y,hitsFloor[i].pts)) return hitsFloor[i].key; return null; }
function tipHtml(it, pinnedNow){
  const v = it.v, fed = META.feds[it.c];
  const note = (it.notes && it.notes[0]) || (() => { const t = it.checks.find(t=>t.res !== "pass"); return t ? (t.res === "unknown" ? `${t.id}: need not published or site value unknown` : `${t.id}: needs ${t.need}, site has ${t.site}`) : "Every requirement checked here passes at these values."; })();
  return `<b>${esc(META.sports[it.c])}</b> · ${esc(v.name)}<br>${it.l} × ${it.w} m${v.derived ? " *" : ""} · <span class="c-${it.verdict}"><b>${LABEL[it.verdict]}</b></span>${it.ghost ? "<br><span class='note'>Fixed installation: only if the owner allows it</span>" : ""}<br><span class="note">${esc(note)}</span>${pinnedNow ? `<br><button class="link" data-f="${it.c}">Show all reasons and who to ask</button>` : ""}`;
}
function showTip(key, pinnedNow, ev){
  const it = items.get(key); if (!it){ tipEl.hidden = true; return; }
  tipEl.innerHTML = tipHtml(it, pinnedNow); tipEl.hidden = false; tipEl.style.pointerEvents = pinnedNow ? "auto" : "none";
}
function hideTip(){ if (!pinned) tipEl.hidden = true; else showTip(pinned, true); }
const ptrs = new Map();
cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, {x:e.offsetX, y:e.offsetY}); drag = {x:e.offsetX, y:e.offsetY, moved:0, pan:e.shiftKey || e.button === 2, pd:0}; if (ptrs.size === 2){ const [a,b] = [...ptrs.values()]; drag.pd = Math.hypot(a.x-b.x,a.y-b.y); } auto = false; camAnim = null; syncAutoBtn(); });
cv.addEventListener("pointermove", e => {
  const p = ptrs.get(e.pointerId);
  if (p && drag){
    const nx = e.offsetX, ny = e.offsetY;
    if (ptrs.size === 2){ p.x = nx; p.y = ny; const [a,b] = [...ptrs.values()], d = Math.hypot(a.x-b.x,a.y-b.y); if (drag.pd) cam.dist = clamp(cam.dist*drag.pd/d, 6, 400); drag.pd = d; drag.moved = 99; return; }
    const dx = nx-drag.x, dy = ny-drag.y; drag.moved += Math.abs(dx)+Math.abs(dy); drag.x = nx; drag.y = ny; p.x = nx; p.y = ny;
    if (drag.pan){ const k = cam.dist/FL; cam.t = [cam.t[0]-Rt[0]*dx*k+Up[0]*dy*k*0, cam.t[1], cam.t[2]-Rt[2]*dx*k]; const fl = norm([Fw[0],0,Fw[2]]); cam.t[0] += fl[0]*dy*k; cam.t[2] += fl[2]*dy*k; }
    else { cam.yaw -= dx*.0065; cam.pitch = clamp(cam.pitch+dy*.0055, .02, 1.52); }
    return;
  }
  if (e.pointerType === "touch") return;
  const k = pick(e.offsetX, e.offsetY); if (k !== hover){ hover = k; cv.style.cursor = k ? "pointer" : "grab"; if (k) showTip(k, false); else hideTip(); }
});
const endPtr = e => { const was = ptrs.has(e.pointerId); ptrs.delete(e.pointerId); if (!was || !drag) return; if (drag.moved < 5 && ptrs.size === 0){ const k = pick(e.offsetX, e.offsetY); pinned = k; hover = k; if (k){ st.focus = items.get(k).c; details(); showTip(k, true); } else hideTip(); } if (!ptrs.size) drag = null; };
cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", endPtr);
cv.addEventListener("pointerleave", () => { if (!drag){ hover = null; hideTip(); } });
cv.addEventListener("wheel", e => { e.preventDefault(); auto = false; syncAutoBtn(); cam.dist = clamp(cam.dist*Math.exp(e.deltaY*.0012), 6, 400); }, {passive:false});
cv.addEventListener("contextmenu", e => e.preventDefault());
cv.addEventListener("dblclick", () => go("overview"));
cv.addEventListener("keydown", e => { const k = e.key; auto = false; syncAutoBtn(); if (k === "ArrowLeft") cam.yaw += .08; else if (k === "ArrowRight") cam.yaw -= .08; else if (k === "ArrowUp") cam.pitch = clamp(cam.pitch+.06,.02,1.52); else if (k === "ArrowDown") cam.pitch = clamp(cam.pitch-.06,.02,1.52); else if (k === "+" || k === "=") cam.dist = clamp(cam.dist*.9,6,400); else if (k === "-") cam.dist = clamp(cam.dist/.9,6,400); else if (k === "0") go("overview"); else return; e.preventDefault(); });

function frame(ts){
  if (!running) return;
  const dt = Math.min(.05, ((ts-last)/1000) || .016); last = ts; time += RM ? 0 : dt;
  syncHalls(dt); stepAnim(dt); stepCam(dt); draw(dt);
  requestAnimationFrame(frame);
}
function show(on){ if (on && !running){ running = true; pal = null; last = performance.now(); requestAnimationFrame(frame); } else if (!on){ running = false; } }
if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { pal = null; });
document.addEventListener("visibilitychange", () => { if (document.hidden) running = false; });
return {sync, show, go, toggleAuto, isAuto(){ return !!auto; }, active:true, resetFit(){ firstFit = true; }, debug:{cam, items, hs}};
})();
