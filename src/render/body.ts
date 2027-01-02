import * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Form, Move, Unit } from '../sim/types.ts'
import { clamp, lerp } from '../sim/math.ts'
import { CastShadow, Holes, Outline, overlay } from './materials.ts'
import { type Figure, Kit, type Stance, type Weight } from './figure.ts'
import { type Look, type Marks, ramps } from './look/look.ts'

/** 体の動きの目標値。部品ごとの形はこれを読んで決める */
interface Motion {
  /** 前後のずれ(前が+) */ lean: number
  /** 浮き */ hop: number
  /** 縦の伸び(+)縮み(-) */ stretch: number
  shake: number
  /** 腕や玉の動き。0: 構え / -1: 引ききった / 1: 出しきった */ swing: number
  style: Stance
  kind: Weight
  /** 前(+)後ろ(-)への傾き */ tilt: number
  /** 横への傾き。体の右が+ */ roll: number
  /** 前へ転がった角度 */ spin: number
  /** 0〜1。体の薄さ */ thin: number
}
const still = (): Motion => ({ lean: 0, hop: 0, stretch: 0, shake: 0, swing: 0, style: 'rest', kind: 'normal', tilt: 0, roll: 0, spin: 0, thin: 0 })

/** 出てくる1体が降りてくる高さと、着地までの割合 */
const DROP = 90
/** 跳んで落ちる技の、いちばん高い所 */
const LEAP = 150
export const LAND = 0.55
const easeOut = (p: number): number => 1 - (1 - p) ** 3
const { smoothstep } = THREE.MathUtils

