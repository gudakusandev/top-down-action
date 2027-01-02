import rules from '../../data/rules.json' with { type: 'json' }
import forms from '../../data/forms.json' with { type: 'json' }
import moves from '../../data/moves.json' with { type: 'json' }
import ai from '../../data/ai.json' with { type: 'json' }
import species from '../../data/species.json' with { type: 'json' }
import things from '../../data/things.json' with { type: 'json' }
import type { Band, Form, GameData, Move } from './types.ts'
import { BANDS } from './types.ts'
import { clamp } from './math.ts'
import { atTarget } from './shapes.ts'

/** データファイルの写しを作る。調整画面や試験で書き換えても、元は変わらない */
export function loadData(): GameData {
  return complete(structuredClone({ rules, species, things, forms, moves, ai }) as unknown as GameData)
}

/** 体の大きさは、メインの種で決まる。型のデータには書かない */
export function complete(data: GameData): GameData {
  for (const f of Object.values(data.forms)) {
    const s = data.species[f.main]
    f.size ??= s.size
    f.radius ??= s.radius
  }
  return data
}

/** 動かない相手に当たる距離の範囲(縁から縁)。根もとが空いた技は、相手の体が大きいほど近くでも触れる */
export function gapRange(move: Move, selfRadius: number, targetRadius = 0): { min: number; max: number } {
  const dash = move.dash?.max ?? 0
  const s = move.shape
  if (move.path === 'behind') return { min: 0, max: move.range ?? 0 }
  switch (s.type) {
    case 'arc':
    case 'line':
      return { min: Math.max(0, s.inner - targetRadius * 2), max: s.outer + dash }
    case 'circle':
      if (s.at === 'target') return { min: s.minRange ?? 0, max: s.range ?? 0 }
      return { min: 0, max: s.radius - selfRadius + dash }
    case 'bar':
    case 'cluster':
    case 'ring':
      return { min: s.minRange ?? 0, max: s.range }
    case 'shot':
    case 'none':
      return { min: 0, max: s.range }
  }
}

/** gapRange の遠い側だけ。毎ティック何度も使うので、入れ物を作らない */
function farEnd(move: Move, selfRadius: number): number {
  const s = move.shape
  if (move.path === 'behind') return move.range ?? 0
  if (s.type === 'arc' || s.type === 'line') return s.outer + (move.dash?.max ?? 0)
  if (s.type === 'circle' && s.at === 'self') return s.radius - selfRadius + (move.dash?.max ?? 0)
  return s.range ?? 0
}

/** 動かない相手に、実際に当たるいちばん遠い距離。画面に描く用。狙う位置に出す技は、範囲の広さと相手の体の分だけ外にも届く */
export function trueReach(move: Move, selfRadius: number, targetRadius: number): number {
  const s = move.shape
  let wide = 0
  if (s.type === 'bar') wide = s.halfWidth + targetRadius
  else if (s.type === 'cluster') wide = s.radius + targetRadius + Math.max(...s.spots.map(([f, w]) => (w === 0 ? f : 0)))
  else if (s.type === 'ring' || (s.type === 'circle' && atTarget(s))) wide = s.radius + targetRadius
  return gapRange(move, selfRadius).max + wide
}

/** 構え終わってから、その距離の相手に当たるまでのティック数 */
export function lateTicks(m: Move, gap: number): number {
  const s = m.shape
  const wait = m.delay ?? 0
  if (s.type === 'shot') return (gap / s.speed) * 60
  if (s.type === 'line' && (m.grow || m.path === 'roll')) return m.active * clamp((gap - s.inner) / (s.outer - s.inner), 0, 1)
  // 輪は、縮んで真ん中の体に触れるまで
  if (s.type === 'ring') return wait + m.active * 0.7
  return wait
}

/** 全部当てたときの威力。続きの技と、置いた物が撃つ分も入れる */
export function fullPower(data: GameData, m: Move): number {
  const gun = m.leave ? data.things[m.leave].shoots : undefined
  return m.power * (m.times ?? 1) + (m.next ? data.moves[m.next].power : 0) + (gun ? data.moves[gun.move].power * gun.times : 0)
}

/** その技から続く技と、置いた物が撃つ技も合わせた名前 */
export function chainOf(data: GameData, id: string): string[] {
  const m = data.moves[id]
  const gun = m.leave ? data.things[m.leave].shoots : undefined
  return [id, ...(m.next ? [m.next] : []), ...(gun ? [gun.move] : [])]
}

/** その型が、その技を出すときの威力の倍率 */
export const might = (form: Form, move: string): number => form.stats.power * (form.lent?.[move] ?? 1)

/** その型の技のうち、いちばん遠くまで届く距離 */
export function longestReach(data: GameData, form: Form): number {
  let best = 0
  for (const b of BANDS) {
    const { normal, big } = form.moves[b]
    best = Math.max(best, farEnd(data.moves[normal], form.radius))
    if (big) best = Math.max(best, farEnd(data.moves[big], form.radius))
  }
  return best
}

