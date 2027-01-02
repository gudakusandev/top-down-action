import type * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Move, Pose, Shape, Unit } from '../sim/types.ts'
import { contact, farther, live, sweeps } from '../sim/shapes.ts'
import { clamp } from '../sim/math.ts'
import { lineMat, overlay } from './materials.ts'
import { Edge, type Pairs, Strip, chevron, join, shapeParts } from './strip.ts'
import type { Marks } from './look/look.ts'

/** 濃さ [固まる前の範囲, 満ちた分, 固まった後の範囲, 満ちた分]。自分の大技は薄くし、濃い赤=相手の攻撃にする */
const OWN = [0.1, 0.18, 0.16, 0.26]
const FOE = [0.36, 0.54, 0.46, 0.64]
/** 特性で遅れて出る、通常技の続き。危険色は大技だけのものなので、敵味方の色で薄く出す */
const SOFT = [0.14, 0.2, 0.14, 0.2]
/** 気力が足りない技の続きは、さらにこの割合まで薄くする */
const FAINT = 0.4

/** 体から先がこれより短い技は、範囲が体の下に隠れる。太い縁を、体の上にも通して描く */
const SHORT = 40
/** 自分の体の半径に足す長さ。[これより小さい範囲は体の下、これより小さい範囲は足元の輪の下] に隠れる */
const UNDER = [6, 12]
/** 隠れる範囲の、太い縁(画素) */
const RIM = 2

/** 範囲の大きさ。体の下に隠れるかを見る。長く伸びる技と、体を囲む技は隠れない */
function span(s: Shape): number {
  if (s.type === 'circle' || s.type === 'cluster') return s.radius
  if (s.type === 'bar') return s.halfLength
  return (s.type === 'line' || s.type === 'arc') && s.outer <= SHORT ? 0 : Infinity
}

/** 縮む輪の中は、輪が届くまで当たらない。塗りをここまで薄くして、輪と切れ目を目立たせる */
const INSIDE = 0.3

/** これから当たる所。t: 構え始めてからの時間 / hit: 当たり始める時間 */
export interface Zone { m: Move; shape: Shape; pose: Pose; radius: number; team: number; t: number; hit: number; active: number; aimed: boolean; faint?: boolean }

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
    if (w.shape.type !== 'shot') out.push({ m, shape: w.shape, pose: w.pose, radius: w.pose.radius, team: w.team, t: m.windup + w.t, hit: m.windup + w.wait, active: w.active, aimed: true, faint: b.isFaint(w.serial) })
  }
  return out
}

/** 1つの範囲の表示。面、満ちていく分、縁、動いていく当たり */
class Mark {
  area: Strip
  fill: Strip
  front: Strip
  edge: Edge
  over: Strip
  constructor(scene: THREE.Object3D, c: Marks) {
    this.area = new Strip(overlay(c.danger, 0.3), 6)
    this.fill = new Strip(overlay(c.danger, 0.5), 7)
    this.front = new Strip(overlay(c.text, 0.8), 8.2)
    this.edge = new Edge(lineMat(c.danger), 8)
    this.over = new Strip(overlay(c.danger), 8.3)
    scene.add(...this.all)
  }
  get all(): THREE.Object3D[] { return [this.area.mesh, this.fill.mesh, this.front.mesh, this.edge.line, this.over.mesh] }
  hide(): void { for (const o of this.all) o.visible = false }
}

