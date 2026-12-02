// The light-cone computation, off the main thread. Traces the future null
// congruence of the event (t = 0, apex) with lightfall's adaptive sampler, then
// turns it into a mesh cut at coordinate time t = T and outside each horizon
// disk. Also answers wavefront (constant-t slice) requests from the last cone.
//
// Time axis. Lightfall integrates the full 2+1 Hamiltonian flow with t as a
// phase-space coordinate (dt/dλ = U² for p_t = −1), so every vertex carries the
// true coordinate time of the ray. This is checked against charged-blackholes'
// DOP853 cone (src/geodesics/light-cone.ts, parametrized by t itself) to ~1e-10
// in position at equal t; the 2025 U(p)² error (Euclidean-normalized speed read
// as time) does not occur here. We cut the cone at constant t rather than at
// constant λ, so the top rim is itself a wavefront.

import { majumdarPapapetrou } from "../../src/spacetime/majumdar-papapetrou.ts";
import { Event } from "../../src/spacetime/chart.ts";
import { buildCone, type ConeQuality } from "../../src/lightcone/quality.ts";
import { absorbedWithin, type LightCone } from "../../src/lightcone/light-cone.ts";

export interface Hole { mass: number; x: number; y: number }

export interface ConeRequest {
  type: "cone";
  id: number;
  holes: Hole[];
  apex: { x: number; y: number };
  T: number;
  R: number; // the drawn block of spacetime is r ≤ R, 0 ≤ t ≤ T
  level: "drag" | "settle";
}
export interface SliceRequest { type: "slice"; id: number; tau: number }
export type Request = ConeRequest | SliceRequest;

export interface ConeResult {
  type: "cone";
  id: number;
  level: "drag" | "settle";
  positions: Float32Array; // world (x, t, y)
  normals: Float32Array;
  shift: Float32Array; // ln(U(x)/U(apex)) per vertex
  index: Uint32Array;
  generators: Float32Array; // world segment pairs: some null geodesics on the cone
  rays: number;
  ms: number;
}
export interface SliceResult { type: "slice"; id: number; tau: number; pieces: Float32Array[] }

// Horizon disk radius (drawing convention: the horizon is the point r = 0 in
// these coordinates, at infinite optical distance). As lightfall: 0.3·√m.
export const horizonRadius = (m: number): number => Math.max(0.3 * Math.sqrt(Math.max(m, 0)), 0.05);

const ANGLE_FLOOR = (2 * Math.PI) / 16777216;
const QUALITY: Record<"drag" | "settle", ConeQuality> = {
  drag: { initialRays: 36, edgeTol: 0.035, maxRays: 320, samples: 220, rtol: 1e-6, atol: 1e-8, minAngle: ANGLE_FLOOR },
  settle: { initialRays: 320, edgeTol: 0.006, maxRays: 2400, samples: 500, rtol: 1e-9, atol: 1e-11, minAngle: ANGLE_FLOOR },
};

let last: { cone: LightCone; holes: Hole[]; T: number; R: number } | null = null;

function potential(holes: Hole[], x: number, y: number): number {
  let u = 1;
  for (const h of holes) u += h.mass / Math.hypot(x - h.x, y - h.y);
  return u;
}

interface V { p: [number, number, number]; n: [number, number, number] }

function lerpV(a: V, b: V, s: number): V {
  const p: [number, number, number] = [a.p[0] + s * (b.p[0] - a.p[0]), a.p[1] + s * (b.p[1] - a.p[1]), a.p[2] + s * (b.p[2] - a.p[2])];
  const n0 = a.n[0] + s * (b.n[0] - a.n[0]), n1 = a.n[1] + s * (b.n[1] - a.n[1]), n2 = a.n[2] + s * (b.n[2] - a.n[2]);
  const l = Math.hypot(n0, n1, n2) || 1;
  return { p, n: [n0 / l, n1 / l, n2 / l] };
}

