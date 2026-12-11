// モデル単体の実行例：node run-model.mjs [preset] [秒] [非対称度]
import { createSimulation } from './sev-model.js';

const [preset = 'pendulum', secs = '40', asym = '0'] = process.argv.slice(2);
const sim = createSimulation(preset, { asymmetry: +asym });
sim.on('*', (e) => { if (e.type !== '反発') console.log(`  t=${e.t.toFixed(1)}s  ${e.type}  ${e.members ? e.members.join('+') : `${e.a}${e.b ? ' → ' + e.b : ''}`}`); });

const total = +secs, every = 5;
for (let t = every; t <= total; t += every) {
  sim.run(every);
  const s = sim.snapshot();
  console.log(`\n[t=${s.t.toFixed(0)}s]`);
  for (const x of s.structures)
    console.log(`  ${x.label.padEnd(4)} E/Eeq=${(x.E / x.Eeq).toFixed(2)} 周期=${x.period.toFixed(2)}s(固有${(1 / x.freq).toFixed(2)}) 自律=${x.autonomy.toFixed(2)} 圧力=${x.pressure.toFixed(2)} E1=${x.E1.toFixed(2)} E2=${x.E2.toFixed(3)}`);
  for (const r of s.relations.filter((r) => r.state !== 'なし'))
    console.log(`  ${r.a}-${r.b} ${r.state}${r.dominant ? `(${r.dominant}優位)` : ''} 交換 ${r.fluxAB.toFixed(3)}/${r.fluxBA.toFixed(3)} 釣合=${r.balance.toFixed(2)} 安定=${r.stability.toFixed(2)} 進捗=${r.bondProgress.toFixed(2)}`);
  if (s.composites.length) console.log('  複合S:', s.composites.map((c) => c.key).join(', '));
}
