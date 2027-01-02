import * as THREE from 'three'
import type { Form, Move, Unit } from '../sim/types.ts'
import { clamp, lerp } from '../sim/math.ts'
import { CastShadow, Holes, Outline, overlay } from './materials.ts'
import { type Figure, Kit } from './figure.ts'
import type { Look, Marks } from './look/look.ts'

/** 体の動きの目標値。部品ごとの形はこれを読んで決める */
interface Motion {
  /** 前後のずれ(前が+) */ lean: number
  /** 浮き */ hop: number
  /** 縦の伸び(+)縮み(-) */ stretch: number
  shake: number
  /** 腕や玉の動き。0: 構え / -1: 引ききった / 1: 出しきった */ swing: number
  style: 'rest' | 'sweep' | 'slam' | 'thrust' | 'throw' | 'cast'
  tilt: number
}

/** 出てくる1体が降りてくる高さと、着地までの割合 */
const DROP = 90
export const LAND = 0.55
const easeOut = (p: number): number => 1 - (1 - p) ** 3
const { smoothstep } = THREE.MathUtils

function styleOf(m: Move): Motion['style'] {
  if (m.shape.type === 'arc') return m.kind === 'big' ? 'slam' : 'sweep'
  if (m.shape.type === 'circle') return m.shape.at === 'self' ? 'slam' : 'cast'
  if (m.shape.type === 'shot') return 'throw'
  return m.kind === 'big' ? 'cast' : 'thrust'
}

/**
 * 1体のヨモリ。動きはここで決め、形と材質は画風(Look)から受け取る。
 * 後からモデルのファイルに差し替えるときは、Look.figure の中だけを替える。手前の向きは体の +x。
 */
export class Body {
  group = new THREE.Group()
  private inner = new THREE.Group()
  private contact: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private shadow: CastShadow
  private dark: { cast: number; contact: number }
  private kit: Kit
  private figure: Figure
  private outline: Outline
  private shells: THREE.InstancedBufferGeometry[] = []
  /** 後ろに隠れた相手を見せるために、体を透かす場所 */
  holes = new Holes()
  private cur: Motion = { lean: 0, hop: 0, stretch: 0, shake: 0, swing: 0, style: 'rest', tilt: 0 }
  private level = 2
  private flash = 0
  private time = Math.random() * 10
  private form: Form
  private marks: Marks
  /** 動きの大きさ。大きい体ほど大きく動くが、体の比ほどは増やさない */
  private reach: number
  private enterTicks: number

  constructor(form: Form, enterTicks: number, look: Look, marks: Marks) {
    this.form = form
    this.enterTicks = enterTicks
    this.marks = marks
    this.reach = Math.sqrt(form.radius / 14)
    this.outline = new Outline(this.holes, marks.ink)
    const { lamp, max, cast, contact } = look.shadow
    const species = look.palette.species as Record<string, string[]>
    this.dark = { cast, contact }
    this.shadow = new CastShadow(marks.ink, cast, lamp, max)
    this.contact = new THREE.Mesh(new THREE.CircleGeometry(form.radius * 0.95, 24), overlay(marks.ink, contact))
    this.contact.rotation.x = -Math.PI / 2
    this.contact.renderOrder = 1.2
    this.group.add(this.contact, this.inner)
    this.kit = new Kit(this.inner, (ramp) => look.skin(ramp, this.holes), species[form.look.main], species[form.look.sub], marks.ink, this.outline, this.shadow)
    this.figure = look.figure(form, this.kit)
    this.inner.traverse((o) => { if (o instanceof THREE.Mesh && o.material === this.outline) this.shells.push(o.geometry) })
  }

  hit(strong: boolean): void { this.flash = strong ? 0.14 : 0.08 }
  get top(): number { return this.figure.height }