// Clip a convex polygon to {f ≥ 0}; `cross(a, b)` gives the crossing parameter.
function clipPoly(poly: V[], f: (v: V) => number, cross: (a: V, b: V, fa: number, fb: number) => number): V[] {
  const out: V[] = [];
  const n = poly.length;
  for (let k = 0; k < n; k++) {
    const a = poly[k]!, b = poly[(k + 1) % n]!;
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) out.push(lerpV(a, b, cross(a, b, fa, fb)));
  }
  return out;
}

const linearCross = (_a: V, _b: V, fa: number, fb: number): number => fa / (fa - fb);

function diskCross(cx: number, cy: number, R: number) {
  return (a: V, b: V): number => {
    const ex = a.p[0] - cx, ez = a.p[2] - cy;
    const dx = b.p[0] - a.p[0], dz = b.p[2] - a.p[2];
    const A = dx * dx + dz * dz, B = 2 * (ex * dx + ez * dz), C = ex * ex + ez * ez - R * R;
    if (A === 0) return 0;
    const sq = Math.sqrt(Math.max(B * B - 4 * A * C, 0));
    const t1 = (-B - sq) / (2 * A), t2 = (-B + sq) / (2 * A);
    if (t1 >= 0 && t1 <= 1) return t1;
    if (t2 >= 0 && t2 <= 1) return t2;
    return Math.min(Math.max(t1, 0), 1);
  };
}

