/**
 * SEV Loop シミュレーション — モデル層
 * ------------------------------------------------------------
 * 汎用VEL理論（SEV Loop OS）の用語を、三次元空間の振動子モデルに対応させる。
 * DOM にもビューにも依存しない。ブラウザでも Node.js (ESM) でも単体で動く。
 *
 *  S（動的構造体）  … 中心 center・境界半径 radius を持つ領域の中で振動する点
 *  E（エネルギー）  … 点の振動エネルギー  ½|v|² + ½ω0²|x|²（x は中心からの変位）
 *  V（方向）        … 振動軸を表す単位ベクトル。自己駆動はこの軸に沿って働く
 *  L（ループ）      … 自己維持振動（リミットサイクル）。E は動的平衡 Eeq に戻ろうとする
 *  E1（揺れ）       … E の変化率 |dE/dt| / Eeq（連続量）
 *  E2（切り替え）   … V の向きの変化率 |dV/dt|（rad/s、連続量）
 *  通過性           … 境界の開き。openOut（外へ揺れを出す）・openIn（内へ通す）
 *  伝播             … 振動する点を「振動する磁気双極子」とみなし、その場が速さ c で
 *                     遅れて届く（遅延双極子場）。届いた場が相手の点を揺らす
 *  Eの交換          … 相手の場が自分にする仕事率 P = a_ext · v の強さ（flux）
 *  自律             … 自分の固有周期を保っている度合い（autonomy 0..1）
 *  影響 / 支配      … 交換が釣り合っている／一方に偏り、相手の V を変える圧力がある
 *  結び付き         … 自律を保ったまま、釣り合った交換が安定して続いた関係
 *  構造生成         … 結び付きの連結成分を、それらを内包する新しい S（複合S）とみなす。
 *                     結び付きがほどけると元の S に戻る
 *  暴発 / 反発 / 反撃 / 対立 … 圧力が容量を超えると暴発（強い揺れを放出）。受けた側は
 *                     反発（反転・押し返し）、余力がなければ反撃（自分も暴発）。
 *                     暴発と反発が向き合う関係を対立とする
 *  外部入力（プローブ）… S ではない外からの作用。位置 position と強さのベクトル moment を
 *                     外側（人の操作など）が毎フレーム書き換える。一方通行で、遅れなく届く。
 *                     kind 'dipole' … 磁石のように双極子場を出す（S どうしの場と同じ形）
 *                     kind 'force'  … 近くの点を moment の向きに直接押す（手で触るイメージ）
 */

export const DEFAULTS = Object.freeze({
  dt: 1 / 240,              // 積分ステップ（秒）
  propagationSpeed: 6,      // c：揺れが伝わる速さ（空間単位/秒）
  coupling: 120,            // κ：場の強さ
  softening: 0.8,           // 近距離での発散を抑える
  historySeconds: 8,        // 遅延のために保持する過去（これより遠い相手は届かない）
  wallStiffness: 300,       // 境界の硬さ
  perpDamping: 1.5,         // 振動軸 V に垂直な成分の減衰
  selfDrive: 1.2,           // 動的平衡へ戻す強さ
  alignRate: 25,            // 受けた場の軸へ V が寄る速さ
  emaTime: 2,               // 交換量を平均する時間（秒）
  fluxThreshold: 0.02,      // これ未満の交換は「関係なし」
  dominanceRatio: 2.5,      // 交換の偏りがこの比を超えると偏り/支配
  pressureForDomination: 0.03,
  autonomyTolerance: 0.06,  // 周期のずれの許容（相対）
  autonomyForBond: 0.6,
  balanceForBond: 0.4,
  stabilityForBond: 0.55,
  bondTime: 5,              // 結び付きに必要な継続時間（秒）
  dissolveTime: 4,          // 結び付きがほどけるまでの猶予（秒）
  pressureGain: 12,
  pressureRelax: 3,
  burstDuration: 1.2,
  burstStrength: 3,
  reactThreshold: 0.05,
  conflictWindow: 4,
  stateHold: 1.5,           // 関係の状態が確定するまでの継続時間（秒）
  warmup: 4,                // この時間までは関係を判定しない（初期の過渡）
  seed: 1,
});

