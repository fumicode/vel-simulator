# SEV Loop シミュレータ

汎用VEL理論（SEV Loop OS、2026年12月7日版）の基本定義をもとに、動的構造体 S を「三次元空間の境界内で振動する点」としてモデル化したシミュレーション。

## ファイル

| ファイル | 役割 |
|---|---|
| `sev-model.js` | モデル。DOM 非依存の ES モジュール。ブラウザでも Node.js でも単体で動く |
| `run-model.mjs` | モデル単体の実行例（Node.js） |
| `index.html` / `view.js` | ビュー。Three.js (r128, CDN) で 3D 描画し、計器パネルからモデルを操作 |
| `duo.html` / `duo.js` | 2つの S だけのビュー（2D 正面図）。マウス・タッチの動きを磁場や力として入力できる。ロック（Pointer Lock）モードでは手をクリックした S に貼り付け、マウスの移動量だけを入力にする（公開版では `/duo`） |
| `lp.html` | 理論の作者に宛てた考察ページ。二つの S の動くデモと、見えたこと・問いを平易な言葉でまとめる（公開版では `/lp`） |
| `docs/model.html` | モデル図。S の内部・伝播・1ステップの処理順・関係の判定・暴発・構造生成を SVG で説明（公開版では `/docs/model`） |

## 動かし方

Web 版は Vercel にデプロイしている（`main` への push で自動デプロイ。設定は `vercel.json`、ビルドなしの静的配信）。

```sh
# モデル単体（Node 18 以降）
node run-model.mjs pendulum 40 0     # 結合振り子、非対称度 0
node run-model.mjs pendulum 40 1     # 非対称度 1 → B が周期を失う（支配）
node run-model.mjs genesis 90        # 結び付き・構造生成・分解
node run-model.mjs conflict 30       # 暴発・反撃・対立
node run-model.mjs influence 40      # 影響と支配

# ビュー（ES モジュールなので file:// ではなくローカルサーバーで）
npx serve .    # または python3 -m http.server
```

## モデル API

```js
import { SEVSimulation, createSimulation, PRESETS } from './sev-model.js';

const sim = new SEVSimulation({ coupling: 120, propagationSpeed: 6, seed: 1 });
const a = sim.addStructure({ center: [-2.6, 0, 0], freq: 0.55, V: [0, 1, 0], openOut: 1.2, openIn: 0.5 });
const b = sim.addStructure({ center: [ 2.6, 0, 0], freq: 0.60, openIn: 1.2 });
sim.on('*', (e) => console.log(e));    // 暴発・反発・反撃・対立・支配・結び付き・解消・構造生成・分解
sim.run(30);                            // 30 秒進める（固定刻み dt = 1/240 s）
const snap = sim.snapshot();            // structures / relations / composites / events の純データ
```

外部入力（プローブ）と構成の変更：

```js
const hand = sim.addProbe({ kind: 'dipole' });   // 'dipole'＝磁石のような双極子場 / 'force'＝近くの点を直接押す
hand.position = [x, y, z];                        // 毎フレーム外から書き換える
hand.moment = [mx, my, mz];                       // dipole：双極子の向きと強さ / force：押す加速度
hand.active = true;                               // false の間は作用しない
sim.moveStructure(id, [x, y, z]);                 // S の中心を動かす（距離と遅延も更新）
s.setFreq(0.7);                                   // 固有振動数を変える（Eeq も更新）
```

プローブの作用は遅れなしの一方通行（プローブは場を受けない）。受けた S への交換量は `inputFlux` として `snapshot()` に出る。プローブがなければ計算結果は従来と同じ。

`addStructure` の主なオプション：`center` 中心、`radius` 境界半径、`freq` 固有振動数(Hz)、`amplitude` 平衡振幅（半径比）、`V` 振動軸、`rigidity` V の定まり、`openIn` / `openOut` 通過性、`pressureCapacity` 圧力の容量、`phase` 初期位相。全体パラメータは `DEFAULTS` を参照（`sim.setParam(key, value)` で実行中に変更可）。

## 理論との対応（このモデルでの解釈）

記事には数式も伝播則もないため、以下はシミュレーションのための一つの解釈。

- **S**：中心と境界半径を持つ領域内で振動する点。境界の外へは出られない（柔らかい壁）。
- **E / 動的平衡**：振動エネルギー ½|v|²+½ω₀²|x|²。自己駆動 μ(1−E/Eeq)v で Eeq に戻る自己維持振動＝**L（ループ）**。外の影響がなければ固有周期で回り続ける（**自然状態**）。
- **V**：振動軸。駆動は V 方向にだけ働き、垂直成分は減衰する。受けた場の軸へ寄るが、速さは `1/rigidity`（V が強く定まるほど切り替わりにくい）。
- **E1 揺れ / E2 切り替え**：|dE/dt|/Eeq と |dV/dt|。どちらも連続量。
- **伝播（磁力のようなモデル）**：変位 x を振動する磁気双極子 m = openOut·x とみなし、場 B = (3(m·r̂)r̂ − m)/r³ が距離/c だけ遅れて届く。受け手の加速度は κ·openIn·B。
- **通過性**：出す側 openOut と通す側 openIn。交換の偏りはこの非対称から生まれる。
- **Eの交換**：相手の場が自分にする仕事率 |a_ext·v| の時間平均（方向別）。釣合＝小/大、安定＝交換量の揺らぎの小ささ。
- **自律 / 上書き**：測った周期と固有周期のずれ。ずれが大きい＝周期を上書きされている。
- **影響**：交換が釣り合っている。**偏り**：一方に偏るが相手は自律を保つ。**支配**：偏ったうえで、相手の V を変える圧力があるか、相手の周期を上書きしている。
- **結び付き**：自律を保ち、釣り合った交換が安定して `bondTime` 続く。条件が `dissolveTime` 崩れると**解消**。V の向きは同じでなくてよい。
- **構造生成**：結び付きの連結成分を、それらを内包する複合S とみなす（E は和、V は E 重みの合成、密度 = E ÷ 容量）。結び付きがほどけると**分解**して元の S に戻る。
- **暴発 / 反発 / 反撃 / 対立**：V に垂直な外圧が蓄積して容量を超えると暴発（放出が一時的に増え、距離/c で届く）。受けた側は反発（押し返し、相手側を向いた V は反転、一時的に硬くなる）。自分も圧力を抱え、その相手から押されていれば反撃。暴発と反発が向き合う間を対立とする。

## 未実装・拡張の余地

- 入れ子の支配（包む側の複合S が内側へ圧力をかける）：現状の複合S は認識のみで、力学には作用しない。
- 観測の枠と閾値：`fluxThreshold`・`autonomyTolerance` などの判定閾値として固定値で置いている。
- 中心の移動：中心は固定。構造体どうしが近づく・離れる動きは入れていない。
