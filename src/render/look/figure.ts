import * as THREE from 'three'
import type { Form } from '../../sim/types.ts'
import type { Figure, Kit } from '../figure.ts'
import { type Palette, type Species, ramps } from './look.ts'
import { type Draft, onlyRim } from './parts.ts'
import { stoneFigure } from './stone.ts'
import { grassFigure } from './grass.ts'
import { bugFigure } from './bug.ts'
import { moonFigure } from './moon.ts'
import { ball } from './shapes.ts'

/** 体の輪郭はメインの種で決まり、飾りはサブの種で決まる。種ごとに1つのファイル */
const BUILD: Record<Species, (d: Draft) => Figure> = { stone: stoneFigure, grass: grassFigure, bug: bugFigure, moon: moonFigure }

/** 苔の付く所。体の半径に対する、前後と左右。古びるごとに、この順に2つずつ増える */
const MOSS: [number, number, number][] = [[-0.3, 0.34, 0.3], [-0.12, -0.46, 0.22], [-0.56, -0.12, 0.27], [0.08, 0.56, 0.2], [-0.42, 0.62, 0.22], [-0.06, 0.06, 0.24]]

/** 長く一緒に戦った体に、上を向いた面へ苔を付ける。形はどの型とも違うので、真上から当たる所を探して置く */
function moss(p: Palette, form: Form, k: Kit, { radius: r, hide }: Figure, worn: number): void {
  const list = MOSS.slice(0, worn * 2)
  if (!list.length) return
  // 草の体や、草の生えた石は緑なので、苔の代わりに、石に付く白っぽい地衣にする
  const green = form.main === 'grass' || (form.main === 'stone' && form.sub === 'grass')
  const skin = k.skin(green ? p.species.moon : p.species.grass)
  const body = hide ?? k.root.children.flatMap((o) => { const all: THREE.Mesh[] = []; o.traverse((m) => { if (m instanceof THREE.Mesh && (m.material === k.main || m.material === k.sub)) all.push(m) }); return all })
  k.root.updateMatrixWorld(true)
  const ray = new THREE.Raycaster()
  for (const [x, z, size] of list) {
    const top = new THREE.Vector3(x * r, 400, z * r)
    ray.set(k.root.localToWorld(top), new THREE.Vector3(0, -1, 0))
    const hit = ray.intersectObjects(body, false)[0]
    if (!hit) continue
    const on = hide ? hit.object : hit.object.parent!
    const at = on.worldToLocal(hit.point.clone())
    k.add(ball(Math.max(2.8, r * size)), skin, [at.x, at.y, at.z], { scale: [1, 0.42, 1], parent: on, line: false, cast: false })
  }
}

export function lampFigure(p: Palette, form: Form, k: Kit, bare: boolean, worn: number): Figure {
  const [main, sub] = ramps(p, form, bare)
  const f = BUILD[form.main as Species]({ k, kind: bare ? null : form.sub as Species, main, sub, shine: k.skin(Array(5).fill(p.text)) })
  moss(p, form, k, f, worn)
  onlyRim(k.root)
  return f
}