  private motion(u: Unit, move: (id: string) => Move, alpha: number): Motion {
    const a = u.action
    const t = u.freeze > 0 || a.type === 'idle' ? (a.type === 'idle' ? 0 : a.t) : a.t - 1 + alpha
    const m: Motion = { lean: 0, hop: 0, stretch: 0, shake: 0, swing: 0, style: 'rest', tilt: 0 }
    if (a.type === 'enter') {
      // 上から降りてきて、着地で一度つぶれる
      const q = clamp(t / (this.enterTicks * LAND), 0, 1)
      const r = clamp((t / this.enterTicks - LAND) / (1 - LAND), 0, 1)
      m.hop = (DROP * (1 - q * q)) / this.reach
      m.stretch = q < 1 ? 0.2 : -0.3 * Math.sin((1 - r) * Math.PI * 0.5) * (1 - r)
    } else if (a.type === 'move') {
      const d = move(a.moveId)
      const big = d.kind === 'big'
      const slam = styleOf(d) === 'slam'
      m.style = styleOf(d)
      if (t < d.windup) {
        const p = clamp(t / d.windup, 0, 1)
        if (big) {
          // 大技は、深くしゃがんでから伸び上がって反り返る。小さく縮むだけの通常技と、形だけで見分けさせる。
          // 大きい体は、重く見えるように伸びを抑える
          const up = smoothstep(p, 0.12, 0.5)
          m.swing = -up
          m.stretch = (0.2 * up) / this.reach - 0.3 * Math.sin(Math.min(1, p / 0.36) * Math.PI)
          m.tilt = -0.1 * up
          m.lean = -1.5 * up
          if (a.aimed) m.shake = 0.9
        } else {
          m.swing = -easeOut(p)
          m.lean = -3 * easeOut(p)
          m.stretch = -0.15 * easeOut(p)
        }
        if (d.dash && a.aimed) {
          const q = clamp((t - d.windup + d.aimLock) / d.aimLock, 0, 1)
          m.hop = Math.sin(q * Math.PI) * (big ? 30 : 7)
          m.stretch = big ? 0.18 : 0.12
          m.lean = 3
          m.tilt = big ? 0.5 * (q - 0.4) : 0.12
        }
      } else if (t < d.windup + d.active) {
        m.swing = 1
        m.lean = big ? 6 : 7
        m.stretch = slam ? -0.36 : big ? -0.18 : 0.16
        m.tilt = big ? 0.16 : 0.1
      } else {
        const r = clamp((t - d.windup - d.active) / d.recovery, 0, 1)
        m.swing = (1 - r) ** 2
        m.lean = (big ? 5 : 6) * (1 - r) ** 2
        if (big) {
          // 大技のあとは、つぶれたままうなだれ、遅れて起き上がる。隙だと分かるようにする
          m.stretch = -0.24 * (1 - smoothstep(r, 0.4, 0.75)) + 0.1 * Math.sin(smoothstep(r, 0.6, 1) * Math.PI)
          m.tilt = 0.26 * (1 - smoothstep(r, 0.45, 0.85))
        } else m.stretch = 0.16 * Math.cos(r * 7) * (1 - r)
      }
    } else if (a.type === 'dodge') {
      const q = clamp(t / 13, 0, 1)
      m.hop = Math.sin(q * Math.PI) * 6
      m.stretch = -0.22 * Math.sin(q * Math.PI)
    } else if (a.type === 'stun') {
      m.lean = -4 * (1 - t / a.ticks)
      m.tilt = -0.35 * (1 - t / a.ticks)
      m.stretch = -0.2 * Math.cos((t / a.ticks) * 8) * (1 - t / a.ticks)
      m.shake = u.freeze > 0 ? 1.6 : 0.4
    } else if (a.type === 'down') {
      const q = clamp(t / 30, 0, 1)
      m.stretch = -0.75 * easeOut(q)
      m.tilt = -0.5 * (1 - q)
    } else {
      // 進む向きへ体を傾け、1歩ごとに弾む
      const step = Math.sin((this.time * 17) / this.reach)
      const speed = Math.hypot(u.vx, u.vz) / this.form.stats.speed
      m.hop = Math.max(0, step) * 4.2 * speed
      m.stretch = step * 0.16 * speed
      m.tilt = (0.13 * (u.vx * Math.cos(u.facing) + u.vz * Math.sin(u.facing))) / this.form.stats.speed
    }
    return m
  }

