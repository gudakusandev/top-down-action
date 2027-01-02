// 編成同士の自動対戦。合計コストを上限まで詰めた編成を、無作為に選んだ相手と戦わせ、合格の条件を調べる
import type { GameData } from '../src/sim/types.ts'
import { makeRng } from '../src/sim/math.ts'
import { canAdd, fullTeams, shuffled, teamCost } from '../src/sim/teams.ts'
import { type Job, battles } from './pool.ts'

/** 上位とみなす割合と、苦手とみなす勝率 */
const TOP = 0.2
/** 上位2割。ranks は強い順 */
const best = (ranks: Ranked[]): Ranked[] => ranks.slice(0, Math.max(1, Math.round(ranks.length * TOP)))
const WEAK = 0.4
/** 測り直すときの相手の数。1つの編成あたり、合わせて320戦ほど */
const FRESH = 80
const pct = (v: number): string => `${Math.round(v * 100)}%`

/** どのコスト帯にいちばん多く割いているか。高: 45以上 / 中: 26〜44 / 低: 25以下(小型)。同じなら高い方 */
const TIERS = ['高コスト中心', '中コスト中心', '低コスト中心']
function tier(data: GameData, team: string[]): string {
  const sum = [0, 0, 0]
  for (const id of team) { const c = data.forms[id].cost; sum[c >= 45 ? 0 : c > 25 ? 1 : 2] += c }
  return TIERS[sum.indexOf(Math.max(...sum))]
}

/** 1対1で強い順に、入るだけ詰めた編成 */
function greedy(data: GameData, limit: number, strength: Record<string, number>): string[] {
  const team: string[] = []
  const order = Object.keys(data.forms).sort((a, b) => strength[b] - strength[a])
  for (let id = order.find((v) => canAdd(data, team, v, limit)); id; id = order.find((v) => canAdd(data, team, v, limit))) team.push(id)
  return team
}

/** sure: 別の相手と戦わせて測り直した勝率(合否に使う編成だけ) */
export interface Ranked { team: string[]; rate: number; tier: string; weak?: { team: string[]; rate: number }; sure?: number }

/**
 * strength: 1対1の平均勝率。meets: 1つの編成が選ぶ相手の数。相手からも選ばれるので、戦う相手はこの約2倍。
 * 出す順は、毎回でたらめに決める(相手の順番を知らずに選ぶのと同じ)。返すのは、上位2割の編成に入れる型
 */
