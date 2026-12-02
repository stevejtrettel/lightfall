/**
 * Light cones near black holes — gallery page.
 *
 * The future light cone of an event in the plane of a Majumdar–Papapetrou
 * spacetime (extremal charged holes in static equilibrium), time drawn upward.
 * Drag a hole's worldtube or the event itself; the null congruence is retraced
 * (coarse while dragging, adaptive and fine on release) in a worker.
 *
 * Toggles: redshift (frequency a static observer measures for the flash,
 * relative to emission: U(x)/U(event)), a wavefront (the constant-t slice),
 * a few of the null geodesics that rule the cone, and the past
 * cone (the reflection t → −t, exact because the metric is static).
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

import { addBar, chip, installHouseStyle, lookFromUrl, oklabLinear, oklchColor, oklchLinear, palette, sep } from "../_gallery/house.ts";
import type { ConeResult, Hole, Request, SliceResult } from "./cone.worker.ts";

const horizonRadius = (m: number): number => Math.max(0.3 * Math.sqrt(Math.max(m, 0)), 0.05);

const LOOK = lookFromUrl();
const P = palette(LOOK);
const dark = LOOK === "dark";
installHouseStyle(LOOK);

// ── configurations (the six 2025 pages: one to four holes, plus the past cone) ─
interface Config { holes: Hole[]; apex: { x: number; y: number } }
const CONFIGS: Config[] = [
  { holes: [{ mass: 0.6, x: 0, y: 0 }], apex: { x: -0.3, y: -1.8 } },
  { holes: [{ mass: 0.5, x: -1.0, y: 0 }, { mass: 0.5, x: 1.0, y: 0 }], apex: { x: 0, y: -2.5 } },
  { holes: [{ mass: 0.4, x: -1.5, y: 0 }, { mass: 0.4, x: 1.5, y: 0 }, { mass: 0.6, x: 0, y: 2.0 }], apex: { x: 0, y: -2.0 } },
  { holes: [{ mass: 0.4, x: -1.9, y: 0.9 }, { mass: 0.4, x: 1.5, y: 1.2 }, { mass: 0.7, x: -1.2, y: -1.5 }, { mass: 1.2, x: 2.2, y: -1.6 }], apex: { x: 0.1, y: -0.1 } },
];

const params = new URLSearchParams(location.search);
// The cone is drawn up to coordinate time T. Near the holes light is slow in
// these (isotropic) coordinates, |dx/dt| = 1/U², so wrapping a hole takes a long
// coordinate time; the drawn time axis is compressed by TS (a drawing choice).
const T = Number(params.get("T") ?? 24);
const TS = Number(params.get("ts") ?? 0.45);
// The drawn block of spacetime: r ≤ R, 0 ≤ t ≤ T.
const R = Number(params.get("R") ?? 6);
const state = {
  config: Math.min(Math.max(Number(params.get("holes") ?? 2), 1), 4) - 1,
  holes: [] as Hole[],
  apex: { x: 0, y: 0 },
  redshift: params.get("redshift") === "1",
  wavefront: params.get("wavefront") !== "0",
  rays: params.get("rays") !== "0",
  past: params.get("past") === "1",
  tau: 0.55 * T,
};
const loadConfig = (k: number) => {
  state.config = k;
  state.holes = CONFIGS[k]!.holes.map((h) => ({ ...h }));
  state.apex = { ...CONFIGS[k]!.apex };
};
loadConfig(state.config);

// ── renderer, scene, camera ──────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = dark ? 1.0 : 1.05;
document.body.appendChild(renderer.domElement);
renderer.domElement.style.touchAction = "none";

const scene = new THREE.Scene();
scene.background = new THREE.Color(P.bg);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = dark ? 0.55 : 0.75;
const key = new THREE.DirectionalLight(0xfff3e6, dark ? 1.4 : 1.6);
key.position.set(-6, 14, 9);
scene.add(key);
const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
fill.position.set(8, 4, -6);
scene.add(fill);

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 90;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.35;
controls.addEventListener("start", () => { controls.autoRotate = false; });

// Frame the drawn block (future only, or future and past); keeps the current
// viewing direction once there is one.
let framed = false;
function frameCamera(): void {
  const aspect = window.innerWidth / window.innerHeight;
  const h = (state.past ? 1 : 0.5) * T * TS; // half-height of the drawn block
  const radius = Math.hypot(R, h);
  const half = ((camera.fov / 2) * Math.PI) / 180;
  const dist = Math.max((1.12 * radius) / Math.sin(half), (1.08 * R) / (Math.tan(half) * aspect));
  const dir = new THREE.Vector3();
  if (framed) dir.subVectors(camera.position, controls.target).normalize();
  else {
    const az = Number(params.get("az") ?? 0.42), el = Number(params.get("el") ?? 0.42);
    dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  }
  controls.target.set(0, state.past ? 0 : h * 0.9, 0);
  camera.position.copy(controls.target).addScaledVector(dir, dist);
  camera.lookAt(controls.target);
  framed = true;
}
frameCamera();

// ── inks ─────────────────────────────────────────────────────────────────────
const SOLID = oklchColor(dark ? 0.8 : 0.78, 0.16, 74); // amber: the future cone
const SOLID_PAST = oklchColor(dark ? 0.66 : 0.6, 0.15, 248); // steel blue: the past cone
const TUBE = new THREE.Color(dark ? 0x0c0c0e : 0x232325);
const APEX = oklchColor(0.5, 0.19, 28);

// Redshift ramp, interpolated in OKLab: red (climbing out) ← pale neutral (the
// event's own depth) → blue (falling in). Saturates at |ln ratio| = SHIFT_SAT.
const SHIFT_SAT = 0.45;
const RAMP_RED: [number, number, number] = toLab(0.58, 0.2, 33);
const RAMP_MID: [number, number, number] = toLab(0.86, 0.075, 82);
const RAMP_BLUE: [number, number, number] = toLab(0.53, 0.18, 258);
function toLab(L: number, C: number, h: number): [number, number, number] {
  return [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
}
function shiftColor(s: number, out: Float32Array, o: number): void {
  const q = Math.max(-1, Math.min(1, s / SHIFT_SAT));
  const end = q < 0 ? RAMP_RED : RAMP_BLUE;
  const f = Math.abs(q) ** 0.7;
  const [r, g, b] = oklabLinear(
    RAMP_MID[0] + f * (end[0] - RAMP_MID[0]),
    RAMP_MID[1] + f * (end[1] - RAMP_MID[1]),
    RAMP_MID[2] + f * (end[2] - RAMP_MID[2]),
  );
  out[o] = r; out[o + 1] = g; out[o + 2] = b;
}
void oklchLinear;

// ── the cone meshes ──────────────────────────────────────────────────────────
const coneMat = new THREE.MeshPhysicalMaterial({
  color: SOLID, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.22, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});
const pastMat = coneMat.clone();
pastMat.color.copy(SOLID_PAST);
let futureMesh: THREE.Mesh | null = null;
let pastMesh: THREE.Mesh | null = null;
let lastShift: Float32Array | null = null;
const world = new THREE.Group();
scene.add(world);
// Everything drawn in (x, t, y) lives in `st`, whose vertical scale is TS.
const st = new THREE.Group();
st.scale.y = TS;
scene.add(st);

function applyColouring(): void {
  for (const [mesh, mat, sign, solid] of [[futureMesh, coneMat, 1, SOLID], [pastMesh, pastMat, -1, SOLID_PAST]] as const) {
    if (!mesh || !lastShift) continue;
    const geo = mesh.geometry;
    if (state.redshift) {
      const col = new Float32Array(lastShift.length * 3);
      // Past cone: light from x received at the event, ratio U(event)/U(x).
      for (let v = 0; v < lastShift.length; v++) shiftColor(sign * lastShift[v]!, col, v * 3);
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      mat.vertexColors = true;
      mat.color.set(0xffffff);
    } else {
      mat.vertexColors = false;
      mat.color.copy(solid);
    }
    mat.needsUpdate = true;
  }
}

function showCone(res: ConeResult): void {
  if (futureMesh) { st.remove(futureMesh); futureMesh.geometry.dispose(); }
  if (pastMesh) { st.remove(pastMesh); pastMesh.geometry.dispose(); }
  const pos = new THREE.BufferAttribute(res.positions, 3);
  const nor = new THREE.BufferAttribute(res.normals, 3);
  const idx = new THREE.BufferAttribute(res.index, 1);
  const g1 = new THREE.BufferGeometry();
  g1.setAttribute("position", pos); g1.setAttribute("normal", nor); g1.setIndex(idx);
  const g2 = new THREE.BufferGeometry();
  g2.setAttribute("position", pos); g2.setAttribute("normal", nor); g2.setIndex(idx);
  futureMesh = new THREE.Mesh(g1, coneMat);
  pastMesh = new THREE.Mesh(g2, pastMat);
  pastMesh.scale.y = -1;
  pastMesh.visible = state.past;
  st.add(futureMesh, pastMesh);
  lastShift = res.shift;
  applyColouring();

  // generators (future and mirrored past)
  const segs = res.generators;
  const all = state.past ? new Float32Array(segs.length * 2) : segs;
  if (state.past) {
    all.set(segs);
    for (let k = 0; k < segs.length; k += 3) { all[segs.length + k] = segs[k]!; all[segs.length + k + 1] = -segs[k + 1]!; all[segs.length + k + 2] = segs[k + 2]!; }
  }
  rayLines.geometry.dispose();
  const rg = new LineSegmentsGeometry();
  rg.setPositions(all.length ? all : new Float32Array(6));
  rayLines.geometry = rg;
  rayLines.visible = state.rays && all.length > 0;
}

// ── worldtubes, the event, the base plane ───────────────────────────────────
const tubeMat = new THREE.MeshPhysicalMaterial({ color: TUBE, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.3 });
const tubes: THREE.Mesh[] = [];
function syncTubes(): void {
  while (tubes.length > state.holes.length) { const t = tubes.pop()!; st.remove(t); t.geometry.dispose(); }
  while (tubes.length < state.holes.length) { const t = new THREE.Mesh(new THREE.BufferGeometry(), tubeMat); tubes.push(t); st.add(t); }
  const lo = state.past ? -1.0 * T : -0.0 * T;
  const hi = 1.0 * T;
  state.holes.forEach((h, i) => {
    const t = tubes[i]!;
    const R = horizonRadius(h.mass);
    t.geometry.dispose();
    t.geometry = new THREE.CylinderGeometry(R, R, hi - lo, 64, 1, false);
    t.position.set(h.x, (hi + lo) / 2, h.y);
    t.userData.hole = i;
  });
}

const apexMarker = new THREE.Mesh(new THREE.SphereGeometry(0.13, 32, 16), new THREE.MeshPhysicalMaterial({ color: APEX, roughness: 0.3, clearcoat: 0.6 }));
const apexHit = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
world.add(apexMarker, apexHit);
function syncApex(): void {
  apexMarker.position.set(state.apex.x, 0, state.apex.y);
  apexHit.position.copy(apexMarker.position);
}

// A quiet square grid on the t = 0 plane, fading out radially.
function baseGrid(): THREE.LineSegments {
  const ext = R, step = 0.5;
  const pts: number[] = [], cols: number[] = [];
  const ink = new THREE.Color(dark ? 0x8a8780 : 0x9c978c);
  const fade = (x: number, z: number) => Math.max(0, 1 - Math.hypot(x, z) / ext) ** 1.4 * (dark ? 0.35 : 0.5);
  const N = Math.round(ext / step), sub = 24;
  for (let k = -N; k <= N; k++) {
    const c = k * step;
    for (let s = 0; s < sub; s++) {
      const a = -ext + (2 * ext * s) / sub, b = -ext + (2 * ext * (s + 1)) / sub;
      for (const [x0, z0, x1, z1] of [[c, a, c, b], [a, c, b, c]] as const) {
        pts.push(x0, 0, z0, x1, 0, z1);
        cols.push(ink.r, ink.g, ink.b, fade(x0, z0), ink.r, ink.g, ink.b, fade(x1, z1));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 4));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
}
world.add(baseGrid());

// ── lines: generators and the wavefront ─────────────────────────────────────
const res = new THREE.Vector2(window.innerWidth, window.innerHeight);
const rayMat = new LineMaterial({ color: new THREE.Color(P.ink).getHex(), linewidth: 1.1, resolution: res, transparent: true, opacity: 0.55 });
const rayLines = new LineSegments2(new LineSegmentsGeometry(), rayMat);
rayLines.visible = false;
st.add(rayLines);

const waveMat = new LineMaterial({ color: new THREE.Color(P.ink).getHex(), linewidth: 2.8, resolution: res });
let waveLines = new LineSegments2(new LineSegmentsGeometry(), waveMat);
st.add(waveLines);
const slicePlane = new THREE.Mesh(
  new THREE.CircleGeometry(R, 96).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: new THREE.Color(P.accent), transparent: true, opacity: dark ? 0.08 : 0.045, depthWrite: false, side: THREE.DoubleSide }),
);
st.add(slicePlane);

function showSlice(r: SliceResult): void {
  const segs: number[] = [];
  for (const piece of r.pieces) {
    for (let k = 0; k + 5 < piece.length; k += 3) segs.push(piece[k]!, piece[k + 1]!, piece[k + 2]!, piece[k + 3]!, piece[k + 4]!, piece[k + 5]!);
  }
  if (state.past) {
    const n = segs.length;
    for (let k = 0; k < n; k += 3) segs.push(segs[k]!, -segs[k + 1]!, segs[k + 2]!);
  }
  waveLines.geometry.dispose();
  const g = new LineSegmentsGeometry();
  g.setPositions(segs.length ? segs : [0, 0, 0, 0, 0, 0]);
  waveLines.geometry = g;
  waveLines.visible = state.wavefront && segs.length > 0;
  slicePlane.position.y = r.tau;
  slicePlane.visible = state.wavefront;
}

// ── the worker: latest-wins scheduling ──────────────────────────────────────
const worker = new Worker(new URL("./cone.worker.ts", import.meta.url), { type: "module" });
let busy = false;
let pending: Request | null = null;
let nextId = 1;
let latestCone = 0;
function send(req: Request): void {
  if (busy) { if (req.type === "cone" || pending?.type !== "cone") pending = req; return; }
  busy = true;
  worker.postMessage(req);
}
function requestCone(level: "drag" | "settle"): void {
  const id = nextId++;
  latestCone = id;
  send({ type: "cone", id, holes: state.holes.map((h) => ({ ...h })), apex: { ...state.apex }, T, R, level });
}
function requestSlice(): void {
  if (!state.wavefront) return;
  send({ type: "slice", id: nextId++, tau: state.tau });
}
worker.onmessage = (ev: MessageEvent<ConeResult | SliceResult>) => {
  busy = false;
  const r = ev.data;
  if (r.type === "cone") {
    showCone(r);
    // A new cone invalidates the slice; ask for it unless another cone is queued.
    if (state.wavefront && pending?.type !== "cone") pending = { type: "slice", id: nextId++, tau: state.tau };
    if (r.id === latestCone && r.level === "settle") (window as unknown as Record<string, unknown>).__ready = true;
  } else {
    showSlice(r);
  }
  if (pending && !busy) { const p = pending; pending = null; send(p); }
};

// ── dragging holes and the event ────────────────────────────────────────────
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let drag: { kind: "hole" | "apex"; i: number; y: number } | null = null;
const LIMIT = 0.8 * R;

function pick(e: PointerEvent): THREE.Intersection | null {
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects([...tubes, apexHit], false);
  return hits[0] ?? null;
}
function planePoint(e: PointerEvent, y: number): THREE.Vector3 | null {
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p);
}
function clampLimit(x: number, y: number): [number, number] {
  const r = Math.hypot(x, y);
  return r > LIMIT ? [(x * LIMIT) / r, (y * LIMIT) / r] : [x, y];
}
// Keep the event outside every horizon disk, and the holes apart.
function separate(): void {
  for (const h of state.holes) {
    const R = horizonRadius(h.mass) * 1.8;
    const dx = state.apex.x - h.x, dy = state.apex.y - h.y, d = Math.hypot(dx, dy);
    if (d < R) {
      const ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : -1;
      if (drag?.kind === "apex") { state.apex.x = h.x + ux * R; state.apex.y = h.y + uy * R; }
      else { h.x = state.apex.x - ux * R; h.y = state.apex.y - uy * R; }
    }
  }
  if (drag?.kind === "hole") {
    const h = state.holes[drag.i]!;
    state.holes.forEach((o, k) => {
      if (k === drag!.i) return;
      const min = horizonRadius(h.mass) + horizonRadius(o.mass) + 0.08;
      const dx = h.x - o.x, dy = h.y - o.y, d = Math.hypot(dx, dy);
      if (d < min && d > 1e-6) { h.x = o.x + (dx / d) * min; h.y = o.y + (dy / d) * min; }
    });
  }
}

renderer.domElement.addEventListener("pointerdown", (e) => {
  const hit = pick(e);
  if (!hit) return;
  controls.enabled = false;
  controls.autoRotate = false;
  const isApex = hit.object === apexHit;
  drag = { kind: isApex ? "apex" : "hole", i: isApex ? -1 : (hit.object.userData.hole as number), y: isApex ? 0 : hit.point.y };
  renderer.domElement.setPointerCapture(e.pointerId);
  renderer.domElement.style.cursor = "grabbing";
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (!drag) {
    if (e.pointerType === "mouse") renderer.domElement.style.cursor = pick(e) ? "grab" : "";
    return;
  }
  const p = planePoint(e, drag.y);
  if (!p) return;
  const [x, y] = clampLimit(p.x, p.z);
  if (drag.kind === "apex") { state.apex.x = x; state.apex.y = y; }
  else { state.holes[drag.i]!.x = x; state.holes[drag.i]!.y = y; }
  separate();
  syncTubes(); syncApex();
  requestCone("drag");
});
const endDrag = (e: PointerEvent) => {
  if (!drag) return;
  drag = null;
  controls.enabled = true;
  renderer.domElement.releasePointerCapture(e.pointerId);
  renderer.domElement.style.cursor = "";
  requestCone("settle");
};
renderer.domElement.addEventListener("pointerup", endDrag);
renderer.domElement.addEventListener("pointercancel", endDrag);

// ── the pill bar ─────────────────────────────────────────────────────────────
const bar = addBar();
const holeChips: HTMLButtonElement[] = [];
const label = document.createElement("span");
label.className = "g-label";
label.textContent = "holes";
bar.appendChild(label);
for (let k = 0; k < 4; k++) {
  holeChips.push(chip(bar, String(k + 1), k === state.config, () => {
    loadConfig(k);
    holeChips.forEach((c, j) => c.classList.toggle("on", j === k));
    syncTubes(); syncApex();
    requestCone("drag");
    requestCone("settle");
  }));
}
sep(bar);
chip(bar, "redshift", state.redshift, (b) => { state.redshift = !state.redshift; b.classList.toggle("on", state.redshift); applyColouring(); });
chip(bar, "rays", state.rays, (b) => { state.rays = !state.rays; b.classList.toggle("on", state.rays); rayLines.visible = state.rays; });
chip(bar, "past", state.past, (b) => {
  state.past = !state.past; b.classList.toggle("on", state.past);
  frameCamera();
  if (pastMesh) pastMesh.visible = state.past;
  syncTubes();
  requestCone("settle");
});
const waveChip = chip(bar, "wavefront", state.wavefront, (b) => {
  state.wavefront = !state.wavefront; b.classList.toggle("on", state.wavefront);
  slider.style.display = state.wavefront ? "" : "none";
  waveLines.visible = state.wavefront; slicePlane.visible = state.wavefront;
  requestSlice();
});
void waveChip;
const slider = document.createElement("input");
slider.type = "range"; slider.className = "g-range";
slider.min = String(0.02 * T); slider.max = String(T); slider.step = "0.01"; slider.value = String(state.tau);
slider.style.width = "120px";
slider.style.display = state.wavefront ? "" : "none";
slider.addEventListener("input", () => { state.tau = Number(slider.value); requestSlice(); });
bar.appendChild(slider);

// ── go ───────────────────────────────────────────────────────────────────────
syncTubes(); syncApex();
requestCone("drag");
requestCone("settle");

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  res.set(window.innerWidth, window.innerHeight);
});

// Test hook for stills and checks: screen position of a spacetime point.
(window as unknown as Record<string, unknown>).__project = (x: number, t: number, y: number) => {
  const v = new THREE.Vector3(x, t * TS, y).project(camera);
  return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
};
(window as unknown as Record<string, unknown>).__state = state;

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