function buildMesh(cone: LightCone, holes: Hole[], T: number, R: number, apex: { x: number; y: number }) {
  const nT = cone.rayCount, nL = cone.sampleCount, rl = cone.rayLengths;
  const P = new Float32Array(nT * nL * 3);
  for (let i = 0; i < nT; i++) for (let j = 0; j < nL; j++) {
    const o = (i * nL + j) * 3;
    P[o] = cone.coord(i, j, 1);
    P[o + 1] = cone.coord(i, j, 0);
    P[o + 2] = cone.coord(i, j, 2);
  }
  // Grid triangulation. Skip the rest of a strip once both rays are past T.
  const tearGap = 0.06 * R;
  const idx: number[] = [];
  const V = (i: number, j: number) => i * nL + j;
  for (let i = 0; i < nT; i++) {
    const iN = (i + 1) % nT;
    if (rl[i]! >= 2 && rl[iN]! >= 2) idx.push(V(i, 0), V(i, 1), V(iN, 1));
  }
  for (let i = 0; i < nT; i++) {
    const iN = (i + 1) % nT;
    for (let j = 1; j < nL - 1; j++) {
      if (P[V(i, j) * 3 + 1]! > T && P[V(iN, j) * 3 + 1]! > T) break;
      // A ray that has ended (absorbed, or left the block) repeats its last
      // point, which lies inside a horizon disk or outside the block, so the
      // cuts below trim it. But where its neighbour keeps going and has moved
      // far from that point, the quad would be a sheet that is not on the cone:
      // tear there. (The adaptive sampler refines such fate boundaries hard.)
      if (j + 1 >= rl[i]! || j + 1 >= rl[iN]!) {
        const p = V(i, j + 1) * 3, q = V(iN, j + 1) * 3;
        if (Math.hypot(P[p]! - P[q]!, P[p + 2]! - P[q + 2]!) > tearGap) continue;
      }
      const a = V(i, j), b = V(iN, j), c = V(iN, j + 1), d = V(i, j + 1);
      idx.push(a, b, d, b, c, d);
    }
  }
  // Smooth normals on the grid.
  const N = new Float32Array(P.length);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k]! * 3, b = idx[k + 1]! * 3, c = idx[k + 2]! * 3;
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { N[o] = N[o]! + nx; N[o + 1] = N[o + 1]! + ny; N[o + 2] = N[o + 2]! + nz; }
  }
  for (let o = 0; o < N.length; o += 3) {
    const l = Math.hypot(N[o]!, N[o + 1]!, N[o + 2]!) || 1;
    N[o] = N[o]! / l; N[o + 1] = N[o + 1]! / l; N[o + 2] = N[o + 2]! / l;
  }

  const disks = holes.map((h) => ({ x: h.x, y: h.y, R: horizonRadius(h.mass) }));
  const keep = (vi: number): boolean => {
    const x = P[vi * 3]!, t = P[vi * 3 + 1]!, y = P[vi * 3 + 2]!;
    if (t > T || x * x + y * y > R * R) return false;
    for (const d of disks) if ((x - d.x) ** 2 + (y - d.y) ** 2 < d.R * d.R) return false;
    return true;
  };
  const read = (vi: number): V => ({ p: [P[vi * 3]!, P[vi * 3 + 1]!, P[vi * 3 + 2]!], n: [N[vi * 3]!, N[vi * 3 + 1]!, N[vi * 3 + 2]!] });

  // Compact: kept triangles reuse grid vertices (remapped); cut ones add vertices.
  const remap = new Int32Array(nT * nL).fill(-1);
  const outP: number[] = [], outN: number[] = [], outI: number[] = [];
  const pushV = (v: V): number => { outP.push(v.p[0], v.p[1], v.p[2]); outN.push(v.n[0], v.n[1], v.n[2]); return outP.length / 3 - 1; };
  const gridV = (vi: number): number => {
    let r = remap[vi]!;
    if (r < 0) { r = pushV(read(vi)); remap[vi] = r; }
    return r;
  };
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k]!, b = idx[k + 1]!, c = idx[k + 2]!;
    if (keep(a) && keep(b) && keep(c)) { outI.push(gridV(a), gridV(b), gridV(c)); continue; }
    let poly: V[] = [read(a), read(b), read(c)];
    poly = clipPoly(poly, (v) => T - v.p[1], linearCross);
    if (poly.length >= 3) poly = clipPoly(poly, (v) => R - Math.hypot(v.p[0], v.p[2]), diskCross(0, 0, R));
    for (const d of disks) {
      if (poly.length < 3) break;
      poly = clipPoly(poly, (v) => Math.hypot(v.p[0] - d.x, v.p[2] - d.y) - d.R, diskCross(d.x, d.y, d.R));
    }
    if (poly.length < 3) continue;
    const ids = poly.map(pushV);
    for (let q = 1; q < ids.length - 1; q++) outI.push(ids[0]!, ids[q]!, ids[q + 1]!);
  }

  const positions = Float32Array.from(outP);
  const normals = Float32Array.from(outN);
  const U0 = potential(holes, apex.x, apex.y);
  const shift = new Float32Array(positions.length / 3);
  for (let v = 0; v < shift.length; v++) shift[v] = Math.log(potential(holes, positions[v * 3]!, positions[v * 3 + 2]!) / U0);

  // Generators: a few of the null geodesics that rule the cone, evenly spaced
  // in emission angle, as segment pairs, cut at t = T, the block wall and the
  // horizon disks.
  const gen: number[] = [];
  const K = 40;
  const inside = (x: number, t: number, y: number) =>
    t <= T && x * x + y * y <= R * R && disks.every((d) => (x - d.x) ** 2 + (y - d.y) ** 2 >= d.R * d.R);
  for (let k = 0; k < K; k++) {
    const target = (2 * Math.PI * (k + 0.5)) / K;
    let best = 0;
    for (let i = 1; i < nT; i++) if (Math.abs(cone.directions[i]! - target) < Math.abs(cone.directions[best]! - target)) best = i;
    for (let j = 0; j + 1 < rl[best]!; j++) {
      const t0 = cone.coord(best, j, 0), x0 = cone.coord(best, j, 1), y0 = cone.coord(best, j, 2);
      let t1 = cone.coord(best, j + 1, 0), x1 = cone.coord(best, j + 1, 1), y1 = cone.coord(best, j + 1, 2);
      if (!inside(x0, t0, y0)) break;
      if (!inside(x1, t1, y1)) {
        // bisect for the exit point
        let lo = 0, hi = 1;
        for (let it = 0; it < 30; it++) {
          const m = (lo + hi) / 2;
          if (inside(x0 + m * (x1 - x0), t0 + m * (t1 - t0), y0 + m * (y1 - y0))) lo = m; else hi = m;
        }
        x1 = x0 + lo * (x1 - x0); t1 = t0 + lo * (t1 - t0); y1 = y0 + lo * (y1 - y0);
        gen.push(x0, t0, y0, x1, t1, y1);
        break;
      }
      gen.push(x0, t0, y0, x1, t1, y1);
    }
  }

  return { positions, normals, shift, index: Uint32Array.from(outI), generators: Float32Array.from(gen) };
}

