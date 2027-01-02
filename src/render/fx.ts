import * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Move, Pose, Shape, SimEvent, Unit } from '../sim/types.ts'
import { live, sweeps } from '../sim/shapes.ts'
import { clamp, lerp } from '../sim/math.ts'
import { color, overlay } from './materials.ts'
import { type Pairs, Strip, arcPairs, chevron, join, shapePairs } from './strip.ts'
import { type P3, Ribbon, Spikes } from './cord.ts'
import type { Particles } from './particles.ts'
import type { Look, Marks, Species } from './look/look.ts'

const TAU = Math.PI * 2
/** 糸を張る高さ。範囲の縁とずれて見えないよう、地面の近くに張る */
const THREAD = 3
/** 尾を引く速さ。1ティックに、自分の半径のこの割合より速く飛んだ時 */
const FAST = 0.35
/** くの字の足跡が消えるまで(秒)と、付ける間(ティック) */
const STEP_TIME = 0.4
const STEP_EVERY = 5
const easeOut = (p: number): number => 1 - (1 - p) ** 3

/** 縁、明るい側、暗い側 */
type Tones = [THREE.Color, THREE.Color, THREE.Color]
/** 個体ごとに、体の後ろへ残していく物 */
interface Track { serial: number; t: number; path: P3[]; tail: P3[]; steps: { x: number; z: number; a: number; t: number }[]; held: number }

/**
 * 技の効果。当たる瞬間の光り、土ぼこり、突き出る芽と、体に付いて続く印(糸、つる、縛り、足跡)。
 * 型や種の名前ではなく、技の部品(形、動き、引く、縛る)で見せ方を選ぶ。危険色は、大技の範囲が光る時にだけ使う。
 * 形は毎回描き直す。使い終わった入れ物は次の効果へ回すので、対戦を続けても増え続けない
 */
export class Fx {
  private scene: THREE.Object3D
  private marks: Marks
  private particles: Particles
  private sin: number
  private cos: number
  private team: number
  private ramps: Record<Species, THREE.Color[]>
  private strips: Strip[] = []
  private ribbons: Ribbon[] = []
  private shafts: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = []
  private used = { strips: 0, ribbons: 0, shafts: 0 }
  private spikes = new Spikes()
  private acts: { t: number; life: number; draw: (q: number) => void }[] = []
  private tracks: Track[] = []
  private b!: Battle
  private alpha = 1
  private time = 0
  /** 直前の知らせで、踏ん張って受けた個体。次の hit で、どちらから来たかが分かる */
  private soaked = -1
  private body: (id: number) => { top: number; lift: number }

  /** sin, cos: 見下ろす角度 / team: 自分の側 / body: 表示中の体の高さ(top)と、浮き(lift) */
  constructor(scene: THREE.Object3D, look: Look, marks: Marks, particles: Particles, sin: number, cos: number, team: number, body: (id: number) => { top: number; lift: number }) {
    this.scene = scene
    this.marks = marks
    this.particles = particles
    this.sin = sin
    this.cos = cos
    this.team = team
    this.body = body
    this.ramps = Object.fromEntries(Object.entries(look.palette.species).map(([k, v]) => [k, v.map(color)])) as Record<Species, THREE.Color[]>
    scene.add(this.spikes.mesh)
  }

  // ---- 描く道具。呼ぶたびに、空いている入れ物を1つ使う

  private patch(pairs: Pairs, tone: THREE.Color, opacity: number, order: number, from: number | ((k: number) => number) = 0, to = 1): void {
    const i = this.used.strips++
    if (!this.strips[i]) { this.strips[i] = new Strip(overlay(tone), order); this.scene.add(this.strips[i].mesh) }
    const s = this.strips[i]
    s.mesh.renderOrder = order
    s.mesh.material.color.copy(tone)
    s.mesh.material.opacity = opacity
    s.mesh.visible = true
    s.set(pairs, from, to)
  }

