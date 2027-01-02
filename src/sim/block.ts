import type { Unit } from './types.ts'
import type { Battle } from './battle.ts'
import { TAU } from './math.ts'

/** 全周を何方向に分けて調べるか */
const DIRS = 36
/** この先まで歩けなければ、ふさがれているとみなす */
const STEP_OUT = 80
/** 戦場の端がこれより近ければ、そちらへは歩けないとみなす */
const WALL = 24

/** 歩いて出られる方向が、全周のうち何割あるか。wall: 戦場の端もふさいでいるものに数える */
export function openShare(b: Battle, me: Unit, wall: boolean): number {
  const r = b.form(me).radius
  const lim = b.data.rules.arenaRadius - r
  const foes = b.enemies(me)
  let open = 0
  for (let i = 0; i < DIRS; i++) {
    const a = (i / DIRS) * TAU
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    if (wall && Math.hypot(me.x + dx * WALL, me.z + dz * WALL) > lim) continue
    const shut = foes.some((o) => {
      // 自分より小さい相手は、押しのけて歩ける
      if (b.form(o).radius < r) return false
      const rx = o.x - me.x
      const rz = o.z - me.z
      const along = rx * dx + rz * dz
      if (along <= 0) return false
      const t = Math.min(along, STEP_OUT)
      // 触れているだけの相手の横は抜けられるので、少し小さく見る
      return Math.hypot(rx - dx * t, rz - dz * t) < (b.form(o).radius + r) * 0.95
    })
    const wall2 = shut || b.things.some((w) => b.bars(w, me) && [20, 40, 60, STEP_OUT].some((d) => b.toThing(w, me.x + dx * d, me.z + dz * d) < r * 0.95))
    if (!wall2) open++
  }
  return open / DIRS
}

/** 敵の居る方角のうち、いちばん広く空いている角度(度) */
export function widestHole(b: Battle, me: Unit): number {
  const at = b.enemies(me).map((o) => Math.atan2(o.z - me.z, o.x - me.x)).sort((p, q) => p - q)
  if (at.length === 0) return 360
  let best = 0
  at.forEach((a, i) => { best = Math.max(best, i + 1 < at.length ? at[i + 1] - a : at[0] + TAU - a) })
  return (best / TAU) * 360
}