export async function formation(data: GameData, limit: number, ai: string, strength: Record<string, number>, meets: number, weak = true): Promise<Set<string>> {
  const t0 = performance.now()
  const teams = fullTeams(data, limit)
  const rng = makeRng(limit)
  let seed = 0
  // both: 「ふつう」同士と「手強い」同士を半分ずつ。AIの強さごとのくせに、結果が寄らないようにする
  const job = (i: number, j: number, n: number): Job => {
    const level = ai === 'both' ? (rng() < 0.5 ? 'standard' : 'strong') : ai
    return { a: { team: shuffled(teams[i], rng), ai: level }, b: { team: shuffled(teams[j], rng), ai: level }, n, seed: (seed += 1000) }
  }
  // 出す順を1戦ごとに変えるため、1つの組を2戦ずつに分けて頼む(2戦で左右を入れ替える)
  const many = (i: number, j: number, n: number): Job[] => Array.from({ length: n / 2 }, () => job(i, j, 2))

  const pairs = teams.flatMap((_, i) => shuffled(teams.map((_, j) => `${j}`).filter((j) => +j !== i), rng).slice(0, meets).map((j): [number, number] => [i, +j]))
  const res = await battles(pairs.map(([i, j]) => job(i, j, 2)))
  const met = teams.map(() => new Map<number, { w: number; n: number }>())
  const add = (i: number, j: number, w: number, n: number): void => { const o = met[i].get(j) ?? { w: 0, n: 0 }; met[i].set(j, { w: o.w + w, n: o.n + n }) }
  res.forEach((t, k) => { const [i, j] = pairs[k]; const w = t.win + t.draw / 2; add(i, j, w, t.n); add(j, i, t.n - w, t.n) })
  const rate = met.map((m) => [...m.values()].reduce((s, o) => s + o.w / o.n, 0) / m.size)
  const ranks: Ranked[] = teams.map((team, i) => ({ team, rate: rate[i], tier: tier(data, team) }))

  // 苦手な相手。2戦だけでは分からないので、負けた相手から4つを6戦、残した2つを12戦と絞り、最後の1つを新しい30戦で確かめる。
  // 30戦では偶然の振れが大きいので、はっきりしないもの(勝率25〜50%)は、あと90戦足して決める。
  // 平均が4割以下の編成には必ず居るので、調べない
  const won = async (list: [number, number][], n: number): Promise<number[]> => {
    const r = await battles(list.flatMap(([i, j]) => many(i, j, n)))
    return list.map((_, k) => r.slice((k * n) / 2, ((k + 1) * n) / 2).reduce((s, t) => s + t.win + t.draw / 2, 0) / n)
  }
  if (weak) {
    const narrow = async (list: [number, number][], n: number, keep: number): Promise<[number, number][]> => {
      const r = await won(list, n)
      const all = list.map((a, k) => ({ a, r: r[k] })).sort((p, q) => p.r - q.r)
      return [...new Set(list.map(([i]) => i))].flatMap((i) => all.filter((o) => o.a[0] === i).slice(0, keep).map((o) => o.a))
    }
    const tried = teams.map(() => new Set<number>())
    let open = teams.map((_, i) => i).filter((i) => rate[i] > WEAK)
    for (let round = 0; round < 3 && open.length; round++) {
      const asks = open.flatMap((i) => [...met[i]].filter(([j]) => !tried[i].has(j)).sort(([a, p], [b, q]) => p.w / p.n - q.w / q.n || rate[b] - rate[a]).slice(0, 4).map(([j]): [number, number] => { tried[i].add(j); return [i, j] }))
      const last = await narrow(await narrow(asks, 6, 2), 12, 1)
      const sure = await won(last, 30)
      const near = last.map((_, k) => k).filter((k) => sure[k] > 0.25 && sure[k] <= 0.5)
      const more = await won(near.map((k) => last[k]), 90)
      near.forEach((k, n) => { sure[k] = (sure[k] * 30 + more[n] * 90) / 120 })
      last.forEach(([i, j], k) => { if (!ranks[i].weak || sure[k] < ranks[i].weak.rate) ranks[i].weak = { team: teams[j], rate: sure[k] } })
      open = open.filter((i) => (ranks[i].weak?.rate ?? 1) > WEAK)
    }
  }

  // 順位は、よく当たった編成ほど実力より高く出る。合否に使う編成だけ、別の相手と新しく戦わせて測り直す。
  // 上位の線も、偶然の振れで広がった分だけ平均へ寄せる
  const mean = rate.reduce((s, v) => s + v, 0) / rate.length
  const wide = rate.reduce((s, v) => s + (v - mean) ** 2, 0) / rate.length
  const luck = met.reduce((s, m, i) => s + [...m.values()].reduce((q, o) => q + (o.w / o.n - rate[i]) ** 2, 0) / m.size / (m.size - 1), 0) / met.length
  const order = [...ranks].sort((p, q) => q.rate - p.rate)
  const line = mean + (best(order).at(-1)!.rate - mean) * Math.sqrt(Math.max(0, 1 - luck / wide))
  const again = async (list: Ranked[]): Promise<void> => {
    const asks = list.filter((v) => v.sure === undefined).flatMap((v) => { const i = ranks.indexOf(v); return shuffled(teams.map((_, j) => `${j}`).filter((j) => +j !== i), rng).slice(0, FRESH).map((j): [number, number] => [i, +j]) })
    const n = Math.max(2, Math.round(160 / Math.min(FRESH, teams.length - 1)) * 2)
    const r = await won(asks, n)
    for (const i of new Set(asks.map(([i]) => i))) { const own = r.filter((_, k) => asks[k][0] === i); ranks[i].sure = own.reduce((s, v) => s + v, 0) / own.length }
  }
  const key = (team: string[]): string => [...team].sort().join()
  const easy = order.find((v) => key(v.team) === key(greedy(data, limit, strength)))!
  const with_ = (id: string): Ranked[] => order.filter((v) => v.team.includes(id))
  const FORMS = Object.keys(data.forms)
  await again([...new Set([easy, ...FORMS.map((id) => with_(id)[0])])])
  // 測り直して線に届かなかった型は、次に良い2つの編成も見る
  await again([...new Set(FORMS.filter((id) => with_(id)[0].sure! < line).flatMap((id) => with_(id).slice(1, 3)))])
  const used = report(data, ranks, easy, line, weak)
  console.log(`\n(${ranks.length}通り、それぞれ平均${(pairs.length * 2 / ranks.length).toFixed(0)}編成と2戦ずつ。${((performance.now() - t0) / 1000).toFixed(0)}秒)`)
  return used
}

