/**
 * 2つの S — ビュー
 * sev-model.js の公開 API（addStructure・moveStructure・addProbe・step・on）だけを使う。
 * 描画は x-y 平面の正面図（z 成分は描かない）。手の入力はプローブとしてモデルに渡す。
 */
import { SEVSimulation } from './sev-model.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CSS_COL = { '影響': '#8fd3ff', '偏り': '#7fa3c4', '支配': '#ff5c8a', '結び付き': '#ffffff', '対立': '#ffa05c', 'なし': '#6f8fae' };
const EV_COL = { ...CSS_COL, '暴発': '#ff5c8a', '反撃': '#ff5c8a', '反発': '#8fd3ff', '支配解除': '#9bb6cf', '解消': '#9bb6cf', '構造生成': '#ffffff', '分解': '#9bb6cf' };
const S_COL = { A: '#8fd3ff', B: '#ff5c8a' };

/* ---------- 場面 ---------- */
const SCENES = {
  sym: {
    label: '対称：影響', d: 5.2,
    note: '通過性の釣り合った 2 つ。互いに周期を保ったまま、交換だけが続く。',
    a: { freq: 0.55, V: [0, 1, 0], phase: 0 },
    b: { freq: 0.6, V: [0, 1, 0.3], phase: 1.2 },
  },
  asym: {
    label: '非対称：支配', d: 5.2,
    note: 'A は出す一方（out 大・in 小）、B は受ける一方。B の周期が A に上書きされる。',
    a: { freq: 0.55, V: [0, 1, 0], phase: 0, openOut: 1.6, openIn: 0.2, rigidity: 4 },
    b: { freq: 0.6, V: [0, 1, 0.3], phase: 1.2, openOut: 0.2, openIn: 1.6 },
  },
  conflict: {
    label: '対立', d: 3.8,
    note: 'V が強く定まり、圧力の容量が小さい 2 つを近づける。序盤に暴発と反撃の応酬が起きる。',
    a: { freq: 0.55, V: [0, 1, 0], openOut: 1.8, openIn: 1.2, rigidity: 8, pressureCapacity: 1.2 },
    b: { freq: 0.7, V: [1, 0, 0], openOut: 1.8, openIn: 1.2, rigidity: 8, pressureCapacity: 1.2 },
  },
  bond: {
    label: '結び付き', d: 5.2,
    note: '同じ振動数で位相だけずらす。交換が釣り合い、安定するまで 40 秒ほどかかる（再生速度を上げると早い）。',
    a: { freq: 0.6, V: [0, 1, 0], openIn: 0.8, openOut: 0.8, phase: 0 },
    b: { freq: 0.6, V: [0, 1, 0], openIn: 0.8, openOut: 0.8, phase: 1.5 },
  },
};
const MODE_NOTE = {
  none: '観測窓の上でポインタを動かすと、その動きが S に作用する。止めると作用も止まる。',
  dipole: '磁場：ポインタの速度を磁石の向きと強さにする。S どうしと同じ双極子場が、遅れなく届く。S のそばで一定のリズムで振ると、その S の V と周期を奪える。',
  force: '力：ポインタの近くにある点を、動かした向きへ直接押す（通過性 in を掛ける）。点をはじく・止めるといった操作ができる。',
};
const GAIN = { dipole: 0.05, force: 1 };

const ui = { scene: 'sym', playing: true, speed: 1, mode: 'none', gain: 1, lockArmed: false };
const hand = {
  inside: false, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0,
  // ロック（Pointer Lock）中の相対入力
  locked: false, target: null, dx: 0, dy: 0,
  ax: 0, ay: 0, sign: 0, flipT: null, rhythm: 0, msg: '', msgUntil: 0,
};
let sim, A, B, pair, probe;
let trails, waves, scopeBuf, crestSeen, logLines;