  update(u: Unit, move: (id: string) => Move, alpha: number, dt: number, team: THREE.Color, line: number, locked: boolean, energy: number): void {
    this.time += dt
    const goal = this.motion(u, move, alpha)
    const c = this.cur
    const k = 1 - Math.exp(-dt * 32)
    for (const key of ['lean', 'stretch', 'swing', 'tilt'] as const) c[key] = lerp(c[key], goal[key], k)
    c.hop = goal.hop
    c.shake = goal.shake
    if (goal.style !== 'rest') c.style = goal.style

    this.group.position.set(lerp(u.px, u.x, alpha), 0, lerp(u.pz, u.z, alpha))
    let df = u.facing - u.pfacing
    if (df > Math.PI) df -= Math.PI * 2
    if (df < -Math.PI) df += Math.PI * 2
    this.inner.rotation.set(0, -(u.pfacing + df * alpha), 0)

    const speed = u.action.type === 'idle' ? Math.hypot(u.vx, u.vz) / this.form.stats.speed : 0
    const breath = Math.sin(this.time * 3.2) * 0.025 * (1 - speed)
    const st = c.stretch + breath
    const sx = Math.sin(this.time * 90) * c.shake
    const f = -this.inner.rotation.y
    const far = this.reach
    this.inner.position.set(Math.cos(f) * c.lean * far + sx, c.hop * far, Math.sin(f) * c.lean * far)
    this.inner.rotation.order = 'YXZ'
    this.inner.rotation.z = -c.tilt - c.lean * 0.018
    this.inner.scale.set(1 - st * 0.55, 1 + st, 1 - st * 0.55)
    const sh = clamp(1 - c.hop / 60, 0.5, 1)
    this.contact.scale.setScalar(sh)
    this.pose(c)
    this.figure.sway?.({ time: this.time, dt, speed, swing: c.swing, hop: c.hop, stretch: st, energy })

    // 気力が多いほど明るい3色を使う。境目でちらつかないよう、少し行き過ぎてから替える
    if (energy > (this.level + 1) / 3 + 0.02) this.level = Math.min(2, this.level + 1)
    else if (energy < this.level / 3 - 0.02) this.level = Math.max(0, this.level - 1)
    this.flash = Math.max(0, this.flash - dt)
    const a = u.action
    const big = a.type === 'move' && move(a.moveId).kind === 'big' && a.t <= move(a.moveId).windup
    const pulse = big ? 0.5 + 0.5 * Math.sin(this.time * (a.aimed ? 50 : 20)) : 0
    // 倒れた体が消えるときは、影も一緒に薄くする
    const gone = a.type === 'down' ? clamp((a.t - 30) / 40, 0, 1) : 0
    const soft = Math.min(1, 1 / this.reach) // 大きい体は、光る面が広いので弱める
    for (const m of this.kit.skins) {
      m.level(this.level)
      // 当たりも大技も、合図の主役は輪郭線。体の面は形と目と型の色が残るだけ染める
      if (this.flash > 0) m.tint(this.marks.text, 0.35 * soft)
      else m.tint(this.marks.danger, pulse * 0.2 * soft)
      m.fade = gone > 0 ? gone : a.type === 'dodge' && a.t <= 10 ? 0.3 : 0
    }
    this.contact.material.opacity = this.dark.contact * (1 - gone)
    this.shadow.uniforms.opacity.value = this.dark.cast * (1 - gone)
    this.group.visible = gone < 1
    const hit = this.flash > 0
    this.outline.set(hit ? this.marks.text : big ? this.marks.danger : team, line + (hit ? 1 : big ? 1 + pulse : 0), big && !hit)
    for (const g of this.shells) g.instanceCount = locked || big || hit ? 2 : 1
    this.outline.visible = !(a.type === 'down' && a.t > 30)
  }

