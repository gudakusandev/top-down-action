import type { Form } from '../../sim/types.ts'
import type { Figure, Kit } from '../figure.ts'
import { type Palette, type Species, ramps } from './look.ts'
import { type Draft, onlyRim } from './parts.ts'
import { stoneFigure } from './stone.ts'
import { grassFigure } from './grass.ts'
import { bugFigure } from './bug.ts'
import { moonFigure } from './moon.ts'

/** 体の輪郭はメインの種で決まり、飾りはサブの種で決まる。種ごとに1つのファイル */
const BUILD: Record<Species, (d: Draft) => Figure> = { stone: stoneFigure, grass: grassFigure, bug: bugFigure, moon: moonFigure }

export function lampFigure(p: Palette, form: Form, k: Kit, bare: boolean): Figure {
  const [main, sub] = ramps(p, form, bare)
  const f = BUILD[form.main as Species]({ k, kind: bare ? null : form.sub as Species, main, sub, shine: k.skin(Array(5).fill(p.text)) })
  onlyRim(k.root)
  return f
}