function report(data: GameData, ranks: Ranked[], easy: Ranked, line: number, weak: boolean): Set<string> {
  const label = (team: string[]): string => [...team].sort((a, b) => data.forms[b].cost - data.forms[a].cost).map((id) => data.forms[id].name).join('+')
  ranks.sort((p, q) => q.rate - p.rate)
  const top = best(ranks)
  const show = (v: Ranked): string => `| ${ranks.indexOf(v) + 1} | ${label(v.team)} | ${teamCost(data, v.team)} | ${v.tier} | ${pct(v.rate)} | ${v.weak ? `${label(v.weak.team)} ${pct(v.weak.rate)}` : '-'} |`
  const cols = '\n| 順位 | 編成 | 合計 | 中心 | 勝率 | いちばん苦手な相手 |\n|---|---|---|---|---|---|'
  console.log(`上位2割(${top.length}編成)${cols}\n${top.slice(0, 25).map(show).join('\n')}\n\n下位5つ${cols}\n${ranks.slice(-5).map(show).join('\n')}`)

  const mark = (ok: boolean): string => (ok ? '合格' : '**不合格**')
  const place = ranks.indexOf(easy) + 1
  const close = (v: number): string => (Math.abs(v - line) < 0.03 ? '(際どい)' : '')
  console.log(`\n| 合格の条件 | 結果 | |\n|---|---|---|`)
  console.log(`| 1対1で強い順に詰めた編成が、上位に入らない | ${label(easy.team)}: ${place}位/${ranks.length}(${pct(easy.rate)})。測り直すと${pct(easy.sure!)}、上位の線は${pct(line)} | ${mark(easy.sure! < line)}${close(easy.sure!)} |`)
  const safe = ranks.filter((v) => v.rate > WEAK && (v.weak?.rate ?? 1) > WEAK)
  if (weak) console.log(`| どの編成にも、勝率4割以下になる相手がいる | いない編成 ${safe.length}${safe.length ? `: ${safe.slice(0, 6).map((v) => label(v.team)).join('、')}` : ''} | ${mark(!safe.length)} |`)
  const tiers = TIERS.map((t) => `${t} ${top.filter((v) => v.tier === t).length}/${ranks.filter((v) => v.tier === t).length}`)
  console.log(`| 高・中・低コスト中心のどれもが、上位に入る | ${tiers.join('、')} | ${mark(TIERS.every((t) => top.some((v) => v.tier === t)))} |`)
  const use = Object.keys(data.forms).map((id) => {
    const all = ranks.filter((v) => v.team.includes(id))
    const sure = all.filter((v) => v.sure !== undefined).sort((p, q) => q.sure! - p.sure!)[0]
    return { id, top: top.filter((v) => v.team.includes(id)), all, sure }
  })
  const none = use.filter((v) => v.sure.sure! < line)
  console.log(`| どの型も、上位2割のどれかに入る(測り直した値で) | ${none.length ? `入らない: ${none.map((v) => data.forms[v.id].name).join('、')}` : 'すべて入る'} | ${mark(!none.length)} |`)
  console.log(`\n| 型 | コスト | 上位2割に入る数 | 入っている編成の平均勝率 | いちばん良い編成(測り直した勝率) |\n|---|---|---|---|---|`)
  for (const v of use) console.log(`| ${data.forms[v.id].name} | ${data.forms[v.id].cost} | ${v.top.length}/${v.all.length} | ${pct(v.all.reduce((s, r) => s + r.rate, 0) / v.all.length)} | ${ranks.indexOf(v.sure) + 1}位 ${label(v.sure.team)} ${pct(v.sure.sure!)}${close(v.sure.sure!)} |`)
  return new Set(use.filter((v) => !none.includes(v)).map((v) => v.id))
}
