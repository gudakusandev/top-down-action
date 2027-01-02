import type { GameData } from '../sim/types.ts'
import { palette } from '../render/looks/index.ts'

/** 型の印。色は体の色、大きさは体の大きさ。名前を読まなくても、残りが分かるように */
export function formMark(data: GameData, id: string, extra = ''): string {
  const f = data.forms[id]
  const c = (palette().species as Record<string, string[]>)[f.look.main]
  return `<i class="mark ${f.size} ${extra}" style="--c1:${c[3]};--c2:${c[1]}"></i>`
}
