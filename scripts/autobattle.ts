// AI同士を自動対戦させて、勝率を表で出す。
// 使い方: npm run autobattle -- [1組あたりの回数] [--only=題の一部] [--ai=編成に使う強さ。standard / strong / both(既定)] [--moves] [--set=パス=値,…]
// 題: 1対1 / 編成60 / 編成90 / 群れ / camper / charger / AIの強さ / 連打。全部だと十数分かかるので、ふだんは --only で選ぶ
import { checkData } from '../src/sim/data.ts'
import { fullTeams, teamCost } from '../src/sim/teams.ts'
import { formation } from './formation.ts'
import { type Job, type Tally, battles, patchedData } from './pool.ts'

const args = process.argv.slice(2)
const N = Number(args.find((v) => /^\d+$/.test(v)) ?? 20)
const only = args.find((v) => v.startsWith('--only='))?.slice(7)
const AI = args.find((v) => v.startsWith('--ai='))?.slice(5) ?? 'both'
const data = patchedData()
const problems = checkData(data)
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }

const LEVEL: Record<string, string> = { easy: 'よわい', standard: 'ふつう', strong: '手強い', both: 'ふつう同士と手強い同士を半分ずつ' }
/** 編成の順位に使う強さ。both は2つを半分ずつ。AIのくせに寄らないように */
const USED = AI === 'both' ? ['standard', 'strong'] : [AI]
const FORMS = Object.keys(data.forms)
const pct = (v: number): string => `${Math.round(v * 100)}%`
const name = (id: string): string => data.forms[id].name
/** 編成の短い書き方。出る順に並べる */
const label = (team: string[]): string => team.map(name).join('→')
const duel = (a: string, aiA: string, b: string, aiB: string, n = N): Job => ({ a: { team: [a], ai: aiA }, b: { team: [b], ai: aiB }, n })
const head = (title: string, ...cols: string[]): void => console.log(`\n### ${title}\n\n| ${cols.join(' | ')} |\n|${'---|'.repeat(cols.length)}`)
const moves = (t: Tally): void => {
  if (args.includes('--moves')) console.log('  ', Object.entries(t.dmg).map(([k, v]) => `${data.moves[k].name} ${v.toFixed(0)}`).join(' / '))
}

/** 型の総当たりの勝率表。左の型から見た勝率。同じ型どうしは、左右の差がないかの確認 */
async function matrix(ai: string): Promise<void> {
  const pairs = FORMS.flatMap((a, i) => FORMS.slice(i).map((b): [string, string] => [a, b]))
  const res = await battles(pairs.map(([a, b]) => duel(a, ai, b, ai)))
  const at = new Map(pairs.map(([a, b], i) => [`${a}/${b}`, res[i]]))
  head(`1対1(${LEVEL[ai]})。左の型から見た勝率`, '型', 'コスト', ...FORMS.map((f) => name(f).slice(0, 3)), '平均', '平均秒', '時間切れ')
  const wins = (a: string, b: string): number => {
    const t = at.get(`${a}/${b}`)
    if (t) return (t.win + t.draw / 2) / t.n
    const u = at.get(`${b}/${a}`)!
    return (u.lose + u.draw / 2) / u.n
  }
  for (const a of FORMS) {
    const mine = FORMS.map((b) => at.get(`${a}/${b}`) ?? at.get(`${b}/${a}`)!)
    const mean = (f: (t: Tally) => number): number => mine.reduce((v, t) => v + f(t), 0) / mine.length
    const avg = FORMS.filter((b) => b !== a).reduce((v, b) => v + wins(a, b), 0) / (FORMS.length - 1)
    if (USED.includes(ai)) strength[a] = (strength[a] ?? 0) + avg / USED.length
    console.log(`| ${name(a)} | ${data.forms[a].cost} | ${FORMS.map((b) => (a === b ? `(${pct(wins(a, b))})` : pct(wins(a, b)))).join(' | ')} | ${pct(avg)} | ${mean((t) => t.sec).toFixed(0)} | ${pct(mean((t) => t.draw / t.n))} |`)
  }
  if (args.includes('--moves')) for (const [i, [a, b]] of pairs.entries()) { console.log(`${name(a)} 対 ${name(b)}`); moves(res[i]) }
}

