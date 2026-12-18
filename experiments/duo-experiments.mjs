// 2つの S の実験一式：node experiments/duo-experiments.mjs [実験名...] > results.json
// 実験名を省くと全部。結果は JSON で標準出力へ。モデルは sev-model.js の公開 API だけを使う。
import { SEVSimulation } from '../sev-model.js';

/* ---------- 場面（duo.js と同じ設定） ---------- */
const SCENES = {
  sym: { d: 5.2, a: { freq: 0.55, V: [0, 1, 0], phase: 0 }, b: { freq: 0.6, V: [0, 1, 0.3], phase: 1.2 } },
  asym: { d: 5.2, a: { freq: 0.55, V: [0, 1, 0], phase: 0, openOut: 1.6, openIn: 0.2, rigidity: 4 }, b: { freq: 0.6, V: [0, 1, 0.3], phase: 1.2, openOut: 0.2, openIn: 1.6 } },
  conflict: { d: 3.8, a: { freq: 0.55, V: [0, 1, 0], openOut: 1.8, openIn: 1.2, rigidity: 8, pressureCapacity: 1.2 }, b: { freq: 0.7, V: [1, 0, 0], openOut: 1.8, openIn: 1.2, rigidity: 8, pressureCapacity: 1.2 } },
  bond: { d: 5.2, a: { freq: 0.6, V: [0, 1, 0], openIn: 0.8, openOut: 0.8, phase: 0 }, b: { freq: 0.6, V: [0, 1, 0], openIn: 0.8, openOut: 0.8, phase: 1.5 } },
};

function make(scene, { params = {}, a = {}, b = {}, d } = {}) {
  const sc = SCENES[scene], dist = d ?? sc.d;
  const sim = new SEVSimulation({ seed: 3, ...params });
  const A = sim.addStructure({ label: 'A', center: [-dist / 2, 0, 0], ...sc.a, ...a });
  const B = sim.addStructure({ label: 'B', center: [dist / 2, 0, 0], ...sc.b, ...b });
  return { sim, A, B, p: sim.pair(A.id, B.id) };
}

