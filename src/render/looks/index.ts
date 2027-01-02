import moon from '../../../data/looks/moon.json' with { type: 'json' }
import lamp from '../../../data/looks/lamp.json' with { type: 'json' }
import print from '../../../data/looks/print.json' with { type: 'json' }
import type { Look, Palette } from './look.ts'
import { makeMoon } from './moon.ts'
import { makeLamp } from './lamp.ts'
import { makePrint } from './print.ts'

/** 見比べる画風の案。1つに決めたら、残りは消す */
export const LOOKS: Record<string, { palette: Palette; make: (p: Palette) => Look }> = {
  moon: { palette: moon, make: makeMoon },
  lamp: { palette: lamp, make: makeLamp },
  print: { palette: print, make: makePrint },
}
export const LOOK_IDS = Object.keys(LOOKS)

let now = LOOK_IDS[0]
/** いまの画風の色。文字やボタンの側でも使う */
export const palette = (): Palette => LOOKS[now].palette
export function chooseLook(id: string): Look {
  now = id
  const { palette: p, make } = LOOKS[id]
  return make(p)
}
