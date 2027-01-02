import type { Form } from '../../sim/types.ts'
import type { Figure, Kit } from '../figure.ts'
import type { Palette, Species } from './look.ts'
import { type Draft, onlyRim } from './parts.ts'
import { stoneFigure } from './stone.ts'
import { grassFigure } from './grass.ts'
import { bugFigure } from './bug.ts'
import { moonFigure } from './moon.ts'

/** 体の輪郭はメインの種で決まり、飾りはサブの種で決まる。種ごとに1つのファイル */
const BUILD: Record<Species, (d: Draft) => Figure> = { stone: stoneFigure, grass: grassFigure, bug: bugFigure, moon: moonFigure }

export function lampFigure(p: Palette, form: Form, k: Kit): Figure {
  const [main, sub] = [form.main, form.sub] as Species[]
  const f = BUILD[main]({ k, kind: sub, main: p.species[main], sub: p.species[sub], shine: k.skin(Array(5).fill(p.text)) })
  onlyRim(k.root)
  return f
}