/** 1対1の平均勝率(編成に使う強さのAIで)。強い順に詰めた編成を作るのに使う */
const strength: Record<string, number> = {}

/** 1つの戦い方だけを、同じか、より重い相手すべてに試す */
async function habit(ai: string): Promise<void> {
  const pairs = FORMS.flatMap((a) => FORMS.filter((b) => data.forms[a].cost <= data.forms[b].cost).map((b): [string, string] => [a, b]))
  const res = await battles(pairs.map(([a, b]) => duel(a, ai, b, 'standard')))
  head(`${ai}(左)とふつう(右)。同じか、より重い相手`, '左', '勝率の平均', '同じ型に', 'いちばん勝てる相手', '回復停止')
  for (const a of FORMS) {
    const mine = pairs.map(([p, q], i) => ({ p, q, t: res[i] })).filter((o) => o.p === a).sort((p, q) => q.t.win - p.t.win)
    const same = mine.find((o) => o.q === a)!.t
    console.log(`| ${name(a)} | ${pct(mine.reduce((v, o) => v + o.t.win / o.t.n, 0) / mine.length)} | ${pct(same.win / same.n)} | ${name(mine[0].q)} ${pct(mine[0].t.win / mine[0].t.n)} | ${pct(mine.reduce((v, o) => v + o.t.idle, 0) / mine.length)} |`)
  }
}

/** 強さの段階。同じ型どうしで比べる */
async function levels(): Promise<void> {
  const rows: [string, string][] = [['strong', 'standard'], ['standard', 'easy']]
  const res = await battles(rows.flatMap(([a, b]) => FORMS.map((f) => duel(f, a, f, b, N * 2))))
  head('AIの強さ。同じ型どうしで、強い側が勝つ割合', '型', ...rows.map(([a, b]) => `${LEVEL[a]} 対 ${LEVEL[b]}`))
  FORMS.forEach((f, i) => console.log(`| ${name(f)} | ${rows.map((_, k) => pct(res[k * FORMS.length + i].win / (N * 2))).join(' | ')} |`))
}

const TAPS = ['tap4', 'tap7', 'tap4c', 'tap7c', 'tap_gate', 'tap_slow', 'tap_nnd', 'tap_poke', 'tap_big', 'tap_dive', 'tap_flee', 'tap_stroll', 'tap_any', 'tap_both', 'tap_beat2', 'tap_beat1', 'tap_slip', 'tap_bite', 'tap_pair']
const MASH = ['mash_in', 'mash_best', 'mash_mid', 'mash_dodge', 'mash_ai']
/** 人の代役。反応の遅れと押し間違いが多い順 */
const PEOPLE = ['rookie', 'learner', 'player']
/** 相手を見ない連打と、人の代役。同じ型どうしだけ */
async function mash(ai: string): Promise<void> {
  const pairs = FORMS.map((a): [string, string] => [a, a])
  const bots = [...TAPS, ...(ai === 'easy' ? [] : MASH), ...PEOPLE]
  const res = await battles(pairs.flatMap(([a, b]) => bots.map((m) => duel(a, m, b, ai))))
  head(`連打で「${LEVEL[ai]}」に勝てるか`, '型', '指の連打で最高', '機械の連打で最高', '初めての人の代役', '慣れてきた人の代役', '考えて動く人の代役')
  pairs.forEach(([a], i) => {
    const row = bots.map((m, k) => ({ m, w: res[i * bots.length + k].win / N }))
    const top = (among: string[]): string => {
      const v = row.filter((r) => among.includes(r.m)).sort((p, q) => q.w - p.w)[0]
      return v ? `${pct(v.w)}(${v.m})` : '-'
    }
    console.log(`| ${name(a)} | ${top(TAPS)} | ${top(MASH)} | ${PEOPLE.map((m) => pct(row.find((r) => r.m === m)!.w)).join(' | ')} |`)
  })
}

/** 上限ごとの、上位2割の編成に入れる型 */
const used = new Map<number, Set<string>>()

