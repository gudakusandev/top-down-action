// AI同士を自動対戦させて、勝率を表で出す。
// 使い方: npm run autobattle -- [1組あたりの回数] [--only=題の一部] [--moves] [--set=パス=値,…]
import { checkData } from '../src/sim/data.ts'
import { makeRng } from '../src/sim/math.ts'
import { fullTeams, orders, teamCost } from '../src/sim/teams.ts'
import { type Job, type Tally, battles, patchedData } from './pool.ts'

const args = process.argv.slice(2)
const N = Number(args.find((v) => /^\d+$/.test(v)) ?? 400)
const only = args.find((v) => v.startsWith('--only='))?.slice(7)
const data = patchedData()
const problems = checkData(data)
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }

const LEVEL: Record<string, string> = { easy: 'よわい', standard: 'ふつう', strong: '手強い' }
const FORMS = Object.keys(data.forms)
const pct = (v: number): string => `${Math.round(v * 100)}%`
const name = (id: string): string => data.forms[id].name
/** 編成の短い書き方。例: 巨大型→小型 */
const label = (team: string[]): string => team.map((id) => name(id).replace('型', '')).join('→')
const duel = (a: string, aiA: string, b: string, aiB: string, n = N): Job => ({ a: { team: [a], ai: aiA }, b: { team: [b], ai: aiB }, n })
const head = (title: string, ...cols: string[]): void => console.log(`\n### ${title}\n\n| ${cols.join(' | ')} |\n|${'---|'.repeat(cols.length)}`)
const moves = (t: Tally): void => {
  if (args.includes('--moves')) console.log('  ', Object.entries(t.dmg).map(([k, v]) => `${data.moves[k].name} ${v.toFixed(0)}`).join(' / '))
}

/** 型の総当たり。同じ型どうしは、左右の差がないかの確認 */
async function matrix(): Promise<void> {
  for (const ai of ['standard', 'strong', 'easy']) {
    const pairs = FORMS.flatMap((a, i) => FORMS.slice(i).map((b): [string, string] => [a, b]))
    const res = await battles(pairs.map(([a, b]) => duel(a, ai, b, ai)))
    head(`型どうし(${LEVEL[ai]})`, '左', '右', '左の勝ち', '右の勝ち', '時間切れ等', '平均秒', '回復停止', '与えた割合÷受けた割合', '費用の比')
    res.forEach((t, i) => {
      const [a, b] = pairs[i]
      console.log(`| ${name(a)} | ${name(b)} | ${pct(t.win / t.n)} | ${pct(t.lose / t.n)} | ${pct(t.draw / t.n)} | ${t.sec.toFixed(1)} | ${pct(t.idle)} | ${(t.dealt / t.taken).toFixed(2)} | ${(data.forms[a].cost / data.forms[b].cost).toFixed(2)} |`)
      moves(t)
    })
  }
}

/** 1つの戦い方だけを、4つの型すべてで試す */
async function habit(ai: string): Promise<void> {
  const pairs = FORMS.flatMap((a) => FORMS.filter((b) => data.forms[a].cost <= data.forms[b].cost).map((b): [string, string] => [a, b]))
  const res = await battles(pairs.map(([a, b]) => duel(a, ai, b, 'standard')))
  head(`${ai}(左)とふつう(右)。同じか、より重い相手`, '左', '右', '左の勝ち', '平均秒', '回復停止')
  res.forEach((t, i) => { console.log(`| ${name(pairs[i][0])} | ${name(pairs[i][1])} | ${pct(t.win / t.n)} | ${t.sec.toFixed(1)} | ${pct(t.idle)} |`); moves(t) })
}

async function levels(): Promise<void> {
  const rows = FORMS.flatMap((f): [string, string, string][] => [[f, 'strong', 'standard'], [f, 'standard', 'easy']])
  const res = await battles(rows.map(([f, a, b]) => duel(f, a, f, b)))
  head('AIの強さ', '型', '左', '右', '左の勝ち')
  res.forEach((t, i) => console.log(`| ${name(rows[i][0])} | ${LEVEL[rows[i][1]]} | ${LEVEL[rows[i][2]]} | ${pct(t.win / t.n)} |`))
}

