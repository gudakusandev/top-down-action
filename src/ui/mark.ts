import type { GameData } from '../sim/types.ts'
import colors from '../../data/colors.json' with { type: 'json' }

/** 型の印。色は体の色、大きさは体の大きさ。名前を読まなくても、残りが分かるように */
export function formMark(data: GameData, id: string, extra = ''): string {
  const f = data.forms[id]
  const pal = colors.forms[f.look.palette as keyof typeof colors.forms]
  return `<i class="mark ${f.size} ${extra}" style="--c1:${pal.main[3]};--c2:${pal.main[1]}"></i>`
}