  /** 暗い縁の付いた、糸やつる */
  private cord(pts: P3[], width: number | ((k: number) => number), tone: THREE.Color, opacity = 1): void {
    const w = typeof width === 'number' ? () => width : width
    for (const [c, more, order] of [[this.marks.ink, 2, 9], [tone, 0, 9.1]] as const) {
      const i = this.used.ribbons++
      if (!this.ribbons[i]) { this.ribbons[i] = new Ribbon(this.sin, this.cos); this.scene.add(this.ribbons[i].mesh) }
      const r = this.ribbons[i]
      r.mesh.renderOrder = order
      r.mesh.material.color.copy(c)
      r.mesh.material.opacity = opacity
      r.mesh.visible = true
      r.set(pts, w, more)
    }
  }

  /** 光の柱。向こう側の半分だけを描き、中の体を隠さない */
  private shaft(x: number, z: number, r: number, opacity: number): void {
    const i = this.used.shafts++
    if (!this.shafts[i]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 200, 20, 1, true).translate(0, 100, 0), overlay(this.marks.text))
      m.material.side = THREE.BackSide
      m.renderOrder = 8.6
      this.scene.add(m)
      this.shafts[i] = m
    }
    const m = this.shafts[i]
    m.position.set(x, 0, z)
    m.scale.set(r, 1, r)
    m.material.opacity = opacity
    m.visible = true
  }

  /** life 秒の間、毎回描く。q は 0〜1 */
  private play(life: number, draw: (q: number) => void): void { this.acts.push({ t: 0, life, draw }) }

  private tones(s: Species): Tones { const r = this.ramps[s]; return [this.marks.ink, r[3], r[2]] }
  private at(u: Unit): { x: number; z: number; r: number } {
    return { x: lerp(u.px, u.x, this.alpha), z: lerp(u.pz, u.z, this.alpha), r: this.b.form(u).radius }
  }

  // ---- 知らせを受けて始まる効果

  event(b: Battle, e: SimEvent): void {
    this.b = b
    switch (e.type) {
      case 'active': {
        const u = b.units[e.unit]
        const m = b.move(e.moveId)
        // 体を離れて遅れて当たる技は、当たる時(blow)に光らせる
        if (m.delay !== undefined) return
        const { shape, pose } = b.strike(u)
        // 相打ちで、当てた瞬間に止められても、振りの跡は出す
        const swung = shape.type === 'none' && (m.shape.type === 'arc' || m.shape.type === 'line')
        this.strike(u, m, swung ? m.shape : shape, pose, e.faint)
        return
      }
      case 'blow': {
        const w = b.blows.find((o) => o.id === e.id)
        if (w) this.strike(b.units[w.ownerId], b.move(w.moveId), w.shape, w.pose, b.isFaint(w.serial))
        return
      }
      case 'brace':
        this.soaked = e.unit
        return
      case 'hit': {
        const [from, to, m] = [b.units[e.from], b.units[e.to], b.move(e.moveId)]
        const a = Math.atan2(e.z - to.z, e.x - to.x)
        if (this.soaked === to.id) this.shield(to, a)
        this.soaked = -1
        if (m.pull !== undefined && to.action.type === 'stun') this.play(0.3, (q) => this.vine(from, this.at(to), 1 - q))
        // 押し出す特性は、押された向きをくの字で示す。気力が足りない技は押さない
        if (b.traitOf(from, m).push && !e.faint && to.action.type === 'stun') this.shoved(to, a + Math.PI)
        return
      }
      case 'dodge': {
        const u = b.units[e.unit]
        const d = b.dodgeOf(u)
        if (u.action.type !== 'dodge') return
        const { dx, dz, n } = u.action
        if (d.kind === 'blink') this.blink(u, 1)
        // 続けて跳べる型は、何回目かを、くの字の数で示す
        else if (d.chain) for (let i = 0; i < n; i++) this.step(u, Math.atan2(dz, dx), i * 8)
        return
      }
    }
  }

  /** 範囲が当たり始めた瞬間。faint: 気力が足りない通常技 */
  private strike(u: Unit, m: Move, shape: Shape, pose: Pose, faint: boolean): void {
    if (shape.type === 'shot' || shape.type === 'none') return
    const big = m.kind === 'big'
    const ours = u.team === this.team
    // 動いていく当たりと、何回も当たる技は、全体が一度に当たるように見せない
    if (!sweeps(m, shape) && !m.times) this.flash(shapePairs(shape, pose), big ? this.marks.danger : ours ? this.marks.ally : this.marks.enemy, (m.active + (big ? 4 : 5)) / 60, !big && shape.type === 'arc', big && ours ? 0.5 : 1, faint)
    if (!big) return
    // 芽、いばら、根、つるは、だれが出しても葉の色
    const t = this.tones('grass')
    if (shape.type === 'circle' && !m.times) {
      const [x, z] = shape.at === 'self' ? [pose.x, pose.z] : [pose.aimX, pose.aimZ]
      if (m.path === 'loop') this.tighten(x, z, shape.radius)
      else if (shape.at === 'target' && !m.path && !m.leave) this.light(x, z, shape.radius)
      else this.land(x, z, shape.radius)
    } else if (shape.type === 'cluster') {
      const [c, s] = [Math.cos(pose.facing), Math.sin(pose.facing)]
      for (const [f, w] of shape.spots) this.sprout(pose.aimX + c * f - s * w, pose.aimZ + s * f + c * w, shape.radius, t)
    } else if (shape.type === 'bar') {
      const [c, s] = [Math.cos(pose.facing), Math.sin(pose.facing)]
      for (let w = -shape.halfLength + 4; w <= shape.halfLength; w += 9) {
        const f = (Math.random() - 0.5) * shape.halfWidth
        this.spike(pose.aimX + c * f - s * w, pose.aimZ + s * f + c * w, 17 + Math.random() * 8, 4, (Math.random() - 0.5) * 10, t, Math.abs(w) / 1600, 0.34)
        this.dust(pose.aimX - s * w, pose.aimZ + c * w, pose.facing + (w > 0 ? Math.PI / 2 : -Math.PI / 2), 20)
      }
    } else if (shape.type === 'arc' && m.pull !== undefined) {
      // 引き寄せる根は、外側の縁から、内へ傾いて出る
      const r = pose.radius + (shape.inner + shape.outer) / 2
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * TAU
        this.spike(pose.x + Math.cos(a) * r, pose.z + Math.sin(a) * r, 20 + (i % 3) * 4, 4.5, -Math.cos(a) * 13, t, 0, 0.42)
      }
    } else if (shape.type === 'arc') {
      // 広い弧を一度に斬る。通常技と同じ刃の形を、白で重ねる
      this.flash(shapePairs(shape, pose), this.marks.text, 9 / 60, true, 1)
    } else if (shape.type === 'line' && !m.grow && !m.path && !m.next) {
      if (m.dash) this.rise(pose, pose.radius + shape.outer * 0.6)
      else this.beam(shape, pose)
    }
  }

  /** 範囲が光って消える。弧は、外側の縁で届く所を示し、中ほどを厚くして刃に見せる。どの形も、初めは当たる所の全部を見せる */
  private flash(pairs: Pairs, tone: THREE.Color, life: number, blade: boolean, thin: number, faint = false): void {
    // 気力が足りない技は、届く所の縁に、細く暗いすじだけを残す
    if (faint) return this.play(life * 0.6, () => this.patch(pairs, tone, 0.4, 8.2, blade ? (k) => 1 - 0.12 * Math.sin(k * Math.PI) : 0.88))
    this.play(life, (p) => {
      const q = 1 - p
      // 弧は振り始めた側から、ほかは根元から消して、勢いの向きを出す
      this.patch(pairs, tone, (q > 0.5 ? 0.75 : 0.45) * thin, 8.2, blade ? (k) => 1 - clamp(q * 2 - (1 - k), 0, 1) * (0.1 + 0.3 * Math.sin(k * Math.PI)) : clamp(1 - q * 1.5, 0, 1))
    })
  }

  /** 重い物が落ちた波。円の縁まで走って消え、縁から土ぼこりが上がる。波は縁を越えないので、範囲が広く見えない */
  private land(x: number, z: number, r: number): void {
    const high = Math.min(5, 2 + r / 24)
    this.play(0.28, (q) => {
      const at = r * lerp(0.3, 1, easeOut(Math.min(1, q * 1.5)))
      const w = high * (q < 0.6 ? 1 : (1 - q) / 0.4)
      this.patch(arcPairs(x, z, at - w * 2.2, at - w, 0, TAU, 48), this.marks.ink, 0.55, 8.3)
      this.patch(arcPairs(x, z, at - w, at, 0, TAU, 48), q < 0.25 ? this.marks.text : this.marks.dust, 1, 8.3)
    })
    const n = Math.round(8 + r / 5)
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU; this.dust(x + Math.cos(a) * r, z + Math.sin(a) * r, a, 34) }
  }

  private dust(x: number, z: number, a: number, speed: number): void {
    const v = speed * (0.6 + Math.random() * 0.8)
    this.particles.add(x, 2, z, Math.cos(a) * v, 22 + Math.random() * 26, Math.sin(a) * v, 0.32 + Math.random() * 0.24, 4 + Math.random() * 2, this.marks.dust, 110)
  }

  private light(x: number, z: number, r: number): void {
    this.play(0.28, (q) => {
      const w = q < 0.4 ? 1 : 1 - (q - 0.4) / 0.6
      this.shaft(x, z, r * w, 0.55)
      this.shaft(x, z, r * w * 0.5, 0.9)
    })
  }

  /** 細長い光。幅は当たる幅と同じ。体から範囲の手前までは、当たらないので細い線だけにする */
  private beam(s: Extract<Shape, { type: 'line' }>, p: Pose): void {
    this.play(0.3, (q) => {
      const w = q < 0.45 ? 1 : 1 - (q - 0.45) / 0.55
      const line = (inner: number, outer: number, k: number): Pairs => shapePairs({ ...s, inner, outer, halfWidth: s.halfWidth * w * k }, p)
      this.patch(line(4, s.inner, 0.16), this.marks.text, 0.9, 8.3)
      this.patch(line(s.inner, s.outer, 1), this.marks.text, 0.6, 8.3)
      this.patch(line(s.inner, s.outer, 0.6), this.marks.text, 1, 8.3)
    })
  }

  /** 下から突き上げた勢い。縦の筋が上へ抜ける */
  private rise(p: Pose, d: number): void {
    const [c, s] = [Math.cos(p.facing), Math.sin(p.facing)]
    this.play(0.3, (q) => {
      for (const k of [-1, 0, 1]) {
        const [x, z] = [p.x + c * d - s * k * 9, p.z + s * d + c * k * 9]
        const [y0, y1] = [easeOut(Math.max(0, q * 1.4 - 0.4)), easeOut(Math.min(1, q * 1.7))].map((v) => v * (k ? 46 : 66))
        if (y1 - y0 > 2) this.cord([[x, y0, z], [x, (y0 + y1) / 2, z], [x, y1, z]], (v) => 3.4 * Math.sin((0.15 + v * 0.8) * Math.PI), this.marks.text)
      }
    })
  }

  /** 張った糸が、真ん中へ締まる */
  private tighten(x: number, z: number, r: number): void {
    this.play(0.16, (q) => this.cord(this.loop(x, z, r * (1 - easeOut(q) * 0.75), THREAD), 1.6, this.marks.text))
  }
  /** 輪になった糸。tilt: 横への傾き */
  private loop(x: number, z: number, r: number, y: number, tilt = 0): P3[] {
    return Array.from({ length: 33 }, (_, i) => { const a = (i / 32) * TAU; return [x + Math.cos(a) * r, y + Math.cos(a) * tilt, z + Math.sin(a) * r] })
  }

  /** 円の中から、芽が束になって伸びる */
  private sprout(x: number, z: number, r: number, t: Tones): void {
    for (const [a, d, high, wide] of [[0, 0, 30, 5], [0.5, 0.55, 19, 4], [2.6, 0.55, 19, 4], [3.9, 0.6, 22, 4], [5.5, 0.6, 22, 4]]) this.spike(x + Math.cos(a) * r * d, z + Math.sin(a) * r * d, high, wide, Math.cos(a) * d * 14, t, d * 0.05, 0.42)
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; this.dust(x + Math.cos(a) * r, z + Math.sin(a) * r, a, 20) }
  }

  /** とげを1本。wait 秒の後に突き出て、life の終わりに引っ込む */
  private spike(x: number, z: number, high: number, wide: number, lean: number, t: Tones, wait: number, life: number): void {
    this.play(wait + life, (q) => {
      const s = q * (wait + life) - wait
      const up = clamp(s / 0.05, 0, 1) * clamp((life - s) / 0.12, 0, 1)
      if (up > 0.05) this.spikes.add(x, z, high * up, wide, lean * up, t)
    })
  }

  /** 踏ん張って受けた所に、盾のような弧が立ち、火花が両わきへ流れる */
  private shield(u: Unit, a: number): void {
    const r = this.b.form(u).radius
    this.play(0.28, (q) => {
      const { x, z } = this.at(u)
      const d = r + 5 + easeOut(q) * 7
      const w = 5 * (1 - q) + 1
      for (const y of [6, 6 + r * 0.45]) this.cord(Array.from({ length: 13 }, (_, i): P3 => { const k = a + (i / 6 - 1) * 0.8; return [x + Math.cos(k) * d, y, z + Math.sin(k) * d] }), (k) => w * Math.sin((0.1 + k * 0.8) * Math.PI), this.marks.text)
    })
    for (const k of [-1, 1]) for (let i = 0; i < 5; i++) {
      const w = a + k * (0.5 + i * 0.12)
      this.particles.add(u.x + Math.cos(w) * (r + 4), 8, u.z + Math.sin(w) * (r + 4), Math.cos(w + k * 0.7) * (50 + i * 16), 30, Math.sin(w + k * 0.7) * (50 + i * 16), 0.26, 3, this.marks.text, 160)
    }
    // 足もとは、受けた向きへ土が寄る
    for (let i = 0; i < 6; i++) this.dust(u.x - Math.cos(a) * r, u.z - Math.sin(a) * r, a + Math.PI + (i - 2.5) * 0.3, 30)
  }

  /** 押し出された跡。打たれた所に残るので、体が離れると見えてくる */
  private shoved(u: Unit, a: number): void {
    const { x, z } = u
    const size = 9 * Math.sqrt(this.b.form(u).radius / 14)
    this.play(0.5, (q) => {
      const thick = 4 * (1 - q) + 0.8
      this.patch(join([-0.8, 0, 0.8].map((k) => chevron(x + Math.cos(a) * k * size, z + Math.sin(a) * k * size, a, size, thick))), this.marks.text, 0.85, 2.8)
    })
  }

  /** 消える時と現れる時の、細い光。足もとの輪は、消える時(1)に閉じ、現れる時(-1)に開く */
  private blink(u: Unit, way: 1 | -1): void {
    const from = { x: u.x, z: u.z, r: this.b.form(u).radius }
    this.play(0.2, (q) => {
      const { x, z, r } = way > 0 ? from : this.at(u)
      const w = r * 1.1 * (1 - q) ** 2
      if (w > 1.5) this.cord([[x, 0, z], [x, r * 1.6, z], [x, r * 3.4, z]], (k) => w * (0.3 + Math.sin(k * Math.PI)), this.marks.text)
      const d = (r + 6) * (way > 0 ? 1 - q : easeOut(q))
      if (way < 0 ? d > 2 : q < 0.6) this.patch(arcPairs(x, z, d - 2.4 * (1 - q) - 0.6, d, 0, TAU, 32), this.marks.text, 1, 8.3)
    })
  }

  private step(u: Unit, a: number, back: number): void {
    this.tracks[u.id]?.steps.push({ x: u.x - Math.cos(a) * back, z: u.z - Math.sin(a) * back, a, t: 0 })
  }

  // ---- 1ティックごとに残していく物

  tick(b: Battle): void {
    this.b = b
    for (const u of b.units) {
      const k = (this.tracks[u.id] ??= { serial: 0, t: 0, path: [], tail: [], steps: [], held: 0 })
      const a = u.action
      const r = b.form(u).radius
      if (k.held > 0 && u.held === 0 && u.hp > 0) {
        // 解けた縛りが、はじけて落ちる
        for (let i = 0; i < 8; i++) this.particles.add(u.x + Math.cos(i * 0.785) * r, r, u.z + Math.sin(i * 0.785) * r, Math.cos(i * 0.785) * 50, 30, Math.sin(i * 0.785) * 50, 0.28, 3, this.marks.text, 220)
      }
      k.held = u.held
      // 速く歩ける間は、進む向きのくの字を足跡に残す
      if (u.rush > 0 && u.rush % STEP_EVERY === 0 && Math.hypot(u.vx, u.vz) > 30) this.step(u, Math.atan2(u.vz, u.vx), r)
      if (a.type === 'dodge' && b.dodgeOf(u).kind === 'blink' && a.t === b.dodgeOf(u).ticks - 3) this.blink(u, -1)
      const m = a.type === 'move' ? b.move(a.moveId) : null
      // 消えて背後へ回る技も、瞬間移動と同じ光で、消えた所と出た所を見せる
      if (a.type === 'move' && m?.slip && u.freeze === 0) {
        if (a.t === m.slip.at - 1) this.blink(u, 1)
        if (a.t === m.slip.at + m.slip.ticks) this.blink(u, -1)
      }
      // 大技で速く飛ぶ体は、尾を引く。つるでつながっている間は、つるだけを見せる
      const fly = a.type === 'move' && a.focus < 0 && m?.kind === 'big' && !m.path && u.freeze === 0 && Math.hypot(u.x - u.px, u.z - u.pz) > r * FAST
      if (fly && !b.away(u)) k.tail.push([u.px, this.body(u.id).lift + this.body(u.id).top * 0.4, u.pz])
      if (!fly || k.tail.length > 7) k.tail.shift()
      if (a.type !== 'move' || !m) { k.path.length = 0; k.serial = 0; continue }
      // 当たりの止めで時が進んでいない間は、何も足さない
      if (a.serial === k.serial && a.t === k.t) continue
      if (a.serial !== k.serial) k.path.length = 0
      k.serial = a.serial
      k.t = a.t
      const end = m.windup + b.liveTicks(m)
      const on = a.t > m.windup && a.t <= end
      if (m.path === 'loop') {
        if (a.aimed && (m.times ? on : a.t <= m.windup)) this.wind(k.path, u.x, u.z, a.aimX, a.aimZ, m.times ? 0 : m.shape.type === 'circle' ? m.shape.radius : 0)
        else k.path.length = 0
      }
      if (on && m.times && ((a.t - m.windup - 1) * m.times) % m.active < m.times) this.slash(u, m, a.aimX, a.aimZ)
      if (on && m.path === 'roll') for (const s of [-1, 1]) this.dust(u.x - Math.sin(u.facing) * r * 0.7 * s, u.z + Math.cos(u.facing) * r * 0.7 * s, u.facing + Math.PI - s * 0.9, 50)
      if (on && m.grow) { const s = b.strike(u); this.roots(m, s.shape, s.pose, a.t - m.windup, m.active, this.tones(b.form(u).main as Species)) }
    }
    for (const w of b.blows) {
      const m = b.move(w.moveId)
      if (w.t > w.wait && m.grow) this.roots(m, w.shape, w.pose, w.t - w.wait, w.active, this.tones(b.form(b.units[w.ownerId]).main as Species))
    }
  }

  /** 走った道を足す。1ティックで大きく回るので、間を円に沿って埋める。r: 張った糸が寄っていく円の大きさ。0 なら寄らない */
  private wind(path: P3[], x: number, z: number, cx: number, cz: number, r: number): void {
    const last = path.at(-1)
    const [a1, d1] = [Math.atan2(z - cz, x - cx), Math.hypot(x - cx, z - cz)]
    const [a0, d0] = last ? [Math.atan2(last[2] - cz, last[0] - cx), Math.hypot(last[0] - cx, last[2] - cz)] : [a1, d1]
    const turn = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0))
    const n = last ? Math.max(1, Math.ceil(Math.abs(turn) / 0.25)) : 1
    for (let i = 1; i <= n; i++) { const [a, d] = [a0 + (turn * i) / n, lerp(d0, d1, i / n)]; path.push([cx + Math.cos(a) * d, THREAD, cz + Math.sin(a) * d]) }
    // 糸は張られて、囲む円の縁へ寄る。範囲と糸がずれて見えないようにする
    if (r) for (const p of path) { const d = Math.hypot(p[0] - cx, p[2] - cz) || 1; const k = lerp(d, r, 0.2) / d; p[0] = cx + (p[0] - cx) * k; p[2] = cz + (p[2] - cz) * k }
  }

  /** 根が地面を走る。いま新しく届いた所にだけ、とげを出す */
  private roots(m: Move, s: Shape, p: Pose, t: number, active: number, tones: Tones): void {
    const [was, now] = [t - 1, t].map((v) => live(m, s, v / active, p.radius))
    if (s.type !== 'line' || was.type !== 'line' || now.type !== 'line') return
    for (let d = Math.ceil(was.outer / 7) * 7; d < now.outer; d += 7) {
      const w = (Math.random() - 0.5) * s.halfWidth * 1.3
      const f = p.radius + d
      this.spike(p.x + Math.cos(p.facing) * f - Math.sin(p.facing) * w, p.z + Math.sin(p.facing) * f + Math.cos(p.facing) * w, 12 + Math.random() * 9, 4, Math.cos(p.facing) * 7, tones, 0, 0.26)
    }
  }

  /** 回りながら斬る刃。体の居る側から、円の中を通る三日月 */
  private slash(u: Unit, m: Move, cx: number, cz: number): void {
    if (m.shape.type !== 'circle') return
    const r = m.shape.radius
    const a = Math.atan2(u.z - cz, u.x - cx)
    const pairs = arcPairs(cx, cz, 0, r, a - 1.5, a + 0.6, 24)
    this.flash(pairs, this.marks.text, 7 / 60, true, 1)
  }

  // ---- 体に付いて続く印

  /** つる。体から、相手の体か、伸びた先まで。slack: たるみ */
  private vine(u: Unit, to: { x: number; z: number; r: number }, slack: number): void {
    const p = this.at(u)
    const [dx, dz] = [to.x - p.x, to.z - p.z]
    const d = Math.hypot(dx, dz)
    const from = p.r * 0.8
    const far = d - to.r * 0.6
    if (far - from < 4) return
    const pts = Array.from({ length: 17 }, (_, i): P3 => {
      const k = i / 16
      const f = lerp(from, far, k) / d
      const w = Math.sin(k * 9 + this.time * 30) * slack * 5 * Math.sin(k * Math.PI)
      return [p.x + dx * f - (dz / d) * w, lerp(p.r * 0.8, Math.max(4, to.r * 0.7), k) - Math.sin(k * Math.PI) * slack * 4, p.z + dz * f + (dx / d) * w]
    })
    this.cord(pts, 3, this.ramps.grass[3])
  }

  private unit(b: Battle, u: Unit, dt: number): void {
    const k = this.tracks[u.id]
    if (!k) return
    const { x, z, r } = this.at(u)
    const c = this.marks
    const { top, lift } = this.body(u.id)
    for (const s of k.steps) s.t += dt
    k.steps = k.steps.filter((s) => s.t < STEP_TIME)
    if (k.steps.length) {
      const size = 8 * Math.sqrt(r / 7)
      this.patch(join(k.steps.map((s) => chevron(s.x, s.z, s.a, size * (1 - 0.5 * (s.t / STEP_TIME)), 3.4 * (1 - s.t / STEP_TIME) + 0.8))), c.text, 0.85, 2.8)
    }
    if (k.tail.length > 1) this.cord([...k.tail, [x, lift + top * 0.4, z]], (q) => q * Math.min(r, 9), c.text)
    if (u.hp <= 0) return
    if (u.held > 0) {
      // 残りが短くなるほど、巻いた数が減る
      const n = u.held > 24 ? 3 : u.held > 10 ? 2 : 1
      for (let i = 0; i < n; i++) this.cord(this.loop(x, z, r * (1.05 - i * 0.08) + 2, top * (0.2 + i * 0.16), (i % 2 ? -1 : 1) * r * 0.32), 1.2, c.text)
    }
    if (b.braced(u)) {
      // 踏ん張っている足もと。土が、外へ短く裂ける
      const cracks = Array.from({ length: 9 }, (_, i): Pairs => {
        const a = (i / 9) * TAU + 0.3
        const [q, w] = [r + 5, r + 11 + (i % 2) * 5]
        return [[-1, 1], [-0.3, 0.3]].map(([s, e], j) => { const d = j ? w : q; const n = 0.05; return [x + Math.cos(a + s * n) * d, z + Math.sin(a + s * n) * d, x + Math.cos(a + e * n) * d, z + Math.sin(a + e * n) * d] })
      })
      this.patch(join(cracks), c.dust, 1, 2.8)
    }
    const a = u.action
    if (a.type !== 'move') return
    const m = b.move(a.moveId)
    if (k.path.length > 1) {
      if (m.times) this.cord(k.path.slice(-15), (q) => q * 7, c.text); else this.cord([...k.path, [x, THREAD, z]], 1.6, c.text)
    }
    // 掛けたつるは、次の技が届くまで、相手とつながっている。外れたら、手もとへ戻る
    if (a.focus >= 0 && (a.chain || a.t <= m.windup)) this.vine(u, this.at(b.units[a.focus]), 0.15)
    else if (m.next && m.shape.type === 'line' && a.t > m.windup && a.t <= m.windup + m.active + 9) {
      const d = (r + m.shape.outer) * (1 - clamp((a.t - m.windup - m.active) / 9, 0, 1))
      this.vine(u, { x: x + Math.cos(u.facing) * d, z: z + Math.sin(u.facing) * d, r: 0 }, 0.5)
    }
    // 落ちてくる所の影。だんだん濃く、大きくなる
    const falls = m.shape.type === 'circle' && m.shape.at === 'target' && m.leave !== undefined
    if (!a.aimed || a.t > m.windup || !(m.path === 'leap' || falls)) return
    const q = clamp((a.t - (m.windup - m.aimLock)) / m.aimLock, 0, 1)
    const size = falls ? b.data.things[m.leave!].radius : r
    this.patch(arcPairs(a.aimX, a.aimZ, 0, size * (0.45 + 0.55 * q), 0, TAU, 28), c.ink, 0.2 + 0.6 * q, 7.5)
  }

  draw(b: Battle, alpha: number, dt: number): void {
    this.b = b
    this.alpha = alpha
    this.time += dt
    this.used = { strips: 0, ribbons: 0, shafts: 0 }
    this.spikes.clear()
    for (const a of this.acts) { a.draw(Math.min(1, a.t / a.life)); a.t += dt }
    this.acts = this.acts.filter((a) => a.t < a.life)
    for (const u of b.units) this.unit(b, u, dt)
    this.spikes.flush()
    for (const s of this.strips.slice(this.used.strips)) s.mesh.visible = false
    for (const s of this.ribbons.slice(this.used.ribbons)) s.mesh.visible = false
    for (const s of this.shafts.slice(this.used.shafts)) s.visible = false
  }
}