/** 編成同士。1対1の強さが分かっていなければ、先に測る。上限を全部測ったら、合わせて見る */
async function teams(limit: number): Promise<void> {
  if (!Object.keys(strength).length) for (const ai of USED) await matrix(ai)
  console.log(`\n### 編成同士(上限${limit}、${LEVEL[AI]})\n`)
  used.set(limit, await formation(data, limit, AI, strength, limit === data.rules.team.limits[0] ? 40 : 20))
  if (used.size < data.rules.team.limits.length) return
  const none = FORMS.filter((f) => ![...used.values()].some((s) => s.has(f)))
  console.log(`\n上限${[...used.keys()].join('と')}を合わせて、どの上位2割にも入らない型: ${none.length ? none.map(name).join('、') : 'なし(合格)'}`)
}

/** 群れ。1体だけで挑む場合と、低い上限まで詰めた編成で挑む場合。囲まれた時間も測る */
async function swarm(ai: string): Promise<void> {
  const packs = data.rules.swarm.packs
  const mine = [...FORMS.map((f) => [f]), ...fullTeams(data, data.rules.team.limits[0]).filter((t) => t.length > 1).map((t) => [...t].sort((p, q) => data.forms[q].cost - data.forms[p].cost))]
  const rows = mine.flatMap((team) => packs.map((p) => ({ p, team })))
  const res = await battles(rows.map(({ p, team }): Job => ({ a: { team, ai }, b: { team: p.team, ai }, n: N, swarm: true })))
  head(`1対群れ(${LEVEL[ai]})。自分の側の勝率`, '自分', '合計', ...packs.map((p) => `${p.name}(${teamCost(data, p.team)})`), 'まとめて当てた回数', '敵の同士討ち')
  mine.forEach((team, i) => {
    const t = res.slice(i * packs.length, (i + 1) * packs.length)
    const mean = (f: (v: Tally) => number): string => (t.reduce((s, v) => s + f(v), 0) / t.length).toFixed(1)
    console.log(`| ${label(team)} | ${teamCost(data, team)} | ${t.map((v) => pct(v.win / v.n)).join(' | ')} | ${mean((v) => v.multi)} | ${mean((v) => v.friendly)} |`)
  })
  const long = res.flatMap((t, i) => t.scenes.filter((s) => s.ticks > 60).map((s) => `- ${label(rows[i].team)} 対 ${rows[i].p.name} 種${s.seed} ${(s.start / 60).toFixed(1)}秒から${(s.ticks / 60).toFixed(2)}秒(${s.wall ? '端も含む' : '敵だけ'})`))
  console.log(`\n空きが狭い割合 ${pct(res.reduce((s, t) => s + t.tight, 0) / res.length)}。同時に攻撃 最大${Math.max(...res.map((t) => t.attackers))}体、大技 最大${Math.max(...res.map((t) => t.bigs))}体。全方向をふさがれた時間が1秒を超えた場面: ${long.length}件(${rows.length * N}戦)`)
  for (const s of long.slice(0, 20)) console.log(s)
  if (long.length > 20) console.log(`- ほか${long.length - 20}件`)
}

const LEVELS = ['standard', 'strong', 'easy']
const sections: [string, () => Promise<void>][] = [
  ...LEVELS.map((ai): [string, () => Promise<void>] => [`1対1(${LEVEL[ai]})`, () => matrix(ai)]),
  ...data.rules.team.limits.map((l): [string, () => Promise<void>] => [`編成${l}`, () => teams(l)]),
  ...['standard', 'strong'].map((ai): [string, () => Promise<void>] => [`群れ(${LEVEL[ai]})`, () => swarm(ai)]),
  ['離れて溜め、満タンのときだけ撃つ(camper)', () => habit('camper')],
  ['満タンまで逃げて溜め、大技だけ狙う(charger)', () => habit('charger')],
  ['AIの強さ', levels],
  ...LEVELS.map((ai): [string, () => Promise<void>] => [`連打(${LEVEL[ai]})`, () => mash(ai)]),
]
const t0 = performance.now()
for (const [title, f] of sections) if (!only || title.includes(only)) await f()
console.log(`\n1組 ${N} 回、計 ${((performance.now() - t0) / 1000).toFixed(1)} 秒`)