/** 地面の危険色。相手の範囲は、自分の体に当たる少し前に満ちて、縁が白く光る。その瞬間に回避を押せば、見切りになる */
export class DangerMarks {
  marks: Mark[] = []
  private scene: THREE.Object3D
  private colors: Marks
  constructor(scene: THREE.Object3D, colors: Marks) { this.scene = scene; this.colors = colors }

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
      const dim = z.faint ? FAINT : 1
      const ring = z.shape.type === 'ring' ? z.shape : null
      const tone = big ? c.danger : ours ? c.ally : c.enemy
      const [base0, fill0, base1, fill1] = !big ? SOFT : ours ? OWN : FOE
      const on = z.t > z.hit
      const now = on && sweeps(z.m, z.shape) ? live(z.m, z.shape, clamp((z.t - z.hit) / z.active, 0, 1), z.radius) : null
      // 動いていく当たりは、自分の体に届く時に合わせる
      const late = ours ? 0 : contact(z.m, z.shape, z.active, z.pose, self.x, self.z, b.form(self).radius)
      const press = z.hit + (late === Infinity ? 0 : late) - b.data.rules.just.ticks
      // 通り過ぎて、もう当たらない所は消していく
      const rest = now ? shapeParts(ahead(z.m, z.shape, now), z.pose) : parts
      const pairs = join(rest)
      v.area.set(pairs)
      v.area.mesh.material.color.copy(tone)
      // 当たった後の赤は、次の動きの邪魔になるので薄くする
      v.area.mesh.material.opacity = (z.aimed ? base1 : base0) * dim * (ring ? INSIDE : on && !now ? 0.6 : 1)
      v.area.mesh.visible = true
      if (!on) {
        // 満ちるのは、初めに当たる所。輪は、縮み始める縁だけ
        v.fill.set(ring ? ringPairs(ring, z.pose) : pairs, 0, clamp(z.t / Math.max(1, z.hit - b.data.rules.just.ticks), 0.02, 1))
        v.fill.mesh.material.color.copy(tone)
        v.fill.mesh.material.opacity = (z.aimed ? fill1 : fill0) * dim
        v.fill.mesh.visible = true
      }
      // 縁の色で、だれの技かを分ける。自分の範囲は自分の色、相手の範囲は赤で、よける時に白く光る
      const white = !ours && z.t >= press && z.t <= z.hit + (late === Infinity ? 0 : late)
      const rim = white ? c.text : ours ? c.ally : tone
      v.edge.set(rest)
      v.edge.line.material.color.copy(rim)
      v.edge.line.material.opacity = dim
      v.edge.line.visible = true
      const hid = span(z.shape) - b.form(self).radius
      if (big && !ours && !on && hid < UNDER[1]) {
        v.over.rim(outline(z.shape, z.pose), RIM)
        v.over.mesh.material.color.copy(rim)
        v.over.mesh.material.depthTest = hid >= UNDER[0]
        v.over.mesh.visible = true
      }
      if (ring) v.front.set(now?.type === 'ring' ? ringPairs(now, z.pose) : ringFrame(ring, z.pose, z.t / z.hit))
      else if (now?.type === 'line' && z.m.grow) v.front.set(join(shapeParts({ ...now, inner: Math.max(now.inner, now.outer - 7) }, z.pose)))
      v.front.mesh.visible = ring !== null || (now !== null && z.m.grow !== undefined)
      v.front.mesh.material.color.copy(now ? c.text : rim)
      v.front.mesh.material.opacity = ours && !now ? 0.6 : 0.9
    })
  }
}

/** 縁を取るための形。横長の帯は真ん中で2つに分かれているので、1つの四角に直す */
const outline = (s: Shape, p: Pose): Pairs[] =>
  s.type === 'bar' ? shapeParts({ type: 'line', inner: -s.halfWidth, outer: s.halfWidth, halfWidth: s.halfLength }, { ...p, x: p.aimX, z: p.aimZ, radius: 0 }) : shapeParts(s, p)

type Ring = Extract<Shape, { type: 'ring' }>

/** 動いていく当たりの、いまの所から先 */
function ahead(m: Move, whole: Shape, now: Shape): Shape {
  if (now.type === 'line' && whole.type === 'line' && m.path === 'roll') return { ...whole, inner: now.inner }
  return now.type === 'ring' ? now : whole
}

/** 構えている間の輪。切れ目の両わきを太く示し、くの字が真ん中へ寄って、縮む向きを教える */
function ringFrame(s: Ring, p: Pose, q: number): Pairs {
  const half = Math.PI - (s.open * Math.PI) / 180
  const r = s.radius + s.thick / 2
  const ends = [-1, 1].map((k): Pairs => {
    const a = p.facing + k * half
    const [c, n] = [Math.cos(a), Math.sin(a)]
    return [0, r].map((d) => [p.aimX + c * d - n * 1.3, p.aimZ + n * d + c * 1.3, p.aimX + c * d + n * 1.3, p.aimZ + n * d - c * 1.3])
  })
  const d = s.radius - s.thick - 8 - (s.radius * 0.4) * ((q * 3) % 1)
  const marks = [-2, -1, 0, 1, 2].map((i) => {
    const a = p.facing + (i / 2.5) * half
    return chevron(p.aimX + Math.cos(a) * d, p.aimZ + Math.sin(a) * d, a + Math.PI, 7, 3)
  })
  return join([...ends, ...marks])
}

/** 縮んでいく輪の、いまの所だけ */
function ringPairs(s: Ring, p: Pose): Pairs {
  const half = 180 - s.open
  const arc: Shape = { type: 'arc', inner: Math.max(0, s.radius - s.thick / 2), outer: s.radius + s.thick / 2, halfAngle: half }
  return join(shapeParts(arc, { ...p, x: p.aimX, z: p.aimZ, radius: 0 }))
}
