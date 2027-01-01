import rules from '../../data/rules.json' with { type: 'json' }
import forms from '../../data/forms.json' with { type: 'json' }
import moves from '../../data/moves.json' with { type: 'json' }
import ai from '../../data/ai.json' with { type: 'json' }
import type { Band, Form, GameData, Move } from './types.ts'
import { BANDS } from './types.ts'

/** データファイルの写しを作る。調整画面や試験で書き換えても、元は変わらない */
export function loadData(): GameData {
  return structuredClone({ rules, forms, moves, ai }) as unknown as GameData
}

/** 動かない相手に当たる距離の範囲(縁から縁)。撃つ側の体の半径だけに依存する部分も含む */
export function gapRange(move: Move, selfRadius: number): { min: number; max: number } {
  const dash = move.dash?.max ?? 0
  const s = move.shape
  switch (s.type) {
    case 'arc':
    case 'line':
      return { min: s.inner, max: s.outer + dash }
    case 'circle':
      if (s.at === 'target') return { min: s.minRange ?? 0, max: s.range ?? 0 }
      return { min: 0, max: s.radius - selfRadius + dash }
    case 'shot':
      return { min: 0, max: s.range }
  }
}

/** 動かない相手に、実際に当たるいちばん遠い距離。画面に描く用。狙う位置に円を出す技は、円の広さと相手の体の分だけ外にも届く */
export function trueReach(move: Move, selfRadius: number, targetRadius: number): number {
  const s = move.shape
  return gapRange(move, selfRadius).max + (s.type === 'circle' && s.at === 'target' ? s.radius + targetRadius : 0)
}

/** その型の技のうち、いちばん遠くまで届く距離 */
export function longestReach(data: GameData, form: Form): number {
  let best = 0
  for (const b of BANDS) {
    for (const id of [form.moves[b].normal, form.moves[b].big]) {
      if (id) best = Math.max(best, gapRange(data.moves[id], form.radius).max)
    }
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

/** データの書き間違いを見つける。問題がなければ空 */
export function checkData(data: GameData): string[] {
  const out: string[] = []
  for (const [id, f] of Object.entries(data.forms)) {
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
      }
    }
  }
  return out
}