  private pose(c: Motion): void {
    const s = this.form.radius / 14
    const w = c.swing
    const back = Math.max(0, -w)
    const out = Math.max(0, w)
    const shape = this.form.look.shape
    // 体が前へ傾いても、つぶれても、前へ出した手は床に沈めない
    const dip = Math.max(0, Math.sin(c.tilt + c.lean * 0.018))
    const level = (x: number, y: number): number => (y + dip * Math.max(0, x)) / (1 + Math.min(0, c.stretch))
    if (shape === 'small') {
      // 尾を後ろで溜めて、体の横から前へ振り出す
      const p = this.figure.parts[0]
      const ang = Math.PI * (1 + back * 0.25) - out * Math.PI * 0.9
      const far = 10 + back * 2 + out * 5
      p.position.set(Math.cos(ang) * far, 6 + back * 5 + Math.sin(this.time * 9) * 0.5, Math.sin(ang) * far)
      p.scale.setScalar(1 + back * 0.5)
    } else if (shape === 'huge') {
      this.figure.parts.forEach((p, i) => {
        const k = i === 0 ? -1 : 1
        let x = 26
        let y = 9
        let z = 33 * k
        if (c.style === 'sweep' && i === 0) {
          // 片方の前足で、前をまとめて払う
          const ang = lerp(-0.9, -1.9, back) + out * 2.3
          const far = 42 + out * 30
          x = Math.cos(ang) * far
          z = Math.sin(ang) * far
        } else if (c.style === 'slam') {
          // 前足は体の横で高く上げる。顔の横だと、手前の足が顔に重なる
          x = 26 - back * 30 + out * 8
          y = 9 + back * 44
        } else if (c.style === 'thrust') {
          x = 26 - back * 10 + out * 32
          y = 9 + back * 22
          z = k * (33 - out * 24)
        } else if (c.style === 'throw') {
          x = 26 - back * 26 + out * 22
          y = 9 + back * 34
          z = k * (33 - back * 16 - out * 16)
        }
        p.position.set(x, level(x, y), z)
      })
    } else if (shape === 'ball') {
      this.figure.parts.forEach((p, i) => {
        const k = i === 0 ? -1 : 1
        let x = 8
        let y = 8 + Math.sin(this.time * 3.2 + i) * 0.6
        let z = 12.5 * k
        if (c.style === 'sweep' && i === 0) {
          const ang = lerp(0, 1.9, back) * -1 + lerp(0, 1.5, out)
          const reach = 15 + out * 15
          x = Math.cos(ang - 0.9 * (1 - out)) * reach
          z = Math.sin(ang - 0.9 * (1 - out)) * reach
        } else if (c.style === 'slam') {
          // 両手を頭の上で組んで掲げる。左右に開くと、横向きの時に手前の手が顔に重なる
          x = 8 - back * 6 + out * 18
          y = 8 + back * 42
          z = k * (12.5 - back * 7 - out * 5)
        } else if (c.style === 'thrust') {
          x = 8 - back * 12 + out * 26
          z = k * (12.5 - out * 8)
        } else if (c.style === 'throw' && i === 0) {
          x = 8 - back * 16 + out * 16
          y = 8 + back * 10
        }
        p.position.set(x * s, level(x, y) * s, z * s)
        p.scale.setScalar(c.style === 'slam' ? 1 + back * 0.3 : 1)
      })
    } else {
      const p = this.figure.parts[0]
      let x = 13
      let y = 24 + Math.sin(this.time * 3.2) * 1.5
      let z = 0
      let size = 1
      if (c.style === 'sweep') {
        const ang = -back * 1.6 + out * 1.4
        x = Math.cos(ang) * (13 + out * 17)
        z = Math.sin(ang) * (13 + out * 17)
        y = 20 - out * 8
      } else if (c.style === 'throw') {
        x = 13 - back * 7 + out * 10
        size = 1 + back * 0.35 - out * 0.4
      } else {
        // 大技:玉を高く掲げて膨らませる
        x = 13 - back * 10 + out * 8
        y += back * 20 - out * 6
        size = 1 + back * 0.6
      }
      p.position.set(x * s, y * s, z * s)
      p.scale.setScalar(size)
    }
  }
}