function styleOf(m: Move): Stance {
  const { shape: s, kind, path } = m
  if (path === 'roll') return 'roll'
  if (path === 'loop') return 'run'
  if (path === 'leap') return 'slam'
  // 全周に届く弧だけは、叩きつける形にする。ほかの弧は、大技でも横へ払う
  if (s.type === 'arc') return kind === 'big' && s.halfAngle >= 180 ? 'slam' : 'sweep'
  if (s.type === 'circle') return s.at === 'self' ? 'slam' : 'cast'
  if (s.type === 'shot' || m.next) return 'throw'
  if (kind === 'normal') return 'thrust'
  return m.dash ? 'upper' : 'cast'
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
  private cur = still()
  private level = 2
  private flash = 0
  private time = Math.random() * 10
  private form: Form
  private marks: Marks
  /** 動きの大きさ。大きい体ほど大きく動くが、体の比ほどは増やさない */
  private reach: number
  private enterTicks: number
  /** 体の形を、データの半径に合わせる倍率 */
  private fit: number

  /** worn: 一緒に戦って古びた段。見た目だけ */
  constructor(form: Form, enterTicks: number, look: Look, marks: Marks, bare = false, worn = 0) {
    this.form = form
    this.enterTicks = enterTicks
    this.marks = marks
    this.reach = Math.sqrt(form.radius / 14)
    this.outline = new Outline(this.holes, marks.ink)
    const { max, cast, contact } = look.shadow
    const [main, sub] = ramps(look.palette, form, bare)
    this.dark = { cast, contact }
    this.shadow = new CastShadow(marks.ink, cast, max)
    this.contact = new THREE.Mesh(new THREE.CircleGeometry(form.radius * 0.95, 24), overlay(marks.ink, contact))
    this.contact.rotation.x = -Math.PI / 2
    this.contact.renderOrder = 1.2
    this.group.add(this.contact, this.inner)
    this.kit = new Kit(this.inner, (ramp) => look.skin(ramp, this.holes), main, sub, marks.ink, this.outline, this.shadow)
    this.figure = look.figure(form, this.kit, bare, worn)
    this.fit = form.radius / this.figure.radius
    this.inner.traverse((o) => { if (o instanceof THREE.Mesh && o.material === this.outline) this.shells.push(o.geometry) })
  }

  /** 火種が移った、灯りを受けた。体がひと弾みする */
  cheer(): void { this.cur.stretch = 0.34 }
  hit(strong: boolean): void { this.flash = strong ? 0.14 : 0.08 }
  get top(): number { return this.figure.height * this.fit }
  /** 体の浮き。地面からの高さ */
  get lift(): number { return Math.max(0, this.inner.position.y) }

  private motion(b: Battle, u: Unit, alpha: number): Motion {
    const a = u.action
    const t = u.freeze > 0 || a.type === 'idle' ? (a.type === 'idle' ? 0 : a.t) : a.t - 1 + alpha
    const m = still()
    if (a.type === 'enter') {
      // 上から降りてきて、着地で一度つぶれる
      const q = clamp(t / (this.enterTicks * LAND), 0, 1)
      const r = clamp((t / this.enterTicks - LAND) / (1 - LAND), 0, 1)
      m.hop = (DROP * (1 - q * q)) / this.reach
      m.stretch = q < 1 ? 0.2 : -0.3 * Math.sin((1 - r) * Math.PI * 0.5) * (1 - r)
    } else if (a.type === 'move') {
      const d = b.move(a.moveId)
      const end = d.windup + b.liveTicks(d)
      const lock = d.windup - d.aimLock
      const big = d.kind === 'big'
      const slam = styleOf(d) === 'slam'
      // つるを掛けた相手へ飛び込む時は、足から蹴る
      const kick = a.focus >= 0 && d.dash !== undefined
      m.style = kick ? 'thrust' : styleOf(d)
      m.kind = big && d.unique ? 'own' : d.kind
      const upper = m.style === 'upper'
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
          const q = clamp((t - lock) / d.aimLock, 0, 1)
          // 突き上げる技は、低くもぐり込んでから、当てて跳び上がる
          m.hop = Math.sin(q * Math.PI) * (upper ? 3 : big ? 30 : 7)
          m.stretch = upper ? -0.22 : big ? 0.18 : 0.12
          m.lean = 3
          m.tilt = kick ? -0.6 * Math.min(1, q * 2) : upper ? 0.3 : big ? 0.5 * (q - 0.4) : 0.12
        }
      } else if (t < end) {
        m.swing = 1
        m.lean = big ? 6 : 7
        m.stretch = slam ? -0.36 : big ? -0.18 : 0.16
        m.tilt = kick ? -0.5 : big ? 0.16 : 0.1
      } else {
        const r = clamp((t - end) / (d.recovery * (a.quick ? b.traitOf(u, d).quick?.recovery ?? 1 : 1)), 0, 1)
        m.swing = (1 - r) ** 2
        m.lean = (big ? 5 : 6) * (1 - r) ** 2
        if (big) {
          // 大技のあとは、つぶれたままうなだれる。立ち上がるのは動ける直前にし、まだ殴れる間は隙に見せる
          m.stretch = -0.24 * (1 - smoothstep(r, 0.6, 0.9)) + 0.1 * Math.sin(smoothstep(r, 0.8, 1) * Math.PI)
          m.tilt = 0.26 * (1 - smoothstep(r, 0.65, 0.95))
        } else if (d.recovery >= 25) {
          // 隙の長い通常技も、前のめりのまま少し止まる
          const tired = 1 - smoothstep(r, 0.6, 0.9)
          m.stretch = -0.12 * tired
          m.tilt = 0.15 * tired
        } else m.stretch = 0.16 * Math.cos(r * 7) * (1 - r)
      }
      if (upper && t >= d.windup && t < end + 14) {
        const q = (t - d.windup) / (d.active + 14)
        Object.assign(m, { hop: Math.sin(q * Math.PI) * 24, stretch: 0.3 * (1 - q), tilt: -0.3 * (1 - q) })
      }
      // 体ごと動く技。場所は計算部分が動かすので、ここでは姿勢だけを変える
      if (d.path === 'roll' && t >= d.windup && t < end) Object.assign(m, { spin: ((t - d.windup) / d.active) * Math.PI * 2, stretch: 0, tilt: 0, lean: 0 })
      if (d.path === 'leap' && a.aimed && t < d.windup) {
        const q = clamp((t - lock) / d.aimLock, 0, 1)
        Object.assign(m, { hop: (4 * LEAP * q * (1 - q)) / this.reach, stretch: 0.16, tilt: 0.3 * (q - 0.5), shake: 0, lean: 0 })
      }
      if (d.path === 'loop' && a.aimed && t < (d.times ? end : d.windup) && t >= (d.times ? d.windup : lock)) {
        // 続けて当てる技は、当たるたびに振る
        const beat = d.times ? ((t - d.windup) / d.active) * d.times : 0
        Object.assign(m, { swing: d.times ? 1 - 1.4 * (beat % 1) : 0.6, tilt: 0.3, roll: -0.25, stretch: 0.1, hop: Math.abs(Math.sin(t * 0.8)) * 3, shake: 0, lean: 2 })
      }
      if (d.away && t > end + d.away.wait && t < end + d.away.wait + d.away.ticks) {
        const q = (t - end - d.away.wait) / d.away.ticks
        Object.assign(m, { hop: (Math.sin(q * Math.PI) * 18) / this.reach, stretch: 0.14, tilt: d.away.dist > 0 ? -0.25 : 0.35 })
      }
      if (b.away(u) && d.path !== 'leap') m.thin = 1
    } else if (a.type === 'dodge') {
      const d = b.dodgeOf(u)
      const q = clamp(t / d.ticks, 0, 1)
      const rest = clamp((t - d.ticks) / d.recovery, 0, 1)
      const going = t < d.ticks
      if (d.kind === 'brace') {
        // 腰を落として、両手で受ける
        const on = Math.min(1, t / 3) * (1 - rest)
        Object.assign(m, { style: 'guard', swing: on, stretch: -0.16 * on, tilt: 0.1 * on, shake: u.freeze > 0 ? 1.2 : 0 })
      } else {
        // 進む側へ倒れこみ、止まる時に反対へふんばる
        const e = going ? 0.35 * Math.min(1, t / 3) : -0.15 * (1 - rest)
        const [cos, sin] = [Math.cos(u.facing), Math.sin(u.facing)]
        m.tilt = (a.dx * cos + a.dz * sin) * e
        m.roll = (a.dz * cos - a.dx * sin) * e
        if (d.kind === 'blink') {
          // 細く伸びて光に溶け、離れた所に現れる
          m.stretch = going ? 0.5 * Math.sin(q * Math.PI) : -0.16 * (1 - rest)
          // 消えている間は、どの攻撃も当たらない
          m.thin = going && t >= 2 && t < d.ticks - 2 ? 1 : 0
        } else {
          m.hop = Math.sin(q * Math.PI) * 6
          m.stretch = going ? -0.22 * Math.sin(q * Math.PI) : -0.2 * (1 - rest)
          m.thin = t <= d.invuln ? 0.25 : 0
        }
      }
    } else if (a.type === 'stun') {
      m.lean = -4 * (1 - t / a.ticks)
      m.tilt = -0.35 * (1 - t / a.ticks)
      m.stretch = -0.2 * Math.cos((t / a.ticks) * 8) * (1 - t / a.ticks)
      m.shake = u.freeze > 0 ? 1.6 : 0.4
    } else if (a.type === 'down') {
      // すぐに崩れ落ち、一度だけ小さく弾む
      m.stretch = -0.45 * easeOut(clamp(t / 8, 0, 1)) + 0.12 * Math.sin(clamp((t - 8) / 9, 0, 1) * Math.PI)
      m.tilt = -0.5 * (1 - clamp(t / 30, 0, 1))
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

  update(b: Battle, u: Unit, alpha: number, dt: number, team: THREE.Color, line: number, locked: boolean, energy: number): void {
    this.time += dt
    const goal = this.motion(b, u, alpha)
    const c = this.cur
    const k = 1 - Math.exp(-dt * 32)
    for (const key of ['lean', 'stretch', 'swing', 'tilt', 'roll'] as const) c[key] = lerp(c[key], goal[key], k)
    const down = u.action.type === 'down'
    // 空中で打たれた体は、その高さから落とす
    c.hop = down || u.action.type === 'stun' ? Math.max(0, c.hop - dt * 225) : goal.hop
    c.shake = goal.shake
    c.spin = goal.spin
    c.thin = goal.thin
    if (goal.style !== 'rest') { c.style = goal.style; c.kind = goal.kind }

    this.group.position.set(lerp(u.px, u.x, alpha), 0, lerp(u.pz, u.z, alpha))
    let df = u.facing - u.pfacing
    if (df > Math.PI) df -= Math.PI * 2
    if (df < -Math.PI) df += Math.PI * 2
    const a = u.action
    const d = a.type === 'move' ? b.move(a.moveId) : null
    const [gx, gz] = [u.x - u.px, u.z - u.pz]
    // 走り回る間は、進む方を向く
    const run = d?.path === 'loop' && Math.hypot(gx, gz) > 0.5
    this.inner.rotation.set(0, -(run ? Math.atan2(gz, gx) : u.pfacing + df * alpha), 0)

    const speed = u.action.type === 'idle' ? Math.hypot(u.vx, u.vz) / this.form.stats.speed : 0
    const breath = Math.sin(this.time * 3.2) * 0.025 * (1 - speed)
    const st = c.stretch + breath
    const sx = Math.sin(this.time * 90) * c.shake
    const f = -this.inner.rotation.y
    const far = this.reach
    // 転がるときは、床ではなく体の真ん中を軸に回す
    const mid = this.top * 0.5
    const ahead = c.lean * far - Math.sin(c.spin) * mid
    this.inner.position.set(Math.cos(f) * ahead + sx, c.hop * far + (1 - Math.cos(c.spin)) * mid, Math.sin(f) * ahead)
    this.inner.rotation.order = 'YXZ'
    this.inner.rotation.z = -c.tilt - c.lean * 0.018 - c.spin
    this.inner.rotation.x = c.roll
    // 縮んだ分だけ横へ広がる。倒れた体は少ししか広げない。立っていた時より大きく見えるため
    const wide = 1 - st * (down ? 0.2 : 0.55)
    this.inner.scale.set(wide, 1 + st, wide).multiplyScalar(this.fit)
    const sh = clamp(1 - c.hop / 60, 0.5, 1)
    this.contact.scale.setScalar(sh)
    const dip = Math.max(0, Math.sin(c.tilt + c.lean * 0.018))
    this.figure.pose({
      style: c.style, kind: c.kind, back: Math.max(0, -c.swing), out: Math.max(0, c.swing), time: this.time, yaw: this.inner.rotation.y,
      level: (x, y) => (y + dip * Math.max(0, x)) / (1 + Math.min(0, c.stretch)),
    })
    this.figure.sway?.({ time: this.time, dt, speed, swing: c.swing, hop: c.hop, stretch: st, energy, down, spin: c.spin })

    // 気力が多いほど明るい3色を使う。境目でちらつかないよう、少し行き過ぎてから替える
    if (energy > (this.level + 1) / 3 + 0.02) this.level = Math.min(2, this.level + 1)
    else if (energy < this.level / 3 - 0.02) this.level = Math.max(0, this.level - 1)
    this.flash = Math.max(0, this.flash - dt)
    const big = a.type === 'move' && d?.kind === 'big' && a.t <= d.windup
    const pulse = big ? 0.5 + 0.5 * Math.sin(this.time * (a.aimed ? 50 : 20)) : 0
    // 倒れた体が消えるときは、影も一緒に薄くする
    const gone = a.type === 'down' ? clamp((a.t - 30) / 40, 0, 1) : 0
    const fade = gone > 0 ? gone : c.thin
    const soft = Math.min(1, 1 / this.reach) // 大きい体は、光る面が広いので弱める
    for (const m of this.kit.skins) {
      m.level(this.level)
      // 当たりも大技も、合図の主役は輪郭線。体の面は形と目と型の色が残るだけ染める
      if (this.flash > 0) m.tint(this.marks.text, 0.35 * soft)
      else m.tint(this.marks.danger, pulse * 0.2 * soft)
      m.fade = fade
    }
    this.contact.material.opacity = this.dark.contact * (1 - gone)
    this.shadow.uniforms.opacity.value = this.dark.cast * (1 - gone)
    this.group.visible = fade < 1
    const hit = this.flash > 0
    // 当たった瞬間も、敵味方の色は消さない。体の面を白くし、線を太くして知らせる
    this.outline.set(big && !hit ? this.marks.danger : team, line + (hit ? 1 : big ? 1 + pulse : 0), big && !hit)
    for (const g of this.shells) g.instanceCount = locked || big || hit ? 2 : 1
    this.outline.uniforms.fade.value = fade
    this.outline.uniforms.side.value = team
  }
}