// Constant-t slice: one point per ray that reaches t = τ, in angle order, broken
// into pieces where a ray has not reached τ, sits inside a horizon disk, or
// jumps from its neighbour (a fate boundary).
function slice(tau: number): Float32Array[] {
  if (!last) return [];
  const { cone, holes, R } = last;
  const disks = holes.map((h) => ({ x: h.x, y: h.y, R: horizonRadius(h.mass) }));
  const nT = cone.rayCount;
  const pts: ([number, number] | null)[] = [];
  for (let i = 0; i < nT; i++) {
    const len = cone.rayLengths[i]!;
    let pt: [number, number] | null = null;
    for (let j = 0; j < len - 1; j++) {
      const t0 = cone.coord(i, j, 0), t1 = cone.coord(i, j + 1, 0);
      if (t0 <= tau && tau <= t1) {
        const f = t1 === t0 ? 0 : (tau - t0) / (t1 - t0);
        const x = cone.coord(i, j, 1) + f * (cone.coord(i, j + 1, 1) - cone.coord(i, j, 1));
        const y = cone.coord(i, j, 2) + f * (cone.coord(i, j + 1, 2) - cone.coord(i, j, 2));
        if (x * x + y * y <= R * R && disks.every((d) => (x - d.x) ** 2 + (y - d.y) ** 2 >= d.R * d.R)) pt = [x, y];
        break;
      }
    }
    pts.push(pt);
  }
  const gap = 0.12 * R;
  const pieces: Float32Array[] = [];
  let cur: number[] = [];
  const flush = () => { if (cur.length >= 6) pieces.push(Float32Array.from(cur)); cur = []; };
  // Start the loop at a break if there is one, so a closed curve wraps properly.
  let start = pts.findIndex((p) => p === null);
  const closed = start < 0;
  if (closed) start = 0;
  let prev: [number, number] | null = null;
  for (let k = 0; k <= nT; k++) {
    if (k === nT && !closed) break;
    const p = pts[(start + k) % nT]!;
    if (p === null) { flush(); prev = null; continue; }
    if (prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) > gap) flush();
    cur.push(p[0], tau, p[1]);
    prev = p;
  }
  flush();
  return pieces;
}

self.onmessage = (ev: MessageEvent<Request>) => {
  const req = ev.data;
  if (req.type === "slice") {
    const pieces = slice(req.tau);
    (self as unknown as Worker).postMessage({ type: "slice", id: req.id, tau: req.tau, pieces } satisfies SliceResult, pieces.map((p) => p.buffer));
    return;
  }
  const t0 = performance.now();
  const M = majumdarPapapetrou(req.holes);
  // Absorb a little inside the drawn horizon disk (as lightfall: 0.45·R), so
  // the disk cut, not the terminator, is the visible boundary.
  const absorb = req.holes.map((h) => ({ x: h.x, y: h.y, radius: 0.45 * horizonRadius(h.mass) }));
  const { cone } = buildCone(M, Event.of(0, req.apex.x, req.apex.y), QUALITY[req.level], {
    lambdaMax: req.T, // t ≥ λ since dt/dλ = U² ≥ 1, so every ray reaches t = T or is absorbed
    terminate: absorbedWithin(absorb),
    // Rays that leave the block are done (stopping them also keeps the adaptive
    // refinement on the block instead of the far field).
    maxRadius: 1.04 * req.R,
  });
  last = { cone, holes: req.holes, T: req.T, R: req.R };
  const mesh = buildMesh(cone, req.holes, req.T, req.R, req.apex);
  const res: ConeResult = { type: "cone", id: req.id, level: req.level, ...mesh, rays: cone.rayCount, ms: performance.now() - t0 };
  (self as unknown as Worker).postMessage(res, [res.positions.buffer, res.normals.buffer, res.shift.buffer, res.index.buffer, res.generators.buffer]);
};