/** 行き過ぎの余裕を見込んで、いまの距離帯を決める */
export function nextBand(form: Form, current: Band, gap: number, margin: number): Band {
  let i = BANDS.indexOf(current)
  while (i < 2 && gap > form.bands[BANDS[i]] + margin) i++
  while (i > 0 && gap < form.bands[BANDS[i - 1]] - margin) i--
  return BANDS[i]
}

/** 余裕なしで、距離から素直に決まる距離帯 */
export function plainBand(form: Form, gap: number): Band {
  return gap <= form.bands.near ? 'near' : gap <= form.bands.mid ? 'mid' : 'far'
}

/** 縛りが解けてから、次の大技が当たるまでに、最低これだけは動ける(ティック) */
const FREE = 18

/** 縛れる長さの上限。当てた側が動けるようになって、すぐに自分の大技を出しても、避ける間が残る長さ */
export function fairHold(data: GameData, form: Form, m: Move): number {
  const after = m.recovery + (m.delay === undefined ? m.active : 1) - lateTicks(m, 0)
  const next = Math.min(...BANDS.map((b) => form.moves[b].big).filter((id) => id !== null).map((id) => data.moves[id].windup))
  return after + next - FREE
}

/** データの書き間違いを見つける。問題がなければ空 */
export function checkData(data: GameData): string[] {
  const out: string[] = []
  for (const [id, m] of Object.entries(data.moves)) {
    if (m.next && !data.moves[m.next]) out.push(`${id}: 続きの技 ${m.next} がない`)
    if (m.leave && !data.things[m.leave]) out.push(`${id}: 物 ${m.leave} がない`)
    if (m.times && m.active % m.times !== 0) out.push(`${id}: 当たる長さが、回数で割り切れない`)
    if (m.path === 'roll' && m.shape.type !== 'line') out.push(`${id}: 転がる技は直線だけ`)
    if ((m.path === 'behind') !== (m.slip !== undefined)) out.push(`${id}: 背後へ回る技には slip が要る`)
    if (m.slip && m.slip.ticks < 2) out.push(`${id}: 消えている時間が短すぎる`)
    if (m.slip && m.slip.at + m.slip.ticks > m.windup - m.aimLock) out.push(`${id}: 背後に出る前に、範囲が固まる`)
    if (m.away && m.away.wait + m.away.ticks > m.recovery) out.push(`${id}: 後ろへ跳び終わる前に、動けるようになる`)
    if ((m.path === 'leap' || m.path === 'loop') && !(m.shape.type === 'circle' && m.shape.at === 'target')) out.push(`${id}: ${m.path} は、狙う位置の円だけ`)
  }
  for (const [id, s] of Object.entries(data.species)) {
    for (const k of [s.dodge.leave, s.trait.leave]) if (k && !data.things[k]) out.push(`${id}: 物 ${k} がない`)
    if (s.dodge.invuln > s.dodge.ticks) out.push(`${id}: 回避より、当たらない間の方が長い`)
    if (s.dodge.invuln <= data.rules.just.ticks) out.push(`${id}: 見切れるのに、当たってしまう間がある`)
  }
  for (const [id, t] of Object.entries(data.things)) if (t.shoots && !data.moves[t.shoots.move]) out.push(`${id}: 技 ${t.shoots.move} がない`)
  for (const [id, f] of Object.entries(data.forms)) {
    if (!data.species[f.main] || !data.species[f.sub]) { out.push(`${id}: 種がない`); continue }
    if (!(f.bands.near < f.bands.mid && f.bands.mid < f.bands.far)) out.push(`${id}: 距離帯の順番が逆`)
    if (f.moves[f.worst].big) out.push(`${id}: 苦手距離に大技がある`)
    if (f.best === f.worst) out.push(`${id}: 得意距離と苦手距離が同じ`)
    for (const b of BANDS) {
      const slot = f.moves[b]
      const n = data.moves[slot.normal]
      if (!n) { out.push(`${id}: 技 ${slot.normal} がない`); continue }
      if (n.kind !== 'normal') out.push(`${id}: ${slot.normal} は通常技ではない`)
      if (b !== f.worst && !slot.big) out.push(`${id}: ${b} に大技がない`)
      const reach = gapRange(n, f.radius).max
      if (reach < f.bands[b] + data.rules.bandMargin) out.push(`${id}: ${n.name} が ${b} の端まで届かない`)
      if (slot.big) {
        const g = data.moves[slot.big]
        if (!g) { out.push(`${id}: 技 ${slot.big} がない`); continue }
        if (g.kind !== 'big') out.push(`${id}: ${slot.big} は大技ではない`)
        if (g.hold && g.hold > fairHold(data, f, g)) out.push(`${id}: ${g.name} の縛りが長く、次の大技を避けられない`)
      }
    }
  }
  return out
}