/* ---------- 小さなベクトル関数（配列 [x,y,z]） ---------- */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** 再現可能な乱数（mulberry32） */
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randomUnit = (r) => {
  const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
  return [s * Math.cos(a), s * Math.sin(a), z];
};

/* ---------- 動的構造体 S ---------- */
export class Structure {
  constructor(id, o, sim) {
    const r = sim.random;
    this.id = id;
    this.label = o.label ?? `S${id}`;
    this.center = [...(o.center ?? [0, 0, 0])];
    this.radius = o.radius ?? 1.5;
    this.freq = o.freq ?? 0.6;                       // 固有振動数 (Hz)
    this.omega0 = 2 * Math.PI * this.freq;
    const amp = (o.amplitude ?? 0.5) * this.radius;  // 平衡時の振幅
    this.Eeq = 0.5 * (this.omega0 * amp) ** 2;       // 動的平衡状態
    this.ampEq = amp;
    this.V = norm(o.V ?? randomUnit(r));
    this.rigidity = o.rigidity ?? 1;                 // V の定まりの強さ
    this.openIn = o.openIn ?? 0.8;
    this.openOut = o.openOut ?? 0.8;
    this.pressureCapacity = o.pressureCapacity ?? 6;
    this.color = o.color ?? null;

    const ph = o.phase ?? r() * Math.PI * 2;
    this.x = scale(this.V, amp * Math.cos(ph));
    this.v = scale(this.V, -amp * this.omega0 * Math.sin(ph));
    this.E = this.energy();
    this.E1 = 0; this.E2 = 0;
    this.pressure = 0;
    this.period = 1 / this.freq;
    this.autonomy = 1;
    this.burst = 0;          // 暴発中の放出増幅（0..）
    this.cooldown = 0;       // 次に暴発できる時刻
    this.rigidBoost = 0;     // 反発中の一時的な硬さ
    this.crests = 0;         // 振動の山を数える（ビューの波面表示用）
    this.parent = null;      // 内包する複合S の id
    this.inputFlux = 0;      // 外部入力から受けている交換量
    this._lastS = dot(this.x, this.V);
    this._lastCross = null;
    this._ext = [0, 0, 0];

    const n = Math.ceil(sim.params.historySeconds / sim.params.dt) + 2;
    this.hist = new Float32Array(n * 3);   // 放出する双極子 m(t) の履歴
  }
  /** 固有振動数を変える（平衡振幅の半径比は保つ） */
  setFreq(f) {
    const ratio = this.ampEq / this.radius;
    this.freq = f;
    this.omega0 = 2 * Math.PI * f;
    this.ampEq = ratio * this.radius;
    this.Eeq = 0.5 * (this.omega0 * this.ampEq) ** 2;
  }
  energy() { return 0.5 * dot(this.v, this.v) + 0.5 * this.omega0 ** 2 * dot(this.x, this.x); }
  get position() { return add(this.center, this.x); }
  get capacity() { return (4 / 3) * Math.PI * this.radius ** 3; }
  get density() { return this.E / this.capacity; }
  /** 外へ放つ双極子（揺れ）。通過性 openOut と暴発で増える */
  dipole() { return scale(this.x, this.openOut * (1 + this.burst)); }
}

/* ---------- シミュレーション ---------- */
export class SEVSimulation {
  constructor(params = {}) {
    this.params = { ...DEFAULTS, ...params };
    this.random = rng(this.params.seed);
    this.t = 0;
    this.step_ = 0;
    this.structures = [];
    this._byId = new Map();
    this.pairs = new Map();       // "i|j"（i<j）→ 関係
    this.composites = new Map();  // key → 複合S
    this.events = [];
    this.listeners = new Map();
    this._pendingBursts = [];
    this._nextId = 1;
    this.probes = [];             // 外部入力
  }

