// SEV Loop シミュレータ — ビュー層（Three.js で描画、モデルは sev-model.js）
import { createSimulation, PRESETS } from './sev-model.js';

{
const THREE = window.THREE;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SEA = new THREE.Color(0x0a2540);
const COL = { sky: 0x8fd3ff, white: 0xffffff, pink: 0xff5c8a, orange: 0xffa05c, lean: 0x5f86a8 };
const STATE_COL = { '影響': COL.sky, '偏り': COL.lean, '支配': COL.pink, '結び付き': COL.white, '対立': COL.orange };
const CSS_COL = { '影響': '#8fd3ff', '偏り': '#7fa3c4', '支配': '#ff5c8a', '結び付き': '#ffffff', '対立': '#ffa05c', 'なし': '#6f8fae' };

/* ---------- 状態 ---------- */
const ui = { preset: 'genesis', opts: { asymmetry: 0.6, count: 12 }, seed: 7, playing: true, speed: 1, selected: null, waves: true };
let sim;

/* ---------- Three.js の準備 ---------- */
const canvas = $('gl'), stage = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.background = SEA.clone();
scene.fog = new THREE.Fog(0x0a2540, 22, 55);
const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 200);
const grid = new THREE.GridHelper(36, 36, 0x1d4672, 0x123760);
grid.position.y = -5;
scene.add(grid);

const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();

/* 視点：ドラッグで回転、ホイール／ピンチで拡大 */
const orbit = { theta: 0.7, phi: 1.1, r: 24, target: new THREE.Vector3(0, 0, 0) };
function placeCamera() {
  const { theta, phi, r, target } = orbit;
  camera.position.set(target.x + r * Math.sin(phi) * Math.sin(theta), target.y + r * Math.cos(phi), target.z + r * Math.sin(phi) * Math.cos(theta));
  camera.lookAt(target);
}
const pointers = new Map();
let downAt = null, pinch0 = 0;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  downAt = { x: e.clientX, y: e.clientY };
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); }
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId); if (!p) return;
  if (pointers.size === 2) {
    p.x = e.clientX; p.y = e.clientY;
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch0) orbit.r = Math.min(70, Math.max(6, orbit.r * pinch0 / d));
    pinch0 = d; return;
  }
  orbit.theta -= (e.clientX - p.x) * 0.006;
  orbit.phi = Math.min(3.05, Math.max(0.1, orbit.phi - (e.clientY - p.y) * 0.006));
  p.x = e.clientX; p.y = e.clientY;
});
const endPointer = (e) => {
  if (downAt && pointers.size === 1 && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5) pick(e);
  pointers.delete(e.pointerId); downAt = null; pinch0 = 0;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); downAt = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); orbit.r = Math.min(70, Math.max(6, orbit.r * Math.exp(e.deltaY * 0.001))); }, { passive: false });

const ray = new THREE.Raycaster();
function pick(e) {
  const rc = canvas.getBoundingClientRect();
  ray.setFromCamera({ x: ((e.clientX - rc.left) / rc.width) * 2 - 1, y: -((e.clientY - rc.top) / rc.height) * 2 + 1 }, camera);
  const hits = ray.intersectObjects([...vis.values()].map((v) => v.shell));
  select(hits.length ? hits[0].object.userData.id : null);
}

/* ---------- 描画オブジェクト ---------- */
const vis = new Map();          // 構造体 id → 描画物
const compVis = new Map();      // 複合S key → 描画物
const TRAIL = 90;