/* ---------- 構成 ---------- */
function build() {
  const sc = SCENES[ui.scene];
  sim = new SEVSimulation({ seed: 3 });
  A = sim.addStructure({ label: 'A', center: [-sc.d / 2, 0, 0], ...sc.a });
  B = sim.addStructure({ label: 'B', center: [sc.d / 2, 0, 0], ...sc.b });
  pair = sim.pair(A.id, B.id);
  probe = sim.addProbe({ kind: 'dipole', active: false });
  trails = { [A.id]: [], [B.id]: [] };
  waves = [];
  scopeBuf = [];
  crestSeen = { [A.id]: A.crests, [B.id]: B.crests };
  logLines = [];
  sim.on('*', logEvent);
  $('note').textContent = sc.note;
  renderCards();
  renderGlobals();
  renderLog(true);
}

/* ---------- スライダー ---------- */
const r2 = (v) => +(+v).toFixed(2);
const slider = (id, label, min, max, step, value) =>
  `<div class="slider"><label for="${id}">${label}</label><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"><output id="${id}Out">${r2(value)}</output></div>`;
function bind(id, fn, fmt = r2) {
  const el = $(id);
  el.addEventListener('input', () => { const v = +el.value; $(id + 'Out').textContent = fmt(v); fn(v); });
}
const meter = (id, label) => `<div class="meter"><span>${label}</span><div class="bar"><b id="${id}"></b></div><span id="${id}T"></span></div>`;
function setMeter(id, frac, text, color) {
  const b = $(id); if (!b) return;
  b.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  b.style.background = color ?? '';
  $(id + 'T').textContent = text;
}

const S_SLIDERS = [
  ['freq', '固有振動数 Hz', 0.3, 1.0, 0.01, (s, v) => s.setFreq(v)],
  ['openOut', '通過性（出）', 0, 2.5, 0.05, (s, v) => { s.openOut = v; }],
  ['openIn', '通過性（入）', 0, 2.5, 0.05, (s, v) => { s.openIn = v; }],
  ['rigidity', 'V の定まり', 0.2, 12, 0.1, (s, v) => { s.rigidity = v; }],
  ['pressureCapacity', '圧力の容量', 0.5, 12, 0.1, (s, v) => { s.pressureCapacity = v; }],
];
function renderCards() {
  $('cards').innerHTML = [A, B].map((s) => {
    const k = s.label;
    return `<div class="card"><h3 style="color:${S_COL[k]}">${esc(k)}</h3>` +
      meter(`${k}E`, 'E/Eeq') + meter(`${k}Au`, '自律') + meter(`${k}Pr`, '圧力') + meter(`${k}In`, '手から') +
      `<p class="note" id="${k}Per"></p>` +
      S_SLIDERS.map(([p, l, a, b, st]) => slider(`${k}_${p}`, l, a, b, st, s[p])).join('') + '</div>';
  }).join('');
  for (const s of [A, B]) for (const [p, , , , , fn] of S_SLIDERS) bind(`${s.label}_${p}`, (v) => fn(s, v));
  $('relMeters').innerHTML = meter('fAB', 'A → B 交換') + meter('fBA', 'B → A 交換') + meter('mBal', '釣合') + meter('mSta', '安定') + meter('mBond', '結び付き');
}
function setDistance(v) {
  sim.moveStructure(A.id, [-v / 2, 0, 0]);
  sim.moveStructure(B.id, [v / 2, 0, 0]);
  waves = [];
}
function updateDelayLine() {
  const d = B.center[0] - A.center[0], c = sim.params.propagationSpeed, delay = d / c;
  const ratio = (s) => (delay * s.freq).toFixed(2);
  const lean = delay * (A.freq + B.freq) / 2;
  const hint = lean < 0.45 ? '半周期より短い → 同じ位相に揃いやすい' : lean <= 0.55 ? '半周期前後 → 揃う向きの境目' : '半周期より長い → 逆位相に揃いやすい';
  $('delayLine').textContent = `遅れ r/c = ${delay.toFixed(2)} s ＝ A の周期の ${ratio(A)}・B の周期の ${ratio(B)}（${hint}）。場の強さは r³ にほぼ反比例。`;
}
function renderGlobals() {
  const d = B.center[0] - A.center[0];
  $('globals').innerHTML = slider('g_d', '距離', 2.6, 12, 0.1, d) +
    slider('g_coupling', '場の強さ κ', 0, 300, 5, sim.params.coupling) +
    slider('g_c', '伝わる速さ c', 1, 20, 0.5, sim.params.propagationSpeed);
  bind('g_d', setDistance);
  bind('g_coupling', (v) => sim.setParam('coupling', v));
  bind('g_c', (v) => sim.setParam('propagationSpeed', v));
}