const TAPS = ['tap4', 'tap7', 'tap4c', 'tap7c', 'tap_gate', 'tap_slow', 'tap_nnd', 'tap_poke', 'tap_big', 'tap_dive', 'tap_flee', 'tap_stroll', 'tap_any', 'tap_both', 'tap_beat2', 'tap_beat1', 'tap_slip', 'tap_bite', 'tap_pair']
const MASH = ['mash_in', 'mash_best', 'mash_mid', 'mash_dodge', 'mash_ai']
/** 人の代役。反応の遅れと押し間違いが多い順 */
const PEOPLE = ['rookie', 'learner', 'player']
/** 相手を見ない連打と、人の代役。費用が同じ組だけ */
async function mash(ai: string): Promise<void> {
  const pairs = FORMS.flatMap((a) => FORMS.filter((b) => data.forms[a].cost === data.forms[b].cost).map((b): [string, string] => [a, b]))
  const bots = [...TAPS, ...(ai === 'easy' ? [] : MASH), ...PEOPLE]
  const res = await battles(pairs.flatMap(([a, b]) => bots.map((m) => duel(a, m, b, ai))))
  head(`連打で「${LEVEL[ai]}」に勝てるか`, '自分', '相手', '指の連打で最高', '機械の連打で最高', '初めての人の代役', '慣れてきた人の代役', '考えて動く人の代役')
  pairs.forEach(([a, b], i) => {
    const row = bots.map((m, k) => ({ m, w: res[i * bots.length + k].win / N }))
    const top = (among: string[]): string => {
      const v = row.filter((r) => among.includes(r.m)).sort((p, q) => q.w - p.w)[0]
      return v ? `${pct(v.w)}(${v.m})` : '-'
    }
    console.log(`| ${name(a)} | ${name(b)} | ${top(TAPS)} | ${top(MASH)} | ${PEOPLE.map((m) => pct(row.find((r) => r.m === m)!.w)).join(' | ')} |`)
  })
}

/** 編成の総当たりで、1つの上限と強さにつき戦わせる回数の目安。約1分で終わる */
const FORMATION_MAX = 5_000
/** 編成の総当たり。合計コストの上限まで詰めた編成だけ */
async function formation(limit: number, ai: string): Promise<void> {
  const comps = fullTeams(data, limit)
  const all = comps.flatMap((c, k) => orders(c).map((team) => ({ team, k })))
  // 多すぎるときは、相手を無作為に選ぶ。1組の回数は減らさない
  const rng = makeRng(limit)
  const pairs: [number, number][] = []
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) pairs.push([i, j])
  const keep = Math.min(1, FORMATION_MAX / (pairs.length * N))
  const used = pairs.filter(() => rng() < keep)
  const res = await battles(used.map(([i, j], k) => ({ a: { team: all[i].team, ai }, b: { team: all[j].team, ai }, n: N, seed: k * 1000 })))
  const rate = all.map(() => ({ w: 0, n: 0 }))
  const versus = comps.map(() => comps.map(() => ({ w: 0, n: 0 })))
  const add = (o: { w: number; n: number }, w: number): void => { o.w += w; o.n += N }
  res.forEach((t, k) => {
    const [i, j] = used[k]
    add(rate[i], t.win + t.draw / 2)
    add(rate[j], t.lose + t.draw / 2)
    if (all[i].k === all[j].k) return
    add(versus[all[i].k][all[j].k], t.win + t.draw / 2)
    add(versus[all[j].k][all[i].k], t.lose + t.draw / 2)
  })
  const win = (o: { w: number; n: number }): number => o.w / Math.max(1, o.n)
  const sum = (list: { w: number; n: number }[]): number => win(list.reduce((s, o) => ({ w: s.w + o.w, n: s.n + o.n }), { w: 0, n: 0 }))
  head(`編成(上限${limit}、${LEVEL[ai]}) ${comps.length}通り、順番ちがいを入れて${all.length}通り、${used.length}組`, '編成', '合計', '勝率', '一番よい順', '一番わるい順', '苦手な相手', '得意な相手')
  const rows = comps.map((team, k) => {
    const mine = all.map((v, i) => ({ v, r: win(rate[i]) })).filter((o) => o.v.k === k).sort((p, q) => q.r - p.r)
    const foes = comps.map((c, j) => ({ c, r: win(versus[k][j]) })).filter((_, j) => j !== k && versus[k][j].n > 0).sort((p, q) => p.r - q.r)
    return { team, r: sum(versus[k]), mine, foes }
  }).sort((p, q) => q.r - p.r)
  for (const { team, r, mine, foes } of rows) {
    const last = mine[mine.length - 1]
    console.log(`| ${label(team).replaceAll('→', '+')} | ${teamCost(data, team)} | ${pct(r)} | ${mine.length > 1 ? `${label(mine[0].v.team)} ${pct(mine[0].r)}` : '-'} | ${mine.length > 1 ? `${label(last.v.team)} ${pct(last.r)}` : '-'} | ${label(foes[0].c).replaceAll('→', '+')} ${pct(foes[0].r)} | ${label(foes.at(-1)!.c).replaceAll('→', '+')} ${pct(foes.at(-1)!.r)} |`)
  }
  const safe = rows.filter((v) => v.foes[0].r > 0.4)
  console.log(`\n勝率4割以下の相手がいない編成: ${safe.length ? safe.map((v) => label(v.team).replaceAll('→', '+')).join('、') : 'なし'}`)
}