function makeVis(s) {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(s.radius, 32, 16),
    new THREE.MeshBasicMaterial({ color: COL.sky, transparent: true, opacity: 0.05, depthWrite: false }));
  shell.userData.id = s.id;
  const wire = new THREE.Mesh(new THREE.IcosahedronGeometry(s.radius, 2),
    new THREE.MeshBasicMaterial({ color: COL.sky, wireframe: true, transparent: true, opacity: 0.1, depthWrite: false }));
  const axisGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const axis = new THREE.Line(axisGeo, new THREE.LineBasicMaterial({ color: COL.sky, transparent: true, opacity: 0.35 }));
  const point = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 8), new THREE.MeshBasicMaterial({ color: COL.white }));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: COL.sky, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.set(1, 1, 1);
  const trailPos = new Float32Array(TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: COL.sky, transparent: true, opacity: 0.45 }));
  g.position.set(...s.center);
  g.add(shell, wire, axis);
  scene.add(g, point, halo, trail);
  for (let i = 0; i < TRAIL; i++) trailPos.set(s.position, i * 3);
  const tag = document.createElement('div');
  tag.className = 'tag'; tag.textContent = s.label;
  $('tags').appendChild(tag);
  const v = { g, shell, wire, axis, point, halo, trail, trailPos, tag, crests: s.crests };
  vis.set(s.id, v);
  return v;
}
function dropVis(id) {
  const v = vis.get(id); if (!v) return;
  scene.remove(v.g, v.point, v.halo, v.trail); v.tag.remove(); vis.delete(id);
}

/* 関係の線：遠い・弱い関係ほど背景色に溶ける */
const MAXP = 600;
const relGeo = new THREE.BufferGeometry();
relGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXP * 6), 3));
relGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAXP * 6), 3));
const relLines = new THREE.LineSegments(relGeo, new THREE.LineBasicMaterial({ vertexColors: true }));
scene.add(relLines);

