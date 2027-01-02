import type { GameData } from './types.ts'
import { Battle, type Entry } from './battle.ts'

/** 編成の合計コスト */
export const teamCost = (data: GameData, team: string[]): number => team.reduce((s, id) => s + data.forms[id].cost, 0)

/** その型をもう1体足せるか */
export function canAdd(data: GameData, team: string[], id: string, limit: number): boolean {
  return team.length < data.rules.team.max && teamCost(data, team) + data.forms[id].cost <= limit
}

/** 上限まで詰めた編成をすべて挙げる。並び順は区別しない */
export function fullTeams(data: GameData, limit: number): string[][] {
  const ids = Object.keys(data.forms)
  const out: string[][] = []
  const grow = (team: string[], from: number): void => {
    if (team.length && !ids.some((id) => canAdd(data, team, id, limit))) out.push(team)
    for (let i = from; i < ids.length; i++) if (canAdd(data, team, ids[i], limit)) grow([...team, ids[i]], i)
  }
  grow([], 0)
  return out
}

/** 並び順をすべて挙げる。同じ型どうしの入れ替えは数えない */
export function orders(team: string[]): string[][] {
  if (team.length < 2) return [team]
  return [...new Set(team)].flatMap((id) => {
    const rest = [...team]
    rest.splice(rest.indexOf(id), 1)
    return orders(rest).map((o) => [id, ...o])
  })
}

/** 出す順を無作為に決める */
export function shuffled(ids: string[], rng: () => number): string[] {
  const team = [...ids]
  for (let i = team.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[team[i], team[j]] = [team[j], team[i]]
  }
  return team
}

/** 上限の中から、無作為に編成を1つ選ぶ */
export function randomTeam(data: GameData, limit: number, rng: () => number): string[] {
  const all = fullTeams(data, limit)
  return shuffled(all[Math.floor(rng() * all.length)], rng)
}

/** 編成同士。1体ずつ出て、倒れたら次が出る。1体だけの編成なら、ただの1対1 */
export function teamBattle(data: GameData, a: string[], b: string[], gap = data.rules.startGap): Battle {
  const d = gap + data.forms[a[0]].radius + data.forms[b[0]].radius
  return new Battle(data, [
    { team: 0, formId: a[0], x: -d / 2, z: 0 },
    { team: 1, formId: b[0], x: d / 2, z: 0 },
  ], [a.slice(1), b.slice(1)])
}

/** 1対1を左右に並べて始める */
export const duel = (data: GameData, a: string, b: string, gap?: number): Battle => teamBattle(data, [a], [b], gap)

/** 編成と群れ。群れは始めから全員が場に出て、相手を囲まず、正面に並ぶ */
export function swarmBattle(data: GameData, a: string[], foes: string[]): Battle {
  const { startGap, arenaRadius } = data.rules
  const r = data.forms[a[0]].radius
  const sizes = foes.map((id) => data.forms[id].radius)
  const x0 = -(startGap / 2 + r)
  const entries: Entry[] = [{ team: 0, formId: a[0], x: x0, z: 0 }]
  // 隣と触れない角度で、扇の形に並べる
  const at = sizes.map((s) => startGap + r + s)
  const turn = [0]
  for (let i = 1; i < foes.length; i++) turn.push(turn[i - 1] + (sizes[i - 1] + sizes[i] + 12) / Math.min(at[i - 1], at[i]))
  const mid = turn[turn.length - 1] / 2
  foes.forEach((formId, i) => {
    let x = x0 + Math.cos(turn[i] - mid) * at[i]
    let z = Math.sin(turn[i] - mid) * at[i]
    const d = Math.hypot(x, z)
    const lim = arenaRadius - sizes[i]
    if (d > lim) { x *= lim / d; z *= lim / d }
    entries.push({ team: 1, formId, x, z })
  })
  return new Battle(data, entries, [a.slice(1)])
}
