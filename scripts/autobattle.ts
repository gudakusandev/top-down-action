// AI同士を自動対戦させて、勝率を表で出す。使い方: npm run autobattle -- [1組あたりの回数] [--only=題の一部] [--sweep]
import { checkData, loadData } from '../src/sim/data.ts'
import { type Side, runDuel } from '../src/sim/run.ts'
import { BOTS, Tapper } from '../src/sim/bots.ts'

const N = Number(process.argv.slice(2).find((v) => /^\d+$/.test(v)) ?? 400)
const data = loadData()
const problems = checkData(data)
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }

function series(a: Side, b: Side): { win: number; lose: number; draw: number; sec: number; idle: number; dmg: Record<string, number> } {
  const r = { win: 0, lose: 0, draw: 0, sec: 0, idle: 0, dmg: {} as Record<string, number> }
  for (let i = 0; i < N; i++) {
    // 左右を入れ替えて、置き場所の差を消す
    const swap = i % 2 === 1
    const d = swap ? runDuel(data, b, a, i) : runDuel(data, a, b, i)
    const w = d.winner === null ? null : swap ? 1 - d.winner : d.winner
    if (w === 0) r.win++
    else if (w === 1) r.lose++
    else r.draw++
    r.sec += d.ticks / 60 / N
    r.idle += d.idleShare / N
    for (const [k, v] of Object.entries(d.damageByMove)) r.dmg[k] = (r.dmg[k] ?? 0) + v / N
  }
  return r
}
const pct = (v: number): string => `${Math.round((v / N) * 100)}%`
const label = (s: Side): string => `${data.forms[s.form].name}(${s.ai})`

const rows: [string, [Side, Side][]][] = []
const near = (ai: string): Side => ({ form: 'test_near', ai })
const far = (ai: string): Side => ({ form: 'test_far', ai })
rows.push(['型どうし', [
  [near('standard'), far('standard')], [near('strong'), far('strong')], [near('easy'), far('easy')],
  [near('standard'), near('standard')], [far('standard'), far('standard')],
]])
rows.push(['離れて溜め、満タンのときだけ撃つ(camper)', [
  [near('camper'), near('standard')], [near('camper'), far('standard')], [far('camper'), near('standard')], [far('camper'), far('standard')],
]])
rows.push(['満タンまで逃げて溜め、大技だけ狙う(charger)', [
  [near('charger'), near('standard')], [near('charger'), far('standard')], [far('charger'), near('standard')], [far('charger'), far('standard')],
]])
rows.push(['AIの強さ', [
  [near('strong'), near('standard')], [far('strong'), far('standard')], [near('standard'), near('easy')], [far('standard'), far('easy')],
]])

const versus = (bots: string[], ai: string): [Side, Side][] => bots
  .flatMap((m) => [near, far].flatMap((me) => [near, far].map((foe): [Side, Side] => [me(m), foe(ai)])))
const taps = ['tap4', 'tap7', 'tap4c', 'tap7c', 'tap_gate', 'tap_slow', 'tap_nnd', 'tap_poke', 'tap_big', 'tap_dive', 'tap_flee', 'tap_stroll', 'tap_any', 'tap_both']
const mash = ['mash_in', 'mash_best', 'mash_mid', 'mash_dodge', 'mash_ai']
for (const [ai, name] of [['easy', 'よわい'], ['standard', 'ふつう'], ['strong', '手強い']]) {
  rows.push([`指の連打で「${name}」に勝てるか`, versus(taps, ai)])
  rows.push([`考えて動けば「${name}」に勝てるか`, versus(['player'], ai)])
  if (ai !== 'easy') rows.push([`機械の連打で「${name}」に勝てるか`, versus(mash, ai)])
}
const only = process.argv.find((v) => v.startsWith('--only='))?.slice(7)
if (only) rows.splice(0, rows.length, ...rows.filter(([t]) => t.includes(only)))

const t0 = performance.now()

// 相手を見ない打ち方を総当たりし、組ごとに「ふつう」への勝率を出す
if (process.argv.includes('--sweep')) {
  rows.length = 0
  const froms = [Infinity, 55, 65, 75, 80, 85, 90, 95, 105]
  for (const [me, foe] of [[near, near], [near, far], [far, near], [far, far]]) {
    let best = { rate: 0, how: '' }
    console.log(`\n### ${label(me('連打'))} → ${label(foe('standard'))}\n\n| 打ち方 | ${froms.map((f) => (f === Infinity ? '最初から' : `${f}から`)).join(' | ')} |\n|---|${froms.map(() => '---|').join('')}`)
    for (const circle of [false, true]) for (const hz of [1, 1.5, 2, 3, 4, 5.5, 7]) {
      const name = `${circle ? '横回り' : '前進'} 1秒に${hz}回`
      console.log(`| ${name} | ${froms.map((from) => {
        // 遠距離型は、前に歩き続けず得意距離で止まる
        BOTS.sweep = (_, seed) => new Tapper(seed, { hz, circle, from, forward: me === near })
        const rate = series(me('sweep'), foe('standard')).win / N
        if (rate > best.rate) best = { rate, how: `${name}、${from === Infinity ? '最初から' : `距離${from}から`}` }
        return pct(rate * N)
      }).join(' | ')} |`)
    }
    console.log(`\n最大 ${pct(best.rate * N)}(${best.how})`)

    // 大技と回避も混ぜた、決まった順番のくり返し。角度は、相手の方向から何度ずらして歩くか
    const loops: [number, string][] = []
    for (const keys of ['N', 'B', 'DN', 'NND', 'DNNNNN', 'NB', 'NNB', 'NNNNNB', 'BBBBN', 'BDB_', 'BBN', 'NN_DB', '?', '*']) {
      for (const hz of [1, 2.5, 4, 7]) for (const angle of [0, 20, 40, 90, 180]) {
        BOTS.sweep = (_, seed) => new Tapper(seed, { hz, angle, keys })
        loops.push([series(me('sweep'), foe('standard')).win, `${keys} 1秒に${hz}回 ${angle}度`])
      }
    }
    loops.sort((a, b) => b[0] - a[0])
    console.log(`\n順番をくり返す打ち方(N 通常技、B 大技、D 回避、_ 休み、? どれか、* 技のどちらか)${loops.length}通りの上位: ${loops.slice(0, 6).map(([w, how]) => `${pct(w)} ${how}`).join(' / ')}`)
  }
}
for (const [title, pairs] of rows) {
  console.log(`\n### ${title}\n\n| 左 | 右 | 左の勝ち | 右の勝ち | 時間切れ等 | 平均秒 | 回復停止 |\n|---|---|---|---|---|---|---|`)
  for (const [a, b] of pairs) {
    const r = series(a, b)
    console.log(`| ${label(a)} | ${label(b)} | ${pct(r.win)} | ${pct(r.lose)} | ${pct(r.draw)} | ${r.sec.toFixed(1)} | ${Math.round(r.idle * 100)}% |`)
    if (process.argv.includes('--moves')) console.log('  ', Object.entries(r.dmg).map(([k, v]) => `${data.moves[k].name} ${v.toFixed(0)}`).join(' / '))
  }
}
console.log(`\n1組 ${N} 回、計 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`)