const angDeg = (u, v) => Math.acos(Math.min(1, Math.abs(u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) * 180 / Math.PI;
const r = (x, n = 3) => (Number.isFinite(x) ? +x.toFixed(n) : null);

/**
 * secs 秒走らせ、後半（from 秒以降）の統計を取る。
 * 位相差：B の上向きゼロ交差の時刻と、直前の A の上向きゼロ交差の差を A の周期で割った値（0＝同位相、0.5＝逆位相）。
 * R：位相差の集中度（1＝完全に固定、0＝ばらばら＝同期していない）。
 */
function observe(o, secs, { from = secs / 2, hook } = {}) {
  const { sim, A, B, p } = o;
  const ev = []; sim.on('*', (e) => ev.push(e));
  const prev = { A: 0, B: 0 }; let lastA = null;
  const phases = [], states = {}; let n = 0;
  const acc = { pA: 0, pB: 0, auA: 0, auB: 0, fab: 0, fba: 0, eA: 0, eB: 0 };
  let firstBond = null, alignedAt = null;
  const N = Math.round(secs / sim.params.dt);
  for (let i = 0; i < N; i++) {
    hook?.(sim);
    sim.step();
    const vA = A.x[0] * A.V[0] + A.x[1] * A.V[1] + A.x[2] * A.V[2];
    const vB = B.x[0] * B.V[0] + B.x[1] * B.V[1] + B.x[2] * B.V[2];
    if (prev.A < 0 && vA >= 0) lastA = sim.t;
    if (prev.B < 0 && vB >= 0 && lastA !== null && sim.t >= from) phases.push(((sim.t - lastA) / A.period) % 1);
    prev.A = vA; prev.B = vB;
    if (firstBond === null && p.bonded) firstBond = sim.t;
    if (alignedAt === null && angDeg(A.V, B.V) < 10) alignedAt = sim.t;
    if (sim.t >= from && i % 24 === 0) {
      states[p.state] = (states[p.state] ?? 0) + 1; n++;
      acc.pA += A.period; acc.pB += B.period; acc.auA += A.autonomy; acc.auB += B.autonomy;
      acc.fab += p.flux.ab; acc.fba += p.flux.ba; acc.eA += A.E / A.Eeq; acc.eB += B.E / B.Eeq;
    }
  }
  const c = phases.reduce((s, x) => s + Math.cos(2 * Math.PI * x), 0), s = phases.reduce((s, x) => s + Math.sin(2 * Math.PI * x), 0);
  const count = {}; for (const e of ev) count[e.type] = (count[e.type] ?? 0) + 1;
  const share = Object.fromEntries(Object.entries(states).map(([k, v]) => [k, r(v / n, 2)]));
  return {
    periodA: r(acc.pA / n), periodB: r(acc.pB / n), autonomyA: r(acc.auA / n, 2), autonomyB: r(acc.auB / n, 2),
    fluxAB: r(acc.fab / n, 4), fluxBA: r(acc.fba / n, 4), EA: r(acc.eA / n, 2), EB: r(acc.eB / n, 2),
    R: r(Math.hypot(c, s) / (phases.length || 1), 2), phase: r(((Math.atan2(s, c) / (2 * Math.PI)) + 1) % 1, 2),
    finalState: p.state, dominant: p.dominant ? (p.dominant === A.id ? 'A' : 'B') : null, share,
    events: count, firstBond: r(firstBond, 1), alignedAt: r(alignedAt, 1), Vangle: r(angDeg(A.V, B.V), 0),
    timeline: ev.filter((e) => e.type !== '反発').slice(0, 20).map((e) => `${e.t.toFixed(1)} ${e.type}`),
  };
}

/* ---------- 実験 ---------- */
const EXP = {
  // E1：基準の 4 場面
  baseline() {
    return Object.keys(SCENES).map((scene) => ({ scene, ...observe(make(scene), 120, { from: 60 }) }));
  },

  // E2：振動数の差（対称の場面で B の固有振動数を変える）
  detuning() {
    const out = [];
    for (let fb = 0.50; fb <= 0.701; fb += 0.01) {
      const o = observe(make('sym', { b: { freq: fb } }), 160, { from: 80 });
      out.push({ fB: r(fb, 2), df: r(fb - 0.55, 2), beat: r(Math.abs(fb - 0.55) > 1e-9 ? 1 / Math.abs(fb - 0.55) : null, 1), ...pick(o, 'periodA periodB R phase autonomyB share firstBond fluxAB fluxBA') });
    }
    return out;
  },

  // E3：距離と伝わる速さ（同じ振動数 0.6 Hz の 2 つ）。遅れ/周期 で位相がどう決まるか
  delay() {
    const T = 1 / 0.6, out = { distance: [], speed: [] };
    for (let d = 3; d <= 10.01; d += 0.5) {
      const o = observe(make('bond', { d, b: { phase: 1.5 } }), 120, { from: 60 });
      out.distance.push({ d: r(d, 1), c: 6, ratio: r(d / 6 / T, 2), ...pick(o, 'phase R periodA autonomyA fluxAB finalState firstBond') });
    }
    for (const c of [2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 40]) {
      const o = observe(make('bond', { params: { propagationSpeed: c }, b: { phase: 1.5 } }), 120, { from: 60 });
      out.speed.push({ d: 5.2, c, ratio: r(5.2 / c / T, 2), ...pick(o, 'phase R periodA autonomyA fluxAB finalState firstBond') });
    }
    return out;
  },

  // E4：通過性の非対称度（pendulum と同じ式）
  asymmetry() {
    const out = [];
    for (let k = 0; k <= 10; k++) {
      const a = k / 10;
      const o = observe(make('sym', {
        a: { openOut: 0.8 * (1 + a), openIn: 0.8 * (1 - 0.75 * a), rigidity: 1 + 3 * a },
        b: { openOut: 0.8 * (1 - 0.75 * a), openIn: 0.8 * (1 + a), rigidity: 1 },
      }), 240, { from: 60 });
      out.push({ asym: a, ...pick(o, 'periodA periodB autonomyA autonomyB R fluxAB fluxBA share events') });
    }
    return out;
  },

  // E5：V の硬さ × 圧力の容量（対立の場面の配置）
  rigidity() {
    const out = [];
    for (const rig of [1, 2, 4, 8, 16]) for (const cap of [0.6, 1.2, 2.5, 5, 10]) {
      const o = observe(make('conflict', { a: { rigidity: rig, pressureCapacity: cap }, b: { rigidity: rig, pressureCapacity: cap } }), 60, { from: 30 });
      out.push({ rigidity: rig, capacity: cap, bursts: o.events['暴発'] ?? 0, counters: o.events['反撃'] ?? 0, conflicts: o.events['対立'] ?? 0, alignedAt: o.alignedAt, ...pick(o, 'finalState dominant autonomyA autonomyB periodA periodB EA EB') });
    }
    return out;
  },

  // E6：V の向きの組み合わせ（同じ振動数、初期位相差 0.24 周）
  orientation() {
    const AX = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, out = [];
    for (const [va, vb] of [['x', 'x'], ['y', 'y'], ['z', 'z'], ['x', 'y'], ['y', 'z'], ['x', 'z']]) {
      const o = observe(make('bond', { a: { V: AX[va] }, b: { V: AX[vb], phase: 1.5 } }), 120, { from: 60 });
      out.push({ VA: va, VB: vb, ...pick(o, 'phase R periodA alignedAt Vangle fluxAB finalState firstBond') });
    }
    return out;
  },

  // E7：初期位相による違い（B の初期位相を 12 通り）
  initialPhase() {
    const out = [];
    for (const scene of ['bond', 'sym']) for (let k = 0; k < 12; k++) {
      const ph = 2 * Math.PI * k / 12;
      const o = observe(make(scene, { b: { phase: ph } }), 120, { from: 60 });
      out.push({ scene, phase0: r(k / 12, 2), ...pick(o, 'phase R periodA periodB finalState firstBond') });
    }
    return out;
  },

  // E8：手の入力（A を揺らす）。振動数 × 強さ
  hand() {
    const out = [];
    for (const kind of ['force', 'dipole']) for (const g of [0.5, 1, 2]) for (let fh = 0.3; fh <= 1.001; fh += 0.05) {
      const w = 2 * Math.PI * fh, gain = (kind === 'dipole' ? 0.05 : 1) * g;
      const o = make('sym');
      const pr = o.sim.addProbe({ kind });
      const base = kind === 'dipole' ? [-2.6, 2.0, 0] : [-2.6, 0, 0];
      const res = observe(o, 60, {
        from: 30, hook: (sim) => {
          pr.position = [base[0] + Math.sin(w * sim.t), base[1], 0];
          pr.moment = [gain * w * Math.cos(w * sim.t), 0, 0];
        },
      });
      out.push({ kind, gain: g, fh: r(fh, 2), handPeriod: r(1 / fh), captured: Math.abs(res.periodA - 1 / fh) < 0.03, bursts: res.events['暴発'] ?? 0, VAx: r(Math.abs(o.A.V[0]), 2), ...pick(res, 'periodA autonomyA EA') });
    }
    return out;
  },

  // E9：観測の枠（平均化の時間 × 交換の閾値）で結び付きが変わるか
  frame() {
    const out = [];
    for (const [label, scene, mod] of [['結び付き d=5.2', 'bond', {}], ['結び付き d=7', 'bond', { d: 7 }], ['対称 fB=0.60', 'sym', {}], ['対称 fB=0.62', 'sym', { b: { freq: 0.62 } }]])
      for (const ema of [0.5, 1, 2, 4]) for (const th of [0.005, 0.02]) {
        const o = observe(make(scene, { ...mod, params: { emaTime: ema, fluxThreshold: th } }), 120, { from: 60 });
        out.push({ case: label, emaTime: ema, fluxThreshold: th, firstBond: o.firstBond, finalState: o.finalState, R: o.R });
      }
    return out;
  },

  // E10：交換量の正規化と「優位」（強く結合した 2 つ、A=0.55 Hz で B の振動数を変える）
  normalization() {
    const out = [];
    for (const fb of [0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75]) {
      const o = make('conflict', { b: { freq: fb, V: [0, 1, 0] } });
      const { sim, A, B, p } = o;
      let rawAB = 0, rawBA = 0;
      const res = observe(o, 90, {
        from: 45, hook: (s) => { if (s.t >= 45) { rawAB += p.flux.ab * B.Eeq * B.omega0; rawBA += p.flux.ba * A.Eeq * A.omega0; } },
      });
      out.push({ fA: 0.55, fB: fb, judged: res.finalState + (res.dominant ? `(${res.dominant})` : ''), normRatio: r(res.fluxBA / res.fluxAB, 2), rawRatio: r(rawBA / rawAB, 2), lost: res.autonomyA < res.autonomyB ? 'A' : res.autonomyB < res.autonomyA ? 'B' : '-', ...pick(res, 'autonomyA autonomyB periodA periodB') });
    }
    return out;
  },
};

function pick(o, keys) { return Object.fromEntries(keys.split(' ').map((k) => [k, o[k]])); }

const want = process.argv.slice(2);
const result = {};
for (const [name, fn] of Object.entries(EXP)) {
  if (want.length && !want.includes(name)) continue;
  const t0 = Date.now();
  result[name] = fn();
  console.error(`${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
console.log(JSON.stringify(result, null, 1));