  /* --- 構成 --- */
  addStructure(o = {}) {
    const s = new Structure(this._nextId++, o, this);
    this.structures.push(s);
    this._byId.set(s.id, s);
    for (const other of this.structures) if (other !== s) this._makePair(other, s);
    return s;
  }
  removeStructure(id) {
    this.structures = this.structures.filter((s) => s.id !== id);
    this._byId.delete(id);
    for (const k of [...this.pairs.keys()]) {
      const [a, b] = k.split('|').map(Number);
      if (a === id || b === id) this.pairs.delete(k);
    }
  }
  /** S の中心を動かす（関係の距離・遅延も更新する） */
  moveStructure(id, center) {
    const s = this.get(id);
    if (!s) return;
    s.center = [...center];
    for (const p of this.pairs.values()) if (p.a === id || p.b === id) this._geom(p);
  }
  /** 外部入力を足す。返したオブジェクトの position・moment・active を外から書き換えて使う */
  addProbe(o = {}) {
    const pr = {
      kind: o.kind ?? 'dipole', position: [...(o.position ?? [0, 0, 0])], moment: [...(o.moment ?? [0, 0, 0])],
      strength: o.strength ?? 1, reach: o.reach ?? null, active: o.active ?? true,
    };
    this.probes.push(pr);
    return pr;
  }
  removeProbe(pr) { this.probes = this.probes.filter((q) => q !== pr); }
  get(id) { return this._byId.get(id); }
  setParam(k, v) {
    this.params[k] = v;
    if (k === 'propagationSpeed' || k === 'softening') for (const p of this.pairs.values()) this._geom(p);
  }
  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
    return () => this.listeners.get(type).delete(fn);
  }

  _makePair(a, b) {
    const [i, j] = a.id < b.id ? [a, b] : [b, a];
    const p = {
      a: i.id, b: j.id,
      flux: { ab: 0, ba: 0 },        // a→b, b→a の交換量（|P| の平均）
      slow: { ab: 0, ba: 0 }, dev: { ab: 0, ba: 0 },
      push: { ab: 0, ba: 0 },        // 相手の V を変えようとする圧力
      bondTimer: 0, dissolveTimer: 0, bonded: false,
      conflictUntil: -1, lastBurst: { ab: -1e9, ba: -1e9 },
      state: 'なし', dominant: null, balance: 1, stability: 0,
    };
    this._geom(p, i, j);
    this.pairs.set(`${i.id}|${j.id}`, p);
  }
  _geom(p, i = this.get(p.a), j = this.get(p.b)) {
    const d = sub(j.center, i.center);
    const r = len(d);
    p.r = r;
    p.dir = norm(d);                                         // a → b
    p.denom = Math.pow(r * r + this.params.softening ** 2, 1.5);
    p.delay = Math.round(r / this.params.propagationSpeed / this.params.dt);
  }
  pair(i, j) { return this.pairs.get(i < j ? `${i}|${j}` : `${j}|${i}`); }

  _emit(e) {
    const ev = { t: +this.t.toFixed(3), ...e };
    this.events.push(ev);
    if (this.events.length > 500) this.events.shift();
    for (const fn of this.listeners.get(e.type) ?? []) fn(ev);
    for (const fn of this.listeners.get('*') ?? []) fn(ev);
  }

  /** 遅延した双極子場：source の過去 delay ステップ前の揺れが、dir 方向の相手に届く */
  _field(src, p, sign) {
    const P = this.params, n = src.hist.length / 3;
    if (p.delay >= n - 1) return null;          // 履歴より遠い＝まだ届かない
    const idx = ((this.step_ - p.delay) % n + n) % n * 3;
    const m = [src.hist[idx], src.hist[idx + 1], src.hist[idx + 2]];
    const rh = sign > 0 ? p.dir : scale(p.dir, -1);
    const md = dot(m, rh);
    return scale(sub(scale(rh, 3 * md), m), 1 / p.denom);   // (3(m·r̂)r̂ − m)/r³
  }

  /* --- 1 ステップ --- */
  step() {
    const P = this.params, dt = P.dt, S = this.structures;
    const k = Math.exp(-dt / P.emaTime), kSlow = Math.exp(-dt / (P.emaTime * 3));

    // 1) 届いている場を集め、交換量と圧力を測る
    for (const s of S) { s._ext = [0, 0, 0]; s._align = [0, 0, 0]; }
    for (const p of this.pairs.values()) {
      const a = this.get(p.a), b = this.get(p.b);
      for (const [src, dst, key, sign] of [[a, b, 'ab', 1], [b, a, 'ba', -1]]) {
        const B = this._field(src, p, sign);
        if (!B) continue;
        const acc = scale(B, P.coupling * dst.openIn);
        dst._ext = add(dst._ext, acc);
        const unit = dst.omega0 ** 2 * dst.ampEq;            // 自分の復元力の大きさで正規化
        const bn = scale(acc, 1 / unit);
        dst._align = add(dst._align, scale(bn, dot(bn, dst.V) >= 0 ? 1 : -1));
        const power = Math.abs(dot(acc, dst.v)) / (dst.Eeq * dst.omega0);
        p.flux[key] = k * p.flux[key] + (1 - k) * power;
        p.slow[key] = kSlow * p.slow[key] + (1 - kSlow) * p.flux[key];
        const rel = p.slow[key] > 1e-9 ? Math.abs(p.flux[key] - p.slow[key]) / p.slow[key] : 1;
        p.dev[key] = kSlow * p.dev[key] + (1 - kSlow) * rel;
        const perp = sub(bn, scale(dst.V, dot(bn, dst.V)));
        p.push[key] = k * p.push[key] + (1 - k) * len(perp);
      }
    }

    // 1b) 外部入力（プローブ）：遅れなし・一方通行
    if (this.probes.length) {
      for (const s of S) s._inPow = 0;
      for (const pr of this.probes) {
        if (!pr.active) continue;
        for (const s of S) {
          let acc;
          if (pr.kind === 'force') {
            const q = len(sub(s.position, pr.position)) / (pr.reach ?? s.radius);
            acc = scale(pr.moment, pr.strength * s.openIn * Math.exp(-q * q));
          } else {
            const d = sub(s.center, pr.position), rh = norm(d);
            const denom = Math.pow(dot(d, d) + P.softening ** 2, 1.5);
            const m = pr.moment, md = dot(m, rh);
            acc = scale(sub(scale(rh, 3 * md), m), P.coupling * s.openIn * pr.strength / denom);
          }
          s._ext = add(s._ext, acc);
          const bn = scale(acc, 1 / (s.omega0 ** 2 * s.ampEq));
          s._align = add(s._align, scale(bn, dot(bn, s.V) >= 0 ? 1 : -1));
          s._inPow += Math.abs(dot(acc, s.v)) / (s.Eeq * s.omega0);
        }
      }
      for (const s of S) s.inputFlux = k * s.inputFlux + (1 - k) * s._inPow;
    }

    // 2) 各 S のループを進める
    for (const s of S) {
      const w2 = s.omega0 ** 2;
      const E = s.energy();
      // 自己駆動：E を動的平衡 Eeq に戻す（自律した周期の源）
      const drive = scale(s.v, P.selfDrive * (1 - E / s.Eeq));
      const vPar = scale(s.V, dot(s.v, s.V));
      const damp = scale(sub(s.v, vPar), -P.perpDamping);
      let acc = add(add(scale(s.x, -w2), drive), add(damp, s._ext));
      // 境界：領域の外へは出られない
      const r = len(s.x);
      if (r > s.radius) acc = add(acc, scale(s.x, -P.wallStiffness * (r - s.radius) / r));
      s.v = add(s.v, scale(acc, dt));
      s.x = add(s.x, scale(s.v, dt));

      const E2 = s.energy();
      s.E1 = k * s.E1 + (1 - k) * Math.abs(E2 - s.E) / dt / s.Eeq;
      s.E = E2;

      // V：受けた場の振動軸へ寄っていく（磁化のように）。V が強く定まるほど動きにくい
      const al = s._align, aV = dot(al, s.V);
      const dV = scale(sub(al, scale(s.V, aV)), P.alignRate * Math.abs(aV) / (s.rigidity + s.rigidBoost));
      const oldV = s.V;
      s.V = norm(add(s.V, scale(dV, dt)));
      const ang = Math.acos(Math.min(1, Math.max(-1, dot(oldV, s.V)))) / dt;
      s.E2 = k * s.E2 + (1 - k) * ang;

      // 圧力：V を変えようとする外からの作用の蓄積
      const perp = len(sub(al, scale(s.V, aV)));
      s.pressure += dt * (P.pressureGain * perp - s.pressure / P.pressureRelax);
      s.burst = Math.max(0, s.burst - dt * P.burstStrength / P.burstDuration);
      s.rigidBoost = Math.max(0, s.rigidBoost - dt * 2);

      // 周期：V 方向の変位が上向きに 0 を横切る間隔
      const sv = dot(s.x, s.V);
      if (s._lastS < 0 && sv >= 0) {
        if (s._lastCross !== null) {
          const T = this.t - s._lastCross;
          s.period = 0.7 * s.period + 0.3 * T;
          const d = (s.period * s.freq - 1) / P.autonomyTolerance;
          s.autonomy = Math.exp(-d * d);
        }
        s._lastCross = this.t;
      }
      if (s._lastS > 0 && sv <= 0) s.crests++;
      s._lastS = sv;

      // 暴発：抱えきれない圧力が外へ出る
      if (s.pressure > s.pressureCapacity && this.t >= s.cooldown) this._burst(s, null);

      // 履歴へ（放出する揺れ）
      const n = s.hist.length / 3, idx = (this.step_ % n) * 3, m = s.dipole();
      s.hist[idx] = m[0]; s.hist[idx + 1] = m[1]; s.hist[idx + 2] = m[2];
    }

    this.t += dt;
    this.step_++;
    this._arriveBursts();
    this._relations(dt);
    this._composites();
  }

  /* --- 暴発・反発・反撃 --- */
  _burst(s, cause) {
    const P = this.params;
    s.burst = P.burstStrength;
    s.cooldown = this.t + P.burstDuration * 2.5;
    s.pressure *= 0.2;
    s.v = scale(s.v, 1.4);
    this._emit({ type: cause ? '反撃' : '暴発', a: s.id, b: cause });
    for (const o of this.structures) {
      if (o === s) continue;
      const p = this.pair(s.id, o.id);
      p.lastBurst[s.id === p.a ? 'ab' : 'ba'] = this.t;
      this._pendingBursts.push({
        at: this.t + p.r / P.propagationSpeed, from: s.id, to: o.id,
        strength: s.openOut * P.burstStrength / (1 + p.r * p.r),
      });
    }
  }
  _arriveBursts() {
    const P = this.params, keep = [];
    for (const b of this._pendingBursts) {
      if (b.at > this.t) { keep.push(b); continue; }
      const s = this.get(b.to), src = this.get(b.from);
      if (!s || !src) continue;
      const felt = b.strength * s.openIn;
      if (felt < P.reactThreshold) continue;
      const p = this.pair(b.from, b.to);
      const away = norm(sub(s.center, src.center));
      // 反発：押し返し、必要なら V を反転させ、一時的に硬くなる
      if (dot(s.V, away) < 0) s.V = scale(s.V, -1);
      s.v = add(s.v, scale(away, felt * s.omega0 * s.ampEq));
      s.rigidBoost = Math.min(10, s.rigidBoost + felt * 10);
      s.pressure += felt;
      this._emit({ type: '反発', a: s.id, b: src.id });
      const back = p.lastBurst[s.id === p.a ? 'ab' : 'ba'];
      if (this.t - back < P.conflictWindow) {
        p.conflictUntil = this.t + P.conflictWindow;
      }
      const pushed = p.push[s.id === p.b ? 'ab' : 'ba'];
      if (s.pressure > s.pressureCapacity * 0.5 && pushed >= P.pressureForDomination && this.t >= s.cooldown) {
        this._burst(s, src.id);
        p.conflictUntil = this.t + P.conflictWindow;
        this._emit({ type: '対立', a: src.id, b: s.id });
      }
    }
    this._pendingBursts = keep;
  }

  /* --- 関係の判定 --- */
  _relations(dt) {
    const P = this.params;
    for (const p of this.pairs.values()) {
      const a = this.get(p.a), b = this.get(p.b);
      const fab = p.flux.ab, fba = p.flux.ba, hi = Math.max(fab, fba), lo = Math.min(fab, fba);
      p.balance = hi > 0 ? lo / hi : 1;
      p.stability = Math.exp(-Math.max(p.dev.ab, p.dev.ba) / 0.15);
      const ratio = lo > 1e-9 ? hi / lo : Infinity;
      const recv = fab >= fba ? b : a;
      const push = fab >= fba ? p.push.ab : p.push.ba;
      p.dominant = null;
      if (this.t < P.warmup) continue;

      const bondOk = hi >= P.fluxThreshold && p.balance >= P.balanceForBond &&
        p.stability >= P.stabilityForBond &&
        a.autonomy >= P.autonomyForBond && b.autonomy >= P.autonomyForBond &&
        this.t > p.conflictUntil;

      if (!p.bonded) {
        p.bondTimer = bondOk ? p.bondTimer + dt : Math.max(0, p.bondTimer - dt);
        if (p.bondTimer >= P.bondTime) {
          p.bonded = true; p.dissolveTimer = 0;
          this._emit({ type: '結び付き', a: p.a, b: p.b });
        }
      } else {
        p.dissolveTimer = bondOk ? 0 : p.dissolveTimer + dt;
        if (p.dissolveTimer >= P.dissolveTime) {
          p.bonded = false; p.bondTimer = 0;
          this._emit({ type: '解消', a: p.a, b: p.b });
        }
      }

      let state;
      if (this.t < p.conflictUntil) state = '対立';
      else if (p.bonded) state = '結び付き';
      else if (hi < P.fluxThreshold) state = 'なし';
      else if (ratio >= P.dominanceRatio) {
        p.dominant = fab >= fba ? p.a : p.b;
        state = push >= P.pressureForDomination || recv.autonomy < P.autonomyForBond ? '支配' : '偏り';
      } else state = '影響';
      // 状態の切り替えは一定時間続いたときだけ確定（ちらつき防止）。対立と結び付きは即時
      if (state !== p.state && state !== '対立' && state !== '結び付き' && p.state !== '対立') {
        if (p.candidate !== state) { p.candidate = state; p.candidateTime = 0; }
        p.candidateTime += dt;
        if (p.candidateTime < P.stateHold) { if (p.state === '支配') p.dominant = p.lastDominant; continue; }
      }
      p.candidate = null;
      if (state === '支配' && p.state !== '支配') {
        p.lastDominant = p.dominant;
        this._emit({ type: '支配', a: p.dominant, b: p.dominant === p.a ? p.b : p.a });
      } else if (state !== '支配' && p.state === '支配') {
        const d = p.lastDominant;
        this._emit({ type: '支配解除', a: d, b: d === p.a ? p.b : p.a });
      }
      p.state = state;
    }
  }

  /* --- 構造生成：結び付きの連結成分を複合S とみなす --- */
  _composites() {
    const parent = new Map(this.structures.map((s) => [s.id, s.id]));
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    for (const p of this.pairs.values()) if (p.bonded) parent.set(find(p.a), find(p.b));
    const groups = new Map();
    for (const s of this.structures) {
      const r = find(s.id);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(s);
    }
    const seen = new Set();
    for (const s of this.structures) s.parent = null;
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const key = members.map((m) => m.id).sort((x, y) => x - y).join('+');
      seen.add(key);
      let c = this.composites.get(key);
      if (!c) {
        c = { key, members: members.map((m) => m.id), born: this.t, E1: 0, _E: null };
        this.composites.set(key, c);
        this._emit({ type: '構造生成', members: c.members });
      }
      const Etot = members.reduce((t, m) => t + m.E, 0);
      let ctr = [0, 0, 0], Vs = [0, 0, 0];
      for (const m of members) {
        ctr = add(ctr, scale(m.center, 1 / members.length));
        Vs = add(Vs, scale(m.V, m.E * (dot(m.V, members[0].V) >= 0 ? 1 : -1)));
      }
      c.center = ctr;
      c.radius = Math.max(...members.map((m) => len(sub(m.center, ctr)) + m.radius)) + 0.3;
      c.E = Etot;
      c.V = norm(Vs);
      c.density = Etot / ((4 / 3) * Math.PI * c.radius ** 3);
      if (c._E !== null) c.E1 = 0.98 * c.E1 + 0.02 * Math.abs(Etot - c._E) / this.params.dt / Etot;
      c._E = Etot;
      for (const m of members) m.parent = key;
    }
    for (const key of [...this.composites.keys()]) {
      if (!seen.has(key)) {
        this._emit({ type: '分解', members: this.composites.get(key).members });
        this.composites.delete(key);
      }
    }
  }

  /** 秒数ぶん進める */
  run(seconds) {
    const n = Math.round(seconds / this.params.dt);
    for (let i = 0; i < n; i++) this.step();
    return this;
  }

  /** ビューや解析向けの、純粋なデータの写し */
  snapshot() {
    const r3 = (a) => a.map((x) => +x.toFixed(4));
    return {
      t: this.t,
      params: { ...this.params },
      structures: this.structures.map((s) => ({
        id: s.id, label: s.label, color: s.color,
        center: r3(s.center), radius: s.radius, position: r3(s.position),
        displacement: r3(s.x), V: r3(s.V),
        E: s.E, Eeq: s.Eeq, E1: s.E1, E2: s.E2, density: s.density,
        freq: s.freq, period: s.period, autonomy: s.autonomy,
        pressure: s.pressure, pressureCapacity: s.pressureCapacity,
        rigidity: s.rigidity + s.rigidBoost, openIn: s.openIn, openOut: s.openOut,
        burst: s.burst, crests: s.crests, parent: s.parent, inputFlux: s.inputFlux,
      })),
      probes: this.probes.map((p) => ({ kind: p.kind, position: r3(p.position), moment: r3(p.moment), strength: p.strength, active: p.active })),
      relations: [...this.pairs.values()].map((p) => ({
        a: p.a, b: p.b, distance: p.r, state: p.state, dominant: p.dominant,
        fluxAB: p.flux.ab, fluxBA: p.flux.ba, balance: p.balance, stability: p.stability,
        pressureAB: p.push.ab, pressureBA: p.push.ba,
        bondProgress: p.bonded ? 1 : p.bondTimer / this.params.bondTime,
      })),
      composites: [...this.composites.values()].map((c) => ({
        key: c.key, members: [...c.members], center: r3(c.center), radius: c.radius,
        E: c.E, V: r3(c.V), density: c.density, E1: c.E1, age: this.t - c.born,
      })),
      events: this.events.slice(-50),
    };
  }
}