/* ---------- 計器 ---------- */
function updatePanel() {
  $('clock').textContent = `t = ${sim.t.toFixed(1)} s`;
  updateDelayLine();
  const st = pair.state, dom = pair.dominant ? sim.get(pair.dominant).label : null;
  $('stName').textContent = st;
  $('stName').style.color = CSS_COL[st];
  $('stSub').textContent = sim.t < sim.params.warmup ? '（最初の 4 秒は判定しない）'
    : dom && (st === '支配' || st === '偏り') ? `${dom} が優位` : '';
  const f = (x) => Math.min(1, x / 0.12);
  setMeter('fAB', f(pair.flux.ab), pair.flux.ab.toFixed(3), S_COL.A);
  setMeter('fBA', f(pair.flux.ba), pair.flux.ba.toFixed(3), S_COL.B);
  setMeter('mBal', pair.balance, pair.balance.toFixed(2));
  setMeter('mSta', pair.stability, pair.stability.toFixed(2));
  const bp = pair.bonded ? 1 : pair.bondTimer / sim.params.bondTime;
  setMeter('mBond', bp, pair.bonded ? '成立' : `${Math.round(bp * 100)}%`, '#ffffff');
  for (const s of [A, B]) {
    const k = s.label, pr = s.pressure / s.pressureCapacity;
    setMeter(`${k}E`, s.E / s.Eeq / 2, (s.E / s.Eeq).toFixed(2));
    setMeter(`${k}Au`, s.autonomy, s.autonomy.toFixed(2), s.autonomy < 0.6 ? '#ff5c8a' : null);
    setMeter(`${k}Pr`, pr, s.pressure.toFixed(1), pr > 0.7 ? '#ff5c8a' : null);
    setMeter(`${k}In`, Math.min(1, s.inputFlux / 0.3), s.inputFlux.toFixed(2), '#ffa05c');
    $(`${k}Per`).textContent = `周期 ${s.period.toFixed(2)} s（固有 ${(1 / s.freq).toFixed(2)} s）`;
  }
}

function logEvent(e) {
  const nm = (id) => sim.get(id)?.label ?? id;
  const who = e.members ? e.members.map(nm).join('・') : `${nm(e.a)}${e.b != null ? ' → ' + nm(e.b) : ''}`;
  const last = logLines[0];
  if (last && last.type === e.type && last.who === who && e.t - last.t < 1.5) { last.n++; last.t = e.t; }
  else logLines.unshift({ t: e.t, type: e.type, who, n: 1 });
  logLines = logLines.slice(0, 40);
  logDirty = true;
}
let logDirty = true;
function renderLog(force) {
  if (!logDirty && !force) return; logDirty = false;
  $('log').innerHTML = logLines.length ? logLines.map((l) =>
    `<div>${l.t.toFixed(1)}s　<b style="color:${EV_COL[l.type] ?? '#eef6ff'};font-weight:600">${esc(l.type)}</b>　${esc(l.who)}${l.n > 1 ? ` ×${l.n}` : ''}</div>`).join('')
    : '<div>まだ何も起きていない。</div>';
}

/* ---------- 観測窓（2D 正面図） ---------- */
const cv = $('cv'), g = cv.getContext('2d');
let view = { sc: 40, ox: 0, oy: 0 };
const X = (x) => view.ox + x * view.sc, Y = (y) => view.oy - y * view.sc;

function fit() {
  if (drag) return;   // ドラッグ中は縮尺を固定（動かすと縮尺が変わって暴れるため）
  const W = cv.clientWidth, H = cv.clientHeight;
  const d = B.center[0] - A.center[0], r = Math.max(A.radius, B.radius);
  view.sc = Math.min(W / (d + 2 * r + 3), H / (2 * r + 4.5));
  view.ox = W / 2; view.oy = H * 0.55;
}

