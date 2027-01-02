import type { GameData } from '../sim/types.ts'
import { PALETTE } from '../render/look/index.ts'

/** メインの種の形。体の大きさの順も、そのまま見せる */
const BODY: Record<string, string> = {
  stone: '<path d="M3.5 16.5 5.5 10 11 7l7 1.5 3 7L17.5 21h-11z"/>',
  grass: '<path d="M12 5.5c3.6 3 6.2 5.8 6.2 9.2a6.2 6.2 0 0 1-12.4 0c0-3.4 2.6-6.2 6.2-9.2z"/>',
  bug: '<path d="M9.4 12.4a3.2 3.2 0 1 1 5.2 0 4.3 4.3 0 1 1-5.2 0z"/>',
  moon: '<path d="M14.5 6a7.4 7.4 0 1 0 5.3 11.3A7.2 7.2 0 0 1 14.5 6z"/>',
}
/** サブの種の飾り。角、葉、羽は体の後ろ、輪は体に掛ける */
const PART: Record<string, string> = {
  stone: '<path d="M4.5 12 3.5 1.5l7 7zM19.5 12l1-10.5-7 7z"/>',
  grass: '<path d="M12 10C6.5 10.5 3.5 7 3.5 2 8.5 2 12 4.5 12 10zM12 10c0-5.5 3.5-8 8.5-8 0 5-3 8.5-8.5 8z"/>',
  bug: '<ellipse cx="5.2" cy="9" rx="3.7" ry="6.2" transform="rotate(-28 5.2 9)"/><ellipse cx="18.8" cy="9" rx="3.7" ry="6.2" transform="rotate(28 18.8 9)"/>',
}

const RAMPS = PALETTE.species as Record<string, string[]>
const svg = (art: string, extra = '', y = 0): string => `<svg class="mark ${extra}" viewBox="0 ${y} 24 24" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${art}</svg>`
const body = (s: string): string => `<g fill="${RAMPS[s][3]}" stroke="${RAMPS[s][0]}">${BODY[s]}</g>`
const ring = (d: string): string => `<g fill="none"><path d="${d}" stroke="${RAMPS.moon[0]}" stroke-width="3.8"/><path d="${d}" stroke="${RAMPS.moon[4]}" stroke-width="1.7"/></g>`
const behind = (s: string): string => (s === 'moon' ? ring('M1.5 16.5C2 12 21 7.5 22.5 11.5') : `<g fill="${RAMPS[s][3]}" stroke="${RAMPS[s][0]}">${PART[s]}</g>`)
const front = (s: string): string => (s === 'moon' ? ring('M1.5 16.5C3.5 20.5 23 16 22.5 11.5') : '')

/** 型の印。形はメインの種、飾りはサブの種。名前を読まなくても、色が分からなくても見分けがつくように */
export function formMark(data: GameData, id: string, extra = ''): string {
  const { main, sub } = data.forms[id]
  return svg(behind(sub) + body(main) + front(sub), extra)
}
/** 表の見出し。印のどこがメインで、どこがサブかを見せる。飾りだけだと上に寄るので、真ん中へずらす */
export const bodyMark = (species: string): string => svg(body(species))
export const partMark = (species: string): string => svg(behind(species) + front(species), '', species === 'moon' ? 2 : -5)
/** 灯火。種の色の、小さな炎 */
export const emberMark = (species: string): string => svg(`<path d="M12 2.5c1 3.6 5.8 6.4 5.8 11.6a5.8 5.8 0 0 1-11.6 0c0-2.6 1.4-4.2 2.6-5.6.3 1.6 1 2.4 1.9 2.7-.4-2.8-.3-5.9 1.3-8.7z" fill="${RAMPS[species][3]}" stroke="${RAMPS[species][0]}"/><path d="M12 12.5c1.6 1.3 2.6 2.5 2.6 4.1a2.6 2.6 0 0 1-5.2 0c0-1.6 1-2.8 2.6-4.1z" fill="${RAMPS[species][4]}"/>`, 'ember')