/* ---------- プリセット ---------- */
export const PRESETS = {
  pendulum: {
    label: '結合振り子（非対称度）',
    note: '2つの S を結合し、結合の非対称度を変えて、それぞれが周期を保つか失うかを見る。',
    build(sim, { asymmetry = 0 } = {}) {
      const a = asymmetry;
      sim.addStructure({ label: 'A', center: [-2.6, 0, 0], freq: 0.55, V: [0, 1, 0], phase: 0,
        openOut: 0.8 * (1 + a), openIn: 0.8 * (1 - 0.75 * a), rigidity: 1 + 3 * a });
      sim.addStructure({ label: 'B', center: [2.6, 0, 0], freq: 0.6, V: [0, 1, 0.3], phase: 1.2,
        openOut: 0.8 * (1 - 0.75 * a), openIn: 0.8 * (1 + a) });
    },
  },
  influence: {
    label: '影響と支配',
    note: '通過性が一方に偏った強い S と、釣り合った S どうしを同じ場に置く。',
    build(sim) {
      sim.addStructure({ label: '強', center: [0, 0, 0], freq: 0.5, V: [0, 1, 0], radius: 1.8,
        openOut: 2.2, openIn: 0.1, rigidity: 6, pressureCapacity: 20 });
      const n = 5;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        sim.addStructure({ label: `周${i + 1}`, center: [Math.cos(ang) * 3.6, (i % 2 ? 0.8 : -0.8), Math.sin(ang) * 3.6],
          freq: 0.6 + 0.05 * i, openIn: 0.6 + 0.25 * i, openOut: 0.6, radius: 1.2 });
      }
      sim.addStructure({ label: '対P', center: [-6.5, 4.5, -8], freq: 0.6, V: [1, 0, 0], openIn: 0.6, openOut: 0.6 });
      sim.addStructure({ label: '対Q', center: [-2, 4.5, -8], freq: 0.62, V: [0, 0, 1], openIn: 0.6, openOut: 0.6 });
    },
  },
  genesis: {
    label: '構造生成（群れ）',
    note: '近い周期の S を散らばせ、結び付きと複合S の成立・分解を見る。',
    build(sim, { count = 12 } = {}) {
      const r = sim.random;
      const placed = [];
      for (let i = 0, tries = 0; i < count && tries < 2000; tries++) {
        const radius = 1 + r() * 0.8;
        const center = [(r() - 0.5) * 13, (r() - 0.5) * 6, (r() - 0.5) * 13];
        if (placed.some((q) => len(sub(q.c, center)) < q.r + radius + 1.2)) continue;
        placed.push({ c: center, r: radius }); i++;
        sim.addStructure({
          center, freq: 0.5 + r() * 0.2, radius,
          openIn: 0.5 + r() * 0.6, openOut: 0.5 + r() * 0.6, rigidity: 0.6 + r() * 2,
          pressureCapacity: 4 + r() * 6,
        });
      }
    },
  },
  conflict: {
    label: '対立',
    note: '強く定まった V を持ち、圧力の容量が小さい 2 つを近づける。',
    build(sim) {
      sim.addStructure({ label: 'X', center: [-1.9, 0, 0], freq: 0.55, V: [0, 1, 0], openOut: 1.8, openIn: 1.2,
        rigidity: 8, pressureCapacity: 1.2 });
      sim.addStructure({ label: 'Y', center: [1.9, 0, 0], freq: 0.7, V: [0, 0, 1], openOut: 1.8, openIn: 1.2,
        rigidity: 8, pressureCapacity: 1.2 });
      sim.addStructure({ label: '傍', center: [0, 0, 5], freq: 0.6, openIn: 0.7, openOut: 0.5 });
    },
  },
};

export function createSimulation(preset = 'genesis', opts = {}, params = {}) {
  const sim = new SEVSimulation(params);
  (PRESETS[preset] ?? PRESETS.genesis).build(sim, opts);
  sim.preset = preset;
  return sim;
}
