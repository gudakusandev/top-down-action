import type * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Move, Pose, Shape, Unit } from '../sim/types.ts'
import { contact, farther, live, sweeps } from '../sim/shapes.ts'
import { clamp } from '../sim/math.ts'
import { lineMat, overlay } from './materials.ts'
import { Edge, Strip, join, shapeParts } from './strip.ts'
import type { Marks } from './look/look.ts'

/** 濃さ [固まる前の範囲, 満ちた分, 固まった後の範囲, 満ちた分]。自分の大技は薄くし、濃い赤=相手の攻撃にする */
const OWN = [0.1, 0.18, 0.16, 0.26]
const FOE = [0.36, 0.54, 0.46, 0.64]
/** 特性で遅れて出る、通常技の続き。危険色は大技だけのものなので、敵味方の色で薄く出す */
const SOFT = [0.14, 0.2, 0.14, 0.2]

/** これから当たる所。t: 構え始めてからの時間 / hit: 当たり始める時間 */
export interface Zone { m: Move; shape: Shape; pose: Pose; radius: number; team: number; t: number; hit: number; active: number; aimed: boolean }

/** いま地面に描くべき範囲を、すべて挙げる。大技は構え始めから、体を離れた攻撃は当たり終わるまで */
export function zones(b: Battle): Zone[] {
  const out: Zone[] = []
  for (const u of b.units) {
    const a = u.action
    if (a.type !== 'move' || u.hp <= 0) continue
    const m = b.move(a.moveId)
    // 消えて背後へ回る技は、現れるまで、どこを斬るか分からない
    if (m.kind !== 'big' || (m.slip && a.t < m.slip.at + m.slip.ticks)) continue
    const s = b.strike(u)
    const base = { m, radius: b.form(u).radius, team: u.team, t: a.t, active: m.active, aimed: a.aimed }
    if (a.t <= m.windup + (m.delay === undefined ? m.active : 0)) out.push({ ...base, ...s, hit: m.windup + (m.delay ?? 0) })
    const { echo } = b.traitOf(u, m)
    if (echo && a.t <= m.windup) out.push({ ...base, ...farther(s.shape, s.pose, echo.step), hit: m.windup + echo.delay })
  }
  for (const w of b.blows) {
    const m = b.move(w.moveId)
    if (w.shape.type !== 'shot') out.push({ m, shape: w.shape, pose: w.pose, radius: w.pose.radius, team: w.team, t: m.windup + w.t, hit: m.windup + w.wait, active: w.active, aimed: true })
  }
  return out
}

/** 1つの範囲の表示。面、満ちていく分、縁、動いていく当たり */
class Mark {
  area: Strip
  fill: Strip
  front: Strip
  edge: Edge
  constructor(scene: THREE.Scene, c: Marks) {
    this.area = new Strip(overlay(c.danger, 0.3), 6)
    this.fill = new Strip(overlay(c.danger, 0.5), 7)
    this.front = new Strip(overlay(c.text, 0.8), 8.2)
    this.edge = new Edge(lineMat(c.danger), 8)
    scene.add(...this.all)
  }
  get all(): THREE.Object3D[] { return [this.area.mesh, this.fill.mesh, this.front.mesh, this.edge.line] }
  hide(): void { for (const o of this.all) o.visible = false }
}

/** 地面の危険色。相手の範囲は、自分の体に当たる少し前に満ちて、縁が白く光る。その瞬間に回避を押せば、見切りになる */
export class DangerMarks {
  marks: Mark[] = []
  private scene: THREE.Scene
  private colors: Marks
  constructor(scene: THREE.Scene, colors: Marks) { this.scene = scene; this.colors = colors }

  update(b: Battle, self: Unit): void {
    const list = zones(b)
    const c = this.colors
    while (this.marks.length < list.length) this.marks.push(new Mark(this.scene, c))
    this.marks.forEach((v, i) => {
      const z = list[i]
      v.hide()
      const parts = z ? shapeParts(z.shape, z.pose) : []
      if (!parts.length) return
      const ours = z.team === self.team
      const big = z.m.kind === 'big'
      const pairs = join(parts)
      const tone = big ? c.danger : ours ? c.ally : c.enemy
      const [base0, fill0, base1, fill1] = !big ? SOFT : ours ? OWN : FOE
      // 動いていく当たりは、自分の体に届く時に合わせる
      const late = ours ? 0 : contact(z.m, z.shape, z.active, z.pose, self.x, self.z, b.form(self).radius)
      const press = z.hit + (late === Infinity ? 0 : late) - b.data.rules.just.ticks
      v.area.set(pairs)
      v.area.mesh.material.color.copy(tone)
      v.area.mesh.material.opacity = z.aimed ? base1 : base0
      v.fill.set(pairs, 0, clamp(z.t / Math.max(1, z.hit - b.data.rules.just.ticks), 0.02, 1))
      v.fill.mesh.material.color.copy(tone)
      v.fill.mesh.material.opacity = z.aimed ? fill1 : fill0
      v.edge.set(parts)
      // 縁の色で、だれの技かを分ける。自分の範囲は自分の色、相手の範囲は赤で、よける時に白く光る
      const now = !ours && z.t >= press && z.t <= z.hit + (late === Infinity ? 0 : late)
      v.edge.line.material.color.copy(now ? c.text : ours ? c.ally : tone)
      v.area.mesh.visible = v.fill.mesh.visible = v.edge.line.visible = true
      if (z.t > z.hit && sweeps(z.m, z.shape)) {
        const p = clamp((z.t - z.hit) / z.active, 0, 1)
        const at = live(z.m, z.shape, p, z.radius)
        v.front.set(at.type === 'ring' ? ringPairs(at, z.pose) : join(shapeParts(at, z.pose)))
        v.front.mesh.visible = true
      }
    })
  }
}

/** 縮んでいく輪の、いまの所だけ */
function ringPairs(s: Extract<Shape, { type: 'ring' }>, p: Pose): ReturnType<typeof join> {
  const half = 180 - s.open
  const arc: Shape = { type: 'arc', inner: Math.max(0, s.radius - s.thick / 2), outer: s.radius + s.thick / 2, halfAngle: half }
  return join(shapeParts(arc, { ...p, x: p.aimX, z: p.aimZ, radius: 0 }))
}