/** 群れ。囲まれた時間も測る */
async function swarm(ai: string): Promise<void> {
  const packs = data.rules.swarm.packs
  const mine = [...FORMS.map((f) => [f]), ...fullTeams(data, data.rules.team.limits[0]).filter((t) => t.length > 1).map((t) => [...t].sort((p, q) => data.forms[q].cost - data.forms[p].cost))]
  const rows = packs.flatMap((p) => mine.map((team) => ({ p, team })))
  const res = await battles(rows.map(({ p, team }): Job => ({ a: { team, ai }, b: { team: p.team, ai }, n: N, swarm: true })))
  head(`群れ(${LEVEL[ai]})`, '自分', '群れ', '合計', '自分の勝ち', '平均秒', '空きが狭い割合', 'まとめて当てた回数', '敵の同士討ち', '全方向ふさがれ 最長秒', 'うち1秒超(敵だけ/端も含む)')
  const long: string[] = []
  res.forEach((t, i) => {
    const { p, team } = rows[i]
    const over = t.scenes.filter((s) => s.ticks > 60)
    const most = Math.max(0, ...t.scenes.filter((s) => !s.wall).map((s) => s.ticks)) / 60
    const wall = Math.max(0, ...t.scenes.filter((s) => s.wall).map((s) => s.ticks)) / 60
    console.log(`| ${label(team)} | ${p.name} | ${teamCost(data, p.team)} | ${pct(t.win / t.n)} | ${t.sec.toFixed(1)} | ${pct(t.tight)} | ${t.multi.toFixed(1)} | ${t.friendly.toFixed(1)} | ${most.toFixed(2)} / 端も ${wall.toFixed(2)} | ${over.filter((s) => !s.wall).length} / ${over.filter((s) => s.wall).length} |`)
    if (t.attackers > data.rules.swarm.attackers || t.bigs > data.rules.swarm.bigs) console.log(`  !! 同時に攻撃 ${t.attackers}体、大技 ${t.bigs}体`)
    for (const s of over) long.push(`- ${label(team)} 対 ${p.name} 種${s.seed} ${(s.start / 60).toFixed(1)}秒から${(s.ticks / 60).toFixed(2)}秒(${s.wall ? '端も含む' : '敵だけ'})`)
  })
  console.log(`\n全方向をふさがれた時間が1秒を超えた場面: ${long.length}件(${rows.length * N}戦)`)
  for (const s of long.slice(0, 30)) console.log(s)
  if (long.length > 30) console.log(`- ほか${long.length - 30}件`)
}

const sections: [string, () => Promise<void>][] = [
  ['型どうし', matrix],
  ['離れて溜め、満タンのときだけ撃つ(camper)', () => habit('camper')],
  ['満タンまで逃げて溜め、大技だけ狙う(charger)', () => habit('charger')],
  ['AIの強さ', levels],
  ...['easy', 'standard', 'strong'].map((ai): [string, () => Promise<void>] => [`連打(${LEVEL[ai]})`, () => mash(ai)]),
  ...data.rules.team.limits.flatMap((l) => ['standard', 'strong'].map((ai): [string, () => Promise<void>] => [`編成${l}(${LEVEL[ai]})`, () => formation(l, ai)])),
  ...['standard', 'strong'].map((ai): [string, () => Promise<void>] => [`群れ(${LEVEL[ai]})`, () => swarm(ai)]),
]
const t0 = performance.now()
for (const [title, f] of sections) if (!only || title.includes(only)) await f()
console.log(`\n1組 ${N} 回、計 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`)