/* 揺れの伝播：振動の山ごとに、相手へ向かう粒と広がる波面 */
const MAXPULSE = 700;
const pulseGeo = new THREE.BufferGeometry();
pulseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXPULSE * 3), 3));
pulseGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAXPULSE * 3), 3));
const pulsePts = new THREE.Points(pulseGeo, new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTex }));
scene.add(pulsePts);
let pulses = [];
const waves = [];
const waveGeo = new THREE.IcosahedronGeometry(1, 1);
for (let i = 0; i < 48; i++) {
  const m = new THREE.Mesh(waveGeo, new THREE.MeshBasicMaterial({ color: COL.sky, wireframe: true, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; scene.add(m); waves.push({ m, born: -1, burst: false });
}
let waveNext = 0;

function spawnFromCrest(s) {
  const P = sim.params;
  if (ui.waves) {
    const w = waves[waveNext++ % waves.length];
    w.born = sim.t; w.burst = s.burst > 0.2; w.m.visible = true;
    w.m.position.set(...s.center);
    w.m.material.color.setHex(w.burst ? COL.pink : COL.sky);
  }
  for (const p of sim.pairs.values()) {
    if (p.a !== s.id && p.b !== s.id) continue;
    const out = p.a === s.id ? p.flux.ab : p.flux.ba;
    if (out < P.fluxThreshold) continue;
    const to = sim.get(p.a === s.id ? p.b : p.a);
    if (pulses.length >= MAXPULSE) pulses.shift();
    pulses.push({ from: s.center, to: to.center, t0: sim.t, dur: p.r / P.propagationSpeed, col: new THREE.Color(STATE_COL[p.state] ?? COL.sky) });
  }
}

/* ---------- シミュレーションの構築 ---------- */
function build() {
  for (const id of [...vis.keys()]) dropVis(id);
  for (const k of [...compVis.keys()]) { scene.remove(compVis.get(k)); compVis.delete(k); }
  pulses = []; waves.forEach((w) => { w.m.visible = false; });
  const old = sim?.params;
  sim = createSimulation(ui.preset, ui.opts, { seed: ui.seed, ...(old ? pickGlobals(old) : {}) });
  for (const s of sim.structures) makeVis(s);
  sim.on('*', logEvent);
  logLines = [];
  $('log').innerHTML = '<p class="empty">まだ何も起きていない。</p>';
  $('presetNote').textContent = PRESETS[ui.preset].note;
  select(null);
}
const GLOBALS = [
  ['coupling', '場の強さ κ', 0, 300, 5],
  ['propagationSpeed', '伝播の速さ c', 1, 20, 0.5],
  ['selfDrive', '平衡への戻り', 0.2, 4, 0.1],
  ['alignRate', 'V の寄りやすさ', 0, 80, 1],
  ['bondTime', '結び付きの時間', 1, 15, 0.5],
];
const pickGlobals = (p) => Object.fromEntries(GLOBALS.map(([k]) => [k, p[k]]));

const r2 = (v) => +(+v).toFixed(2);
function slider(id, label, min, max, step, value, fmt = r2) {
  value = r2(value);
  return `<div class="slider"><label for="${id}">${label}</label><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"><output id="${id}Out">${fmt(value)}</output></div>`;
}
function bindSlider(id, fn, fmt = r2) {
  const el = $(id);
  el.addEventListener('input', () => { const v = +el.value; $(id + 'Out').textContent = fmt(v); fn(v); });
}

function renderPresetOpts() {
  const o = $('presetOpts');
  if (ui.preset === 'pendulum') {
    o.innerHTML = slider('asym', '結合の非対称度', 0, 1, 0.05, ui.opts.asymmetry);
    bindSlider('asym', (v) => { ui.opts.asymmetry = v; build(); });
  } else if (ui.preset === 'genesis') {
    o.innerHTML = slider('count', 'S の数', 3, 20, 1, ui.opts.count) + slider('seed', '乱数の種', 1, 50, 1, ui.seed);
    bindSlider('count', (v) => { ui.opts.count = v; build(); });
    bindSlider('seed', (v) => { ui.seed = v; build(); });
  } else o.innerHTML = '';
}

function renderGlobals() {
  $('globals').innerHTML = GLOBALS.map(([k, l, a, b, st]) => slider('g_' + k, l, a, b, st, sim.params[k])).join('');
  for (const [k] of GLOBALS) bindSlider('g_' + k, (v) => sim.setParam(k, v));
}

/* ---------- 選択と計器 ---------- */
const scopeBuf = { a: [], b: [] };
function select(id) {
  ui.selected = id && sim.get(id) ? id : null;
  scopeBuf.a = []; scopeBuf.b = [];
  for (const [k, v] of vis) v.tag.classList.toggle('sel', k === ui.selected);
  const s = ui.selected && sim.get(ui.selected);
  $('selTitle').textContent = s ? `選択中の S：${s.label}` : '選択中の S';
  if (!s) {
    $('inspector').innerHTML = '<p class="empty">観測窓で S（点か境界）をクリックすると、ここに内部の状態が出ます。</p>';
    return;
  }
  const meters = [['mE', 'E / Eeq'], ['mE1', '揺れ E1'], ['mE2', '切り替え E2'], ['mAu', '自律'], ['mPr', '圧力'], ['mDe', '密度']]
    .map(([id, l]) => `<div class="meter"><span>${l}</span><div class="bar"><b id="${id}"></b></div><span id="${id}T"></span></div>`).join('');
  $('inspector').innerHTML = meters +
    `<p class="empty" id="periodLine" style="margin:6px 0"></p>` +
    slider('sIn', '通過性（入）', 0, 2, 0.05, s.openIn) +
    slider('sOut', '通過性（出）', 0, 3, 0.05, s.openOut) +
    slider('sRig', 'V の定まり', 0.2, 12, 0.1, s.rigidity) +
    slider('sCap', '圧力の容量', 0.5, 25, 0.5, s.pressureCapacity) +
    `<div class="row" style="margin-top:6px"><button class="btn" id="del">この S を消す</button></div>`;
  bindSlider('sIn', (v) => { s.openIn = v; });
  bindSlider('sOut', (v) => { s.openOut = v; });
  bindSlider('sRig', (v) => { s.rigidity = v; });
  bindSlider('sCap', (v) => { s.pressureCapacity = v; });
  $('del').addEventListener('click', () => { sim.removeStructure(s.id); dropVis(s.id); select(null); });
}

function setMeter(id, frac, text, color) {
  const b = $(id); if (!b) return;
  b.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  if (color) b.style.background = color;
  $(id + 'T').textContent = text;
}

function updatePanel() {
  $('clock').textContent = `t = ${sim.t.toFixed(1)} s`;
  const s = ui.selected && sim.get(ui.selected);
  if (s) {
    const pr = s.pressure / s.pressureCapacity;
    setMeter('mE', s.E / s.Eeq / 2, (s.E / s.Eeq).toFixed(2));
    setMeter('mE1', s.E1, s.E1.toFixed(2));
    setMeter('mE2', s.E2 / 0.5, `${s.E2.toFixed(3)} rad/s`);
    setMeter('mAu', s.autonomy, s.autonomy.toFixed(2), s.autonomy < 0.6 ? '#ff5c8a' : '#8fd3ff');
    setMeter('mPr', pr, `${s.pressure.toFixed(1)} / ${s.pressureCapacity.toFixed(1)}`, pr > 0.7 ? '#ff5c8a' : '#8fd3ff');
    setMeter('mDe', s.density / 1.5, s.density.toFixed(2));
    const comp = s.parent ? `　内包：複合S（${s.parent.split('+').map((i) => sim.get(+i)?.label ?? i).join('・')}）` : '';
    $('periodLine').textContent = `周期 ${s.period.toFixed(2)} s（固有 ${(1 / s.freq).toFixed(2)} s）${comp}`;
  }

  // 関係の一覧
  let rels = [...sim.pairs.values()];
  if (s) rels = rels.filter((p) => p.a === s.id || p.b === s.id);
  else rels = rels.filter((p) => p.state !== 'なし');
  rels.sort((x, y) => Math.max(y.flux.ab, y.flux.ba) - Math.max(x.flux.ab, x.flux.ba));
  rels = rels.slice(0, 12);
  const name = (id) => esc(sim.get(id)?.label ?? id);
  $('relations').innerHTML = rels.length ? rels.map((p) => {
    const arrow = p.dominant ? (p.dominant === p.a ? '→' : '←') : '↔';
    const prog = !p.bonded && p.bondTimer > 0 ? `　結び付き ${Math.round(p.bondTimer / sim.params.bondTime * 100)}%` : '';
    return `<div><span>${name(p.a)} ${arrow} ${name(p.b)}<br><small style="color:var(--dim)">交換 ${p.flux.ab.toFixed(3)} / ${p.flux.ba.toFixed(3)}　釣合 ${p.balance.toFixed(2)}${prog}</small></span><span class="st" style="color:${CSS_COL[p.state]}">${esc(p.state)}</span></div>`;
  }).join('') : '<p class="empty">まだ関係は立ち上がっていない（揺れが届くまで少し待つ）。</p>';
}

let logLines = [];
function logEvent(e) {
  const nm = (id) => sim.get(id)?.label ?? id;
  const who = e.members ? e.members.map(nm).join('・') : `${nm(e.a)}${e.b != null ? ' → ' + nm(e.b) : ''}`;
  const last = logLines[0];
  if (last && last.type === e.type && last.who === who && e.t - last.t < 1.5) { last.n++; last.t = e.t; }
  else logLines.unshift({ t: e.t, type: e.type, who, n: 1 });
  logLines = logLines.slice(0, 40);
  logDirty = true;
}
let logDirty = false;
function renderLog() {
  if (!logDirty) return; logDirty = false;
  $('log').innerHTML = logLines.map((l) =>
    `<div>${l.t.toFixed(1)}s　<b style="color:${CSS_COL[l.type] ?? '#eef6ff'};font-weight:600">${esc(l.type)}</b>　${esc(l.who)}${l.n > 1 ? ` ×${l.n}` : ''}</div>`).join('');
}

/* オシロスコープ：V 方向の変位 */
const scope = $('scope');
function drawScope() {
  const W = scope.clientWidth, H = scope.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
  if (scope.width !== W * dpr) { scope.width = W * dpr; scope.height = H * dpr; }
  const g = scope.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  g.strokeStyle = '#1d4672'; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  const draw = (buf, col) => {
    if (buf.length < 2) return;
    g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath();
    const t1 = buf[buf.length - 1][0];
    buf.forEach(([t, v], i) => { const x = W - (t1 - t) / 10 * W, y = H / 2 - v * H * 0.42; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
  };
  draw(scopeBuf.b, '#ff5c8a'); draw(scopeBuf.a, '#8fd3ff');
}
function sampleScope() {
  const s = ui.selected && sim.get(ui.selected); if (!s) return;
  const disp = (q) => (q.x[0] * q.V[0] + q.x[1] * q.V[1] + q.x[2] * q.V[2]) / q.radius;
  let best = null, bf = 0;
  for (const p of sim.pairs.values()) {
    if (p.a !== s.id && p.b !== s.id) continue;
    const f = Math.max(p.flux.ab, p.flux.ba); if (f > bf) { bf = f; best = p.a === s.id ? p.b : p.a; }
  }
  scopeBuf.a.push([sim.t, disp(s)]);
  const o = best && sim.get(best);
  if (o) scopeBuf.b.push([sim.t, disp(o)]);
  for (const k of ['a', 'b']) while (scopeBuf[k].length && sim.t - scopeBuf[k][0][0] > 10) scopeBuf[k].shift();
  $('scopeNote').textContent = o ? `振動軸 V 方向の変位：空色＝${s.label}、桃色＝${o.label}（最も交換の大きい相手）` : `振動軸 V 方向の変位：${s.label}`;
}

/* ---------- 毎フレームの同期 ---------- */
const tmp = new THREE.Vector3(), bg = SEA;
function syncScene() {
  const P = sim.params;
  for (const s of sim.structures) {
    const v = vis.get(s.id) ?? makeVis(s);
    const pos = s.position;
    v.point.position.set(...pos);
    v.halo.position.set(...pos);
    const pr = Math.min(1, s.pressure / s.pressureCapacity);
    const hc = new THREE.Color(COL.sky).lerp(new THREE.Color(COL.pink), Math.max(pr, Math.min(1, s.burst)));
    v.halo.material.color.copy(hc);
    const hs = 0.7 + 0.5 * Math.sqrt(s.E / s.Eeq) + s.burst * 0.4;
    v.halo.scale.set(hs, hs, 1);
    const sel = s.id === ui.selected;
    v.wire.material.color.copy(hc);
    v.wire.material.opacity = sel ? 0.32 : 0.06 + 0.1 * s.autonomy;
    v.shell.material.opacity = sel ? 0.1 : 0.04;
    const ap = v.axis.geometry.attributes.position;
    ap.setXYZ(0, -s.V[0] * s.radius, -s.V[1] * s.radius, -s.V[2] * s.radius);
    ap.setXYZ(1, s.V[0] * s.radius, s.V[1] * s.radius, s.V[2] * s.radius);
    ap.needsUpdate = true;
    v.trailPos.copyWithin(0, 3); v.trailPos.set(pos, (TRAIL - 1) * 3);
    v.trail.geometry.attributes.position.needsUpdate = true;
    if (s.crests !== v.crests) { v.crests = s.crests; spawnFromCrest(s); }
    tmp.set(s.center[0], s.center[1] + s.radius, s.center[2]).project(camera);
    const vis_ = tmp.z < 1;
    v.tag.style.display = vis_ ? '' : 'none';
    v.tag.style.left = `${(tmp.x * 0.5 + 0.5) * stage.clientWidth}px`;
    v.tag.style.top = `${(-tmp.y * 0.5 + 0.5) * stage.clientHeight}px`;
  }

  // 関係の線
  const pa = relGeo.attributes.position, ca = relGeo.attributes.color;
  let n = 0;
  for (const p of sim.pairs.values()) {
    if (p.state === 'なし' || n >= MAXP) continue;
    const a = sim.get(p.a), b = sim.get(p.b);
    const strength = p.state === '結び付き' || p.state === '対立' ? 1 : Math.min(1, Math.max(p.flux.ab, p.flux.ba) / 0.12) * 0.8 + 0.15;
    const c = bg.clone().lerp(new THREE.Color(STATE_COL[p.state]), strength);
    const sel = ui.selected && (p.a === ui.selected || p.b === ui.selected);
    const cc = ui.selected && !sel ? bg.clone().lerp(c, 0.35) : c;
    pa.setXYZ(n * 2, ...a.center); pa.setXYZ(n * 2 + 1, ...b.center);
    ca.setXYZ(n * 2, cc.r, cc.g, cc.b); ca.setXYZ(n * 2 + 1, cc.r, cc.g, cc.b);
    n++;
  }
  relGeo.setDrawRange(0, n * 2);
  pa.needsUpdate = true; ca.needsUpdate = true;

  // 伝播する粒
  pulses = pulses.filter((q) => sim.t - q.t0 <= q.dur);
  const pp = pulseGeo.attributes.position, pc = pulseGeo.attributes.color;
  pulses.forEach((q, i) => {
    const f = (sim.t - q.t0) / q.dur;
    pp.setXYZ(i, q.from[0] + (q.to[0] - q.from[0]) * f, q.from[1] + (q.to[1] - q.from[1]) * f, q.from[2] + (q.to[2] - q.from[2]) * f);
    pc.setXYZ(i, q.col.r, q.col.g, q.col.b);
  });
  pulseGeo.setDrawRange(0, pulses.length);
  pp.needsUpdate = true; pc.needsUpdate = true;

  // 波面：速さ c で広がり、薄れていく
  for (const w of waves) {
    if (!w.m.visible) continue;
    const age = sim.t - w.born, r = age * P.propagationSpeed;
    if (!ui.waves || r > 14 || age < 0) { w.m.visible = false; continue; }
    w.m.scale.setScalar(Math.max(0.01, r));
    w.m.material.opacity = (w.burst ? 0.3 : 0.045) * (1 - r / 14);
  }

  // 複合S
  const live = new Set();
  for (const c of sim.composites.values()) {
    if (!c.center) continue;
    live.add(c.key);
    let m = compVis.get(c.key);
    if (!m) {
      m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshBasicMaterial({ color: COL.white, wireframe: true, transparent: true, opacity: 0.2, depthWrite: false }));
      scene.add(m); compVis.set(c.key, m);
    }
    m.position.set(...c.center);
    m.scale.setScalar(c.radius);
    m.rotation.y += 0.002;
  }
  for (const [k, m] of compVis) if (!live.has(k)) { scene.remove(m); compVis.delete(k); }
}

/* ---------- ループ ---------- */
let last = performance.now(), acc = 0, panelT = 0;
function frame(now) {
  const real = Math.min(0.1, (now - last) / 1000); last = now;
  if (ui.playing) {
    acc += real * ui.speed;
    let n = 0;
    while (acc >= sim.params.dt && n < 600) { sim.step(); acc -= sim.params.dt; n++; }
    if (n >= 600) acc = 0;
    sampleScope();
  }
  placeCamera();
  syncScene();
  renderer.render(scene, camera);
  panelT += real;
  if (panelT > 0.15) { panelT = 0; updatePanel(); renderLog(); drawScope(); }
  requestAnimationFrame(frame);
}

const ro = new ResizeObserver(() => {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
});
ro.observe(stage);

/* ---------- 操作 ---------- */
$('preset').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');
$('preset').value = ui.preset;
$('preset').addEventListener('change', (e) => { ui.preset = e.target.value; renderPresetOpts(); build(); });
$('rebuild').addEventListener('click', build);
$('play').addEventListener('click', () => { ui.playing = !ui.playing; $('play').textContent = ui.playing ? '一時停止' : '再生'; });
$('waves').addEventListener('click', () => {
  ui.waves = !ui.waves;
  $('waves').textContent = ui.waves ? '波面 表示中' : '波面 非表示';
  $('waves').setAttribute('aria-pressed', String(ui.waves));
});
bindSlider('speed', (v) => { ui.speed = v; }, (v) => `${v}×`);
$('add').addEventListener('click', () => {
  const r = Math.random;
  for (let tries = 0; tries < 200; tries++) {
    const radius = 1 + r() * 0.8, center = [(r() - 0.5) * 14, (r() - 0.5) * 6, (r() - 0.5) * 14];
    if (sim.structures.some((s) => Math.hypot(s.center[0] - center[0], s.center[1] - center[1], s.center[2] - center[2]) < s.radius + radius + 1.2)) continue;
    const s = sim.addStructure({ center, radius, freq: 0.5 + r() * 0.2, openIn: 0.5 + r() * 0.6, openOut: 0.5 + r() * 0.6, rigidity: 0.6 + r() * 2 });
    makeVis(s); select(s.id); return;
  }
});

renderPresetOpts();
build();
renderGlobals();
requestAnimationFrame(frame);
}