function arrow(x1, y1, x2, y2, w, col) {
  const a = Math.atan2(y2 - y1, x2 - x1), h = 6 + w * 1.5;
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = w;
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2 - Math.cos(a) * h * 0.8, y2 - Math.sin(a) * h * 0.8); g.stroke();
  g.beginPath(); g.moveTo(x2, y2);
  g.lineTo(x2 - Math.cos(a - 0.45) * h, y2 - Math.sin(a - 0.45) * h);
  g.lineTo(x2 - Math.cos(a + 0.45) * h, y2 - Math.sin(a + 0.45) * h); g.fill();
}

function draw() {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  fit();
  g.fillStyle = '#0a2540'; g.fillRect(0, 0, W, H);

  // 波面：振動の山ごとに、中心から速さ c で広がる
  const c = sim.params.propagationSpeed, hs = sim.params.historySeconds;
  waves = waves.filter((w) => sim.t - w.t0 < hs);
  for (const w of waves) {
    const age = sim.t - w.t0, r = age * c * view.sc;
    if (r < 2) continue;
    g.strokeStyle = w.col; g.globalAlpha = 0.28 * (1 - age / hs) * Math.min(1, w.k);
    g.lineWidth = 1.5; g.beginPath(); g.arc(X(w.x), Y(w.y), r, 0, Math.PI * 2); g.stroke();
  }
  g.globalAlpha = 1;

  // 関係：中心どうしを結ぶ線と、方向別の交換量の矢印
  const col = CSS_COL[pair.state];
  g.setLineDash(pair.state === 'なし' ? [4, 6] : []);
  g.strokeStyle = col; g.lineWidth = pair.bonded ? 3 : 1.2; g.globalAlpha = 0.7;
  g.beginPath(); g.moveTo(X(A.center[0] + A.radius), Y(0)); g.lineTo(X(B.center[0] - B.radius), Y(0)); g.stroke();
  g.setLineDash([]); g.globalAlpha = 1;
  const x1 = X(A.center[0] + A.radius) + 10, x2 = X(B.center[0] - B.radius) - 10;
  if (x2 - x1 > 40) {
    const w = (f) => Math.min(10, 0.6 + f * 70);
    arrow(x1, Y(0) - 14, x2, Y(0) - 14, w(pair.flux.ab), S_COL.A);
    arrow(x2, Y(0) + 14, x1, Y(0) + 14, w(pair.flux.ba), S_COL.B);
  }

  for (const s of [A, B]) {
    const k = s.label, cx = X(s.center[0]), cy = Y(s.center[1]), R = s.radius * view.sc;
    // 境界と圧力
    g.fillStyle = '#0f3157'; g.strokeStyle = 'rgba(143,211,255,.45)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill(); g.stroke();
    const pr = Math.min(1, s.pressure / s.pressureCapacity);
    if (pr > 0.02) {
      g.strokeStyle = '#ff5c8a'; g.lineWidth = 4;
      g.beginPath(); g.arc(cx, cy, R + 5, -Math.PI / 2, -Math.PI / 2 + pr * Math.PI * 2); g.stroke();
    }
    // 振動軸 V（x-y への投影）と平衡振幅
    const vx = s.V[0], vy = s.V[1], vl = Math.hypot(vx, vy) || 1;
    g.strokeStyle = 'rgba(238,246,255,.5)'; g.lineWidth = 1; g.setLineDash([5, 6]);
    g.beginPath(); g.moveTo(cx - vx / vl * R, cy + vy / vl * R); g.lineTo(cx + vx / vl * R, cy - vy / vl * R); g.stroke();
    g.setLineDash([]);
    const a = s.ampEq * view.sc;
    g.strokeStyle = 'rgba(238,246,255,.6)'; g.lineWidth = 2;
    for (const sg of [1, -1]) {
      const px = cx + sg * vx * a, py = cy - sg * vy * a;
      g.beginPath(); g.moveTo(px - vy / vl * 6, py - vx / vl * 6); g.lineTo(px + vy / vl * 6, py + vx / vl * 6); g.stroke();
    }
    g.fillStyle = '#9bb6cf'; g.beginPath(); g.arc(cx, cy, 2.5, 0, Math.PI * 2); g.fill();
    // 軌跡と点
    const tr = trails[s.id];
    g.strokeStyle = S_COL[k]; g.lineWidth = 1.5;
    for (let i = 1; i < tr.length; i++) {
      g.globalAlpha = i / tr.length * 0.6;
      g.beginPath(); g.moveTo(X(tr[i - 1][0]), Y(tr[i - 1][1])); g.lineTo(X(tr[i][0]), Y(tr[i][1])); g.stroke();
    }
    g.globalAlpha = 1;
    const p = s.position, rr = 7 + s.burst * 3;
    g.fillStyle = s.burst > 0.1 ? '#ff5c8a' : '#eef6ff';
    g.shadowColor = S_COL[k]; g.shadowBlur = 16;
    g.beginPath(); g.arc(X(p[0]), Y(p[1]), rr, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    // ラベル
    g.fillStyle = S_COL[k]; g.font = '600 18px "Hanken Grotesk", system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText(k, cx, cy - R - 14);
    g.fillStyle = '#9bb6cf'; g.font = '13px "Hanken Grotesk", system-ui, sans-serif';
    g.fillText(`自律 ${s.autonomy.toFixed(2)}`, cx, cy + R + 22);
  }

  // 手
  if (ui.mode !== 'none' && (hand.inside || hand.locked)) {
    const hx = X(hand.x), hy = Y(hand.y), sp = Math.hypot(hand.vx, hand.vy);
    g.strokeStyle = '#ffa05c'; g.lineWidth = 2;
    if (ui.mode === 'force') {
      g.globalAlpha = 0.35; g.beginPath(); g.arc(hx, hy, A.radius * view.sc, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
    }
    g.fillStyle = '#ffa05c'; g.beginPath(); g.arc(hx, hy, 6, 0, Math.PI * 2); g.fill();
    if (sp > 0.05) {
      const L = Math.min(90, sp * 10);
      arrow(hx, hy, hx + hand.vx / sp * L, hy - hand.vy / sp * L, 2.5, '#ffa05c');
    }
  }
}

/* オシロスコープ */
const scope = $('scope'), sg2 = scope.getContext('2d');
function drawScope() {
  const W = scope.clientWidth, H = scope.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
  if (scope.width !== Math.round(W * dpr)) { scope.width = Math.round(W * dpr); scope.height = Math.round(H * dpr); }
  sg2.setTransform(dpr, 0, 0, dpr, 0, 0);
  sg2.clearRect(0, 0, W, H);
  sg2.strokeStyle = '#1d4672'; sg2.lineWidth = 1; sg2.beginPath(); sg2.moveTo(0, H / 2); sg2.lineTo(W, H / 2); sg2.stroke();
  if (scopeBuf.length < 2) return;
  const t1 = scopeBuf[scopeBuf.length - 1][0];
  for (const [i, colr] of [[2, S_COL.B], [1, S_COL.A]]) {
    sg2.strokeStyle = colr; sg2.lineWidth = 1.6; sg2.beginPath();
    scopeBuf.forEach((row, j) => { const x = W - (t1 - row[0]) / 10 * W, y = H / 2 - row[i] * H * 0.42; j ? sg2.lineTo(x, y) : sg2.moveTo(x, y); });
    sg2.stroke();
  }
}

/* ---------- 毎ステップの記録 ---------- */
const disp = (s) => (s.x[0] * s.V[0] + s.x[1] * s.V[1] + s.x[2] * s.V[2]) / s.radius;
function record() {
  for (const s of [A, B]) {
    const tr = trails[s.id];
    tr.push([s.position[0], s.position[1]]);
    if (tr.length > 90) tr.shift();
    if (s.crests !== crestSeen[s.id]) {
      crestSeen[s.id] = s.crests;
      waves.push({ x: s.center[0], y: s.center[1], t0: sim.t, col: S_COL[s.label], k: s.openOut * (1 + s.burst) });
    }
  }
  scopeBuf.push([sim.t, disp(A), disp(B)]);
  while (scopeBuf.length && sim.t - scopeBuf[0][0] > 10) scopeBuf.shift();
}

/* ---------- 手の入力 ---------- */
function toWorld(e) {
  const r = cv.getBoundingClientRect();
  return [((e.clientX - r.left) - view.ox) / view.sc, (view.oy - (e.clientY - r.top)) / view.sc];
}
/* 距離のドラッグ：手の入力が「なし」のとき、S をつかんで左右に動かす（2つは中心から対称に動く） */
let drag = null;
const hitS = (x, y) => [A, B].find((s) => Math.hypot(s.center[0] - x, s.center[1] - y) <= s.radius);
function dragTo(x) {
  const v = Math.min(12, Math.max(2.6, Math.abs(x) * 2));
  setDistance(v);
  $('g_d').value = v; $('g_dOut').textContent = r2(v);
}
cv.addEventListener('pointermove', (e) => {
  if (hand.locked) { hand.dx += e.movementX; hand.dy += e.movementY; return; }
  [hand.x, hand.y] = toWorld(e);
  if (drag) { dragTo(hand.x); return; }
  if (ui.mode === 'none' && !ui.lockArmed) cv.classList.toggle('grab', !!hitS(hand.x, hand.y));
  if (!hand.inside) { hand.px = hand.x; hand.py = hand.y; hand.vx = hand.vy = 0; }
  hand.inside = true;
});
cv.addEventListener('pointerdown', (e) => {
  if (hand.locked) return;
  [hand.x, hand.y] = toWorld(e);
  if (ui.mode === 'none' && !ui.lockArmed && hitS(hand.x, hand.y)) {
    drag = true; cv.setPointerCapture(e.pointerId); cv.classList.add('grabbing');
    return;
  }
  if (ui.lockArmed && e.pointerType === 'mouse') {
    const d = (s) => Math.hypot(s.center[0] - hand.x, s.center[1] - hand.y);
    lockOn(d(A) <= d(B) ? 'A' : 'B');
    return;
  }
  hand.px = hand.x; hand.py = hand.y; hand.vx = hand.vy = 0; hand.inside = true;
});
for (const t of ['pointerleave', 'pointercancel']) cv.addEventListener(t, () => { if (!hand.locked) hand.inside = false; });

/* ロック：クリックした S に手を貼り付け、移動量（movementX/Y）だけを使う */
const say = (m) => { hand.msg = m; hand.msgUntil = performance.now() + 4000; };
async function lockOn(label) {
  hand.target = label;
  try {
    await cv.requestPointerLock({ unadjustedMovement: true });   // OS のポインタ加速を切った生の移動量
  } catch {
    try { await cv.requestPointerLock(); }                        // 未対応なら加速付きで
    catch { hand.target = null; say('この環境ではポインタのロックが使えない'); }
  }
}
document.addEventListener('pointerlockchange', () => {
  hand.locked = document.pointerLockElement === cv;
  hand.dx = hand.dy = 0; hand.vx = hand.vy = 0; hand.flipT = null; hand.rhythm = 0; hand.sign = 0;
  if (!hand.locked) { hand.target = null; hand.inside = false; }
});
document.addEventListener('pointerlockerror', () => { hand.target = null; say('ポインタのロックが断られた'); });

/* 手のリズム：振りの主な軸で速度の符号が変わる間隔から（シミュレーション時間で測る） */
function trackRhythm(real) {
  const k = 1 - Math.exp(-real / 1);
  hand.ax += (Math.abs(hand.vx) - hand.ax) * k;
  hand.ay += (Math.abs(hand.vy) - hand.ay) * k;
  const v = hand.ax >= hand.ay ? hand.vx : hand.vy;
  if (hand.flipT !== null && sim.t - hand.flipT > 3) { hand.rhythm = 0; hand.flipT = null; }
  if (Math.abs(v) < 0.3) return;
  const sg = Math.sign(v);
  if (sg !== hand.sign) {
    if (hand.flipT !== null && sim.t - hand.flipT > 0.05) {
      const f = 0.5 / (sim.t - hand.flipT);
      hand.rhythm = hand.rhythm ? 0.7 * hand.rhythm + 0.3 * f : f;
    }
    hand.flipT = sim.t; hand.sign = sg;
  }
}
const endDrag = () => { if (drag) { drag = null; cv.classList.remove('grabbing'); } };
cv.addEventListener('pointercancel', endDrag);
cv.addEventListener('pointerup', (e) => {
  endDrag(); if (e.pointerType !== 'mouse') hand.inside = false; });

function updateHand(real) {
  if (hand.locked && hand.target) {
    const s = hand.target === 'A' ? A : B;
    if (real > 0) {
      const k = 1 - Math.exp(-real / 0.06);
      hand.vx += (hand.dx / view.sc / real - hand.vx) * k;
      hand.vy += (-hand.dy / view.sc / real - hand.vy) * k;
      hand.dx = hand.dy = 0;
      if (ui.playing) trackRhythm(real);
    }
    // 力は点そのものに、磁場は境界のすぐ上から当てる
    const pos = ui.mode === 'force' ? [s.position[0], s.position[1], 0] : [s.center[0], s.center[1] + s.radius + 0.5, 0];
    [hand.x, hand.y] = pos;
    probe.active = ui.mode !== 'none';
    probe.kind = ui.mode === 'none' ? 'dipole' : ui.mode;
    probe.position = pos;
    const gk = (GAIN[ui.mode] ?? 0) * ui.gain;
    probe.moment = [hand.vx * gk, hand.vy * gk, 0];
    return;
  }
  if (real > 0) {
    const k = 1 - Math.exp(-real / 0.06);
    hand.vx += ((hand.x - hand.px) / real - hand.vx) * k;
    hand.vy += ((hand.y - hand.py) / real - hand.vy) * k;
  }
  hand.px = hand.x; hand.py = hand.y;
  probe.active = ui.mode !== 'none' && hand.inside;
  if (!probe.active) return;
  probe.kind = ui.mode;
  probe.position = [hand.x, hand.y, 0];
  const gk = GAIN[ui.mode] * ui.gain;
  probe.moment = [hand.vx * gk, hand.vy * gk, 0];
}

/* ---------- ループ ---------- */
let last = performance.now(), acc = 0, panelT = 0, stepN = 0;
function frame(now) {
  const real = Math.min(0.1, (now - last) / 1000); last = now;
  updateHand(real);
  if (ui.playing) {
    acc += real * ui.speed;
    let n = 0;
    while (acc >= sim.params.dt && n < 1200) {
      sim.step(); acc -= sim.params.dt; n++;
      if (++stepN % 4 === 0) record();
    }
    if (n >= 1200) acc = 0;
  }
  draw();
  panelT += real;
  if (panelT > 0.15) { panelT = 0; updatePanel(); renderLog(); drawScope(); }
  $('hint').textContent = hintText();
  requestAnimationFrame(frame);
}

function hintText() {
  if (performance.now() < hand.msgUntil) return hand.msg;
  if (hand.locked && hand.target) {
    const s = hand.target === 'A' ? A : B;
    const r = hand.rhythm ? `${hand.rhythm.toFixed(2)} Hz` : '—';
    return `ロック中：${s.label} に手を当てている　手のリズム ${r}（${s.label} の固有 ${s.freq.toFixed(2)} Hz）　Esc で解除`;
  }
  if (ui.lockArmed) return '揺らしたい S をクリックしてロック';
  return ui.mode !== 'none' && !hand.inside ? 'ポインタを観測窓の上で動かす' : '';
}

/* ---------- 操作 ---------- */
$('scene').innerHTML = Object.entries(SCENES).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join('');
$('scene').addEventListener('change', (e) => { ui.scene = e.target.value; build(); });
$('rebuild').addEventListener('click', build);
$('play').addEventListener('click', () => { ui.playing = !ui.playing; $('play').textContent = ui.playing ? '一時停止' : '再生'; });
bind('speed', (v) => { ui.speed = v; }, (v) => `${v}×`);
bind('gain', (v) => { ui.gain = v; });
for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', () => {
    ui.mode = b.dataset.mode;
    for (const o of document.querySelectorAll('[data-mode]')) o.setAttribute('aria-pressed', String(o === b));
    $('modeNote').textContent = MODE_NOTE[ui.mode];
    cv.classList.toggle('hand', ui.mode !== 'none');
    cv.classList.remove('grab');
  });
}

const setMode = (m) => document.querySelector(`[data-mode="${m}"]`).click();
$('lockBtn').addEventListener('click', () => {
  ui.lockArmed = !ui.lockArmed;
  $('lockBtn').setAttribute('aria-pressed', String(ui.lockArmed));
  if (ui.lockArmed && ui.mode === 'none') setMode('force');
  if (!ui.lockArmed && hand.locked) document.exitPointerLock();
});

build();
requestAnimationFrame(frame);
