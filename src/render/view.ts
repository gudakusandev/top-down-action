import * as THREE from 'three'
import { type Battle, LAND as TERRAIN } from '../sim/battle.ts'
import type { Field, Note } from '../sim/field.ts'
import type { Band, GameData, SimEvent, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { gapRange, trueReach } from '../sim/data.ts'
import { clamp, lerp } from '../sim/math.ts'
import { type Holes, around, color, footing, lineMat, overlay } from './materials.ts'
import { Body, LAND } from './body.ts'
import { type Pairs, Strip, arcPairs } from './strip.ts'
import { DangerMarks } from './danger.ts'
import { Shots } from './shots.ts'
import { Things } from './things.ts'
import { Fx } from './fx.ts'
import { Particles } from './particles.ts'
import type { Garden } from './garden.ts'
import type { World } from './world.ts'
import type { Look, Marks, Species } from './look/look.ts'
import { MARGIN } from './look/world.ts'

/** 射程の線を引く広がり(片側) */
const FAN = 0.62
/** 気力が満ちたときの、足元の輪の広がり(片側)。これより後ろは体に隠れ、どこまで満ちたか読めない */
const FULL = 2.1
/** 大技の届く印の広がり(片側) */
const MARK = 0.3
/** 見切ったときに、足元の輪が広がる時間(秒) */
const JUST_TIME = 0.36
/** 右下のボタンに相手が隠れにくいように、戦いを少し左へ寄せる(画素) */
const BUTTON_SIDE = 12
/** 画面の外を知らせる矢印。danger: 大技を構えている */
export interface Arrow { x: number; y: number; angle: number; danger: boolean }

/** 画面の上での体。top: 画面の上へ届く高さ / lift: 地面からの浮き / shown: 倒れても消えてもいない */
interface Spot { id: number; x: number; z: number; r: number; top: number; lift: number; shown: boolean }

/** 技や瞬間移動で、体が消えている間か */
function vanished(b: Battle, u: Unit): boolean {
  const d = b.dodgeOf(u)
  return b.away(u) || (u.action.type === 'dodge' && d.kind === 'blink' && u.action.t < d.ticks - 2)
}

/** 1体ぶんの表示 */
class UnitView {
  body: Body
  ringBack: Strip
  /** 満ちたときの長さを、うすく示す */
  ringFull: Strip
  ring: Strip
  ringThrough: Strip
  zone: Strip
  edges: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>[] = []
  /** 射程の線の暗い縁。灯籠の近くの明るい地面でも線が沈まないようにする */
  edgeBack: Strip
  bigMark: Strip
  just: Strip
  justLife = 0
  energy = 1
  bandGlow = 0
  landed = true
  /** 置いてある物のすべて。場を組み直すとき、まとめて外して、また使う */
  readonly parts: THREE.Object3D[]
  constructor(scene: THREE.Object3D, body: Body, team: THREE.Color, c: Marks) {
    this.body = body
    this.ringBack = new Strip(footing(overlay(c.ink, 0.6)), 1.52)
    // 赤い範囲の中でも気力と敵味方が読めるように、輪は危険色より後に描く
    this.ringFull = new Strip(overlay(team, 0.28), 8.4)
    this.ring = new Strip(overlay(team, 1), 8.5)
    this.ringThrough = new Strip(overlay(team, 0.15, true), 5)
    this.zone = new Strip(around(overlay(team, 0.1)), 2)
    this.edgeBack = new Strip(around(overlay(c.ink, 0.4)), 2.5)
    this.bigMark = new Strip(overlay(team, 1), 4)
    this.just = new Strip(overlay(c.text, 1), 11)
    this.parts = [this.bigMark.mesh, this.just.mesh, body.group, this.ringBack.mesh, this.ringFull.mesh, this.ring.mesh, this.ringThrough.mesh, this.zone.mesh, this.edgeBack.mesh]
    for (let i = 0; i < 3; i++) {
      const pts: THREE.Vector3[] = []
      for (let k = 0; k <= 40; k++) { const a = -FAN + (k / 40) * FAN * 2; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))) }
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), around(lineMat(team, 0.5)))
      l.renderOrder = 3
      l.frustumCulled = false
      this.edges.push(l)
      this.parts.push(l)
    }
    scene.add(...this.parts)
  }
}

/** 使い終わった形と材質を手放す */
function release(top: THREE.Object3D): void {
  top.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points)) return
    o.geometry.dispose()
    if (o instanceof THREE.InstancedMesh) o.dispose()
    o.material.dispose()
  })
}

export class View {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-240, 240, 135, -135, 1, 1600)
  private data: GameData
  private canvas: HTMLCanvasElement
  /** 体や技など、場を組み直すたびに作り直す物。庭や地域は、scene に直に置く */
  private live = new THREE.Group()
  /** 地域では、画面に近づくまで作らない */
  private units: (UnitView | undefined)[] = []
  /** 地域で使い回す体。歩く場と戦う場で、同じ体を作り直さないように */
  private pool = new Map<string, UnitView[]>()
  private spots: Spot[] = []
  private shots!: Shots
  private look: Look
  private garden: Garden | null = null
  private world: World | null = null
  /** 歩きまわっている地域。対戦モードでは null */
  private field: Field | null = null
  private stageOf = -1
  private danger!: DangerMarks
  private things!: Things
  private fx!: Fx
  private marks: Marks
  private particles = new Particles()
  private team = 0
  /** 見分けの試験。体の色と飾りを隠す。reset の前に決める */
  bare = false
  private camX = 0
  private camZ = 0
  private shake = 0
  /** 次に描くときに、宿る体をひと弾みさせる */
  private cheer = false
  private time = 0
  private sin: number
  private cos: number
  width = 480
  height = 270
  /** 描画の1画素が、画面の何cssピクセルか */
  cssScale = 1

  constructor(canvas: HTMLCanvasElement, data: GameData, look: Look) {
    this.canvas = canvas
    this.data = data
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: true, powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.setPixelRatio(1)
    const p = (data.rules.view.pitchDeg * Math.PI) / 180
    this.sin = Math.sin(p)
    this.cos = Math.cos(p)
    this.camera.rotation.x = -p
    const c = look.palette
    this.look = look
    this.marks = { ally: color(c.ally), enemy: color(c.enemy), text: color(c.text), danger: color(c.danger), dust: color(c.ground[7]), ink: color(c.ground[0]) }
    this.renderer.setClearColor(this.marks.ink)
  }

  /** 整数倍で拡大できる、いちばん大きい倍率を選ぶ。余った横幅は背景を広げる */
  resize(cssW: number, cssH: number, dpr: number): void {
    const v = this.data.rules.view
    const scale = Math.max(1, Math.floor((cssH * dpr) / v.minViewHeight))
    this.width = Math.min(v.maxViewWidth, Math.ceil((cssW * dpr) / scale))
    this.height = Math.ceil((cssH * dpr) / scale)
    this.width += this.width % 2
    this.height += this.height % 2
    this.cssScale = scale / dpr
    this.renderer.setSize(this.width, this.height, false)
    const s = this.canvas.style
    s.width = `${this.width * this.cssScale}px`
    s.height = `${this.height * this.cssScale}px`
    s.left = `${Math.round(((cssW - this.width * this.cssScale) / 2) * dpr) / dpr}px`
    s.top = `${Math.round(((cssH - this.height * this.cssScale) / 2) * dpr) / dpr}px`
    Object.assign(this.camera, { left: -this.width / 2, right: this.width / 2, top: this.height / 2, bottom: -this.height / 2 })
    this.camera.updateProjectionMatrix()
  }

  /** 対戦モードの庭を作る */
  reset(b: Battle, team: number): void {
    this.clean()
    this.garden = this.look.garden(this.data.rules.arenaRadius)
    this.scene.add(this.garden.group)
    this.stage(b, team)
  }

  /** 地域を作る */
  roam(f: Field): void {
    this.clean()
    this.field = f
    this.world = this.look.world(f.region, this.data.rules.arenaRadius)
    this.scene.add(this.world.group)
    this.stageOf = f.scene
    this.stage(f.battle, 0)
  }

  private clean(): void {
    this.scene.remove(this.particles.points)
    release(this.scene)
    for (const list of this.pool.values()) for (const v of list) for (const o of v.parts) release(o)
    this.pool.clear()
    this.scene.clear()
    this.live = new THREE.Group()
    this.scene.add(this.live, this.particles.points)
    this.units = []
    this.garden = this.world = this.field = null
    this.particles.clear()
  }

  /** 体と技の表示を、その場に合わせて作り直す */
  private stage(b: Battle, team: number, keep = false): void {
    this.units.forEach((v, i) => {
      if (!v) return
      this.live.remove(...v.parts)
      const key = this.keys[i]
      this.pool.set(key, [...(this.pool.get(key) ?? []), v])
    })
    release(this.live)
    this.live.clear()
    this.units = []
    this.keys = []
    this.spots = []
    this.team = team
    this.danger = new DangerMarks(this.live, this.marks)
    this.shots = new Shots(this.live, this.marks, this.particles)
    this.things = new Things(this.live, this.look, this.marks, this.particles)
    this.fx = new Fx(this.live, this.look, this.marks, this.particles, this.sin, this.cos, team, (id) => this.units[id]?.body ?? { top: 0, lift: 0 })
    this.sync(b)
    const c = this.focus(b, 1)
    // 石灯籠の間を移った時など、遠くへ飛んだら、カメラも飛ばす
    if (keep && Math.hypot(c.x - this.camX, c.z - this.camZ) < 420) return
    this.shake = 0
    this.camX = c.x
    this.camZ = c.z
  }

  /** 表示の使い回しの鍵。同じ型でも、側や、体に付いた苔が違えば別にする */
  private keys: string[] = []
  private keyOf(u: Unit): string { return `${u.formId}/${u.team}/${this.field?.keeper.wornOf(u.formId) ?? 0}` }

  /** 途中から出てきた個体の表示を作る。歩いている間は、画面に近い体だけ */
  private sync(b: Battle): void {
    for (let i = this.spots.length; i < b.units.length; i++) {
      const u = b.units[i]
      this.spots.push({ id: u.id, x: u.x, z: u.z, r: b.form(u).radius, top: 0, lift: 0, shown: false })
      this.keys.push(this.keyOf(u))
      this.units.push(undefined)
    }
    const near = this.width / 2 + 90
    for (const u of b.units) if (!this.units[u.id] && (!b.calm || u.team === this.team || (Math.abs(u.x - this.camX) < near && Math.abs(u.z - this.camZ) < near))) this.units[u.id] = this.make(b, u)
  }

  private make(b: Battle, u: Unit): UnitView {
    const old = this.pool.get(this.keys[u.id])?.pop()
    if (old) { this.live.add(...old.parts); old.landed = u.action.type !== 'enter'; return old }
    const v = new UnitView(this.live, new Body(b.form(u), b.data.rules.relief.enter, this.look, this.marks, this.bare, this.field?.keeper.wornOf(u.formId) ?? 0), u.team === this.team ? this.marks.ally : this.marks.enemy, this.marks)
    v.landed = u.action.type !== 'enter'
    return v
  }

  private focus(b: Battle, alpha: number): { x: number; z: number } {
    const s = b.lead(this.team)
    const t = b.units[s.targetId] ?? s
    const sx = lerp(s.px, s.x, alpha)
    const sz = lerp(s.pz, s.z, alpha)
    // 自分は必ず画面に入れる
    const mx = this.width / 2 - 120
    const mz = (this.height / 2 - 38) / this.sin
    const f = this.field
    // 間合いを取り合う間は、戦場の真ん中へ寄せる
    const [tx, tz] = b.calm && f?.arena ? [f.arena.x * 2 - sx, f.arena.z * 2 - sz] : [lerp(t.px, t.x, alpha), lerp(t.pz, t.z, alpha)]
    const at = { x: clamp((sx + tx) / 2, sx - mx, sx + mx), z: clamp((sz + tz) / 2, sz - mz, sz + mz) }
    if (!f) return at
    // 地域の外は、縁の茂みまでしか見せない
    const hx = this.width / 2
    const hz = this.height / 2 / this.sin
    return { x: clamp(at.x, hx - MARGIN.side - BUTTON_SIDE, f.region.width + MARGIN.side - hx - BUTTON_SIDE), z: clamp(at.z, hz - MARGIN.back, f.region.height + MARGIN.front - hz) }
  }

  /** 庭で起きたことの粒と揺れ */
  onNotes(f: Field, notes: Note[]): void {
    const rnd = (k: number): number => (Math.random() - 0.5) * k
    const tint = (species: string, step = 3): THREE.Color => color(this.look.palette.species[species as Species][step])
    const me = f.battle.lead(this.team)
    for (const n of notes) {
      if (n.type === 'pick') {
        // 採った灯火が、宿る体へ吸い寄せられる
        for (let i = 0; i < 9; i++) { const [x, z] = [n.x + rnd(14), n.z + rnd(14)]; this.particles.add(x, 8 + rnd(6), z, (me.x - x) * 2.6, 34 + rnd(20), (me.z - z) * 2.6, 0.34 + Math.random() * 0.14, 4, tint(n.species)) }
      } else if (n.type === 'light') {
        const high = n.first ? 40 : 16
        for (let i = 0; i < (n.first ? 26 : 12); i++) this.particles.add(n.x + rnd(16), high + rnd(14), n.z + rnd(10), rnd(36), 18 + Math.random() * 46, rnd(20), 0.6 + Math.random() * 0.7, 3, this.marks.enemy)
      } else if (n.type === 'gone') {
        const { x, z, r, half = 0, turn = 0 } = n.gate
        const a = (turn * Math.PI) / 180
        for (let i = 0; i < 46; i++) {
          const t = rnd(2) * half
          const d = Math.sqrt(Math.random()) * r
          const w = Math.random() * Math.PI * 2
          this.particles.add(x + Math.cos(a) * t + Math.cos(w) * d, 4 + Math.random() * 30, z + Math.sin(a) * t + Math.sin(w) * d, Math.cos(w) * 90 * Math.random(), 30 + Math.random() * 90, Math.sin(w) * 90 * Math.random(), 0.5 + Math.random() * 0.5, 3 + Math.random() * 5, i % 3 ? tint('stone', 2) : this.marks.dust, 240)
        }
        this.shake = Math.max(this.shake, 5)
      } else if (n.type === 'swap') {
        for (let i = 0; i < 14; i++) { const w = (i / 14) * Math.PI * 2; this.particles.add(me.x + Math.cos(w) * f.form.radius, 6 + rnd(6), me.z + Math.sin(w) * f.form.radius, Math.cos(w) * 46, 40 + rnd(26), Math.sin(w) * 46, 0.32 + Math.random() * 0.16, 4, tint(f.form.main)) }
      } else if (n.type === 'cross') this.particles.burst(me.x, 4, me.z, 0, 1, 10, 70, 3, tint('grass'))
      if (n.type === 'swap' || n.type === 'light') this.cheer = true
    }
  }

  onEvents(b: Battle, events: SimEvent[]): void {
    this.sync(b)
    for (const e of events) {
      this.things.event(b, e)
      this.fx.event(b, e)
      if (e.type === 'active' || e.type === 'blow') {
        const m = b.move(e.moveId)
        // 大技が当たり始めた揺れ。体を離れて遅れて当たる技は、当たる時(blow)に揺らす
        if (m.kind === 'big' && m.shape.type !== 'none' && (m.delay === undefined || e.type === 'blow')) this.shake = Math.max(this.shake, 3)
      } else if (e.type === 'hit' && e.faint) {
        // 気力が足りない技は、体も画面も揺らさず、小さな粒だけをこぼす
        const f = b.units[e.from]
        this.particles.burst(e.x, this.units[e.to]!.body.top * 0.45, e.z, e.x - f.x, e.z - f.z, 3, 60, 3, this.marks.text)
      } else if (e.type === 'hit') {
        const big = b.move(e.moveId).kind === 'big'
        this.units[e.to]!.body.hit(big)
        const f = b.units[e.from]
        const y = this.units[e.to]!.body.top * 0.45
        this.particles.burst(e.x, y, e.z, e.x - f.x, e.z - f.z, big ? 26 : 9, big ? 190 : 120, big ? 5 : 3, this.marks.text)
        this.shake = Math.max(this.shake, big ? 6 : 1.6)
      } else if (e.type === 'dodge') {
        const u = b.units[e.unit]
        const wide = b.form(u).radius / 14
        this.particles.burst(u.x, 2, u.z, -(u.action.type === 'dodge' ? u.action.dx : 0), -(u.action.type === 'dodge' ? u.action.dz : 0), Math.round(7 * wide), 60 * Math.sqrt(wide), 3, this.marks.dust)
      } else if (e.type === 'evade' && e.just) {
        const u = b.units[e.unit]
        this.units[e.unit]!.justLife = JUST_TIME
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2
          const r = b.form(u).radius + 4
          this.particles.add(u.x + Math.cos(a) * r, 3, u.z + Math.sin(a) * r, Math.cos(a) * 70, 40, Math.sin(a) * 70, 0.34, 3, this.marks.text)
        }
      } else if (e.type === 'band') this.units[e.unit]!.bandGlow = 1
    }
    this.fx.tick(b)
  }

  /** 使っている形の数。対戦を重ねても増え続けないかの確認用 */
  get geometries(): number { return this.renderer.info.memory.geometries }

  /** 画面の外にいる相手の矢印(cssピクセル)。狙っている相手と、大技を構えている相手だけを知らせる */
  offscreen(b: Battle): Arrow[] {
    const out: Arrow[] = []
    const t = b.target(b.lead(this.team))
    for (const u of b.units) {
      if (u.team === this.team || u.hp <= 0) continue
      const danger = u.action.type === 'move' && b.move(u.action.moveId).kind === 'big' && u.action.t <= b.move(u.action.moveId).windup
      if (u !== t && !danger) continue
      const r = b.form(u).radius
      const x = u.x - this.camX - BUTTON_SIDE
      const y = (u.z - this.camZ) * this.sin
      const hx = this.width / 2
      const hy = this.height / 2
      if (Math.abs(x) < hx + r * 0.5 && y < hy + 8 && y > -hy - 4) continue
      const k = Math.min((hx - 20) / Math.abs(x || 1e-6), (hy - 20) / Math.abs(y || 1e-6))
      out.push({ x: (hx + x * k) * this.cssScale + this.canvas.offsetLeft, y: (hy + y * k) * this.cssScale + this.canvas.offsetTop, angle: Math.atan2(y, x), danger })
    }
    return out
  }

  /** 体が、別の体や岩に隠れるとき、手前の方に穴を開けて見せる */
  private reveal(b: Battle, alpha: number, px: number, py: number): void {
    for (const s of this.spots) {
      const v = this.units[s.id]
      if (!v) continue
      const u = b.units[s.id]
      s.x = lerp(u.px, u.x, alpha)
      s.z = lerp(u.pz, u.z, alpha)
      s.top = v.body.top * this.cos
      s.lift = v.body.lift
      s.shown = u.hp > 0 && !vanished(b, u)
      v.ringThrough.mesh.visible = false
    }
    for (const s of this.spots) { const v = this.units[s.id]; if (v) this.open(v.body.holes, s.x, s.z, s.r, s.top, s.lift, px, py) }
    for (const w of b.things) {
      const holes = w.team === TERRAIN ? undefined : this.things.holes(w.id)
      // 岩は背が低いので、上へ届く高さは数えない
      if (holes) this.open(holes, w.x, w.z, b.spec(w).radius, 0, 0, px, py)
    }
  }

  /** 地形の後ろから透かして見せる体。自分と狙っている相手を先にする */
  private behind(b: Battle, px: number, py: number): THREE.Vector4[] {
    const me = b.lead(this.team)
    const rank = (s: Spot): number => (s.id === me.id ? 0 : s.id === me.targetId ? 1 : 2 + Math.hypot(s.x - me.x, s.z - me.z))
    return this.spots.filter((s) => s.shown && this.units[s.id]).sort((p, q) => rank(p) - rank(q)).slice(0, 4)
      .map((s) => new THREE.Vector4(this.width / 2 + s.x - px, this.height / 2 - (s.z * this.sin - py) + s.top * 0.5, Math.min(s.r * 1.25 + s.top * 0.3 + 3, 44), s.z))
  }

  /** x, z, r, top, lift にある物が隠している体の所に、穴を開ける */
  private open(holes: Holes, x: number, z: number, r: number, top: number, lift: number, px: number, py: number): void {
    holes.clear()
    for (const o of this.spots) {
      // 同じくらいの大きさどうしは、隠れても半分までなので、そのまま重ねる
      if (!o.shown || r < o.r * 1.5) continue
      // 隠れるのは、奥の体と、跳んだ物の下の体と、回避や着地で中へ入りこんだ体
      if (o.z >= z + (lift * this.sin) / this.cos && Math.hypot(x - o.x, z - o.z) >= r) continue
      // 手前の物が画面の上へ届く高さ(角や飾りも含む)より、奥の体の真ん中が低ければ、半分より多く隠れている。跳んだ物は、絵が上へずれる
      const up = (z - o.z) * this.sin + o.top * 0.5 - lift * this.cos
      if (Math.abs(x - o.x) > r * 0.95 || up > top * 0.4 + r * 1.2 || up < -r * 0.8) continue
      const v = this.units[o.id]!
      v.ringThrough.mesh.visible = v.ring.mesh.visible
      holes.add(this.width / 2 + o.x - px, this.height / 2 - (o.z * this.sin - py) + o.top * 0.5, o.r * 1.25 + o.top * 0.3 + 3)
    }
  }

  render(b: Battle, alpha: number, dt: number): void {
    this.time += dt
    if (this.field && this.stageOf !== this.field.scene) {
      // 歩く場と戦う場が入れかわった。カメラは続きから動かす
      this.stageOf = this.field.scene
      this.stage(b, this.team, true)
    }
    this.sync(b)
    const self = b.lead(this.team)
    if (this.cheer) { this.cheer = false; this.units[self.id]?.body.cheer() }
    const f = this.focus(b, alpha)
    const k = 1 - Math.exp(-dt * 9)
    this.camX += (f.x - this.camX) * k
    this.camZ += (f.z - this.camZ) * k
    this.shake = this.shake < 0.3 ? 0 : this.shake * Math.exp(-dt * 11)
    // 1画素単位で動かし、移動中のちらつきを防ぐ
    const px = Math.round(this.camX + BUTTON_SIDE + Math.sin(this.time * 71) * this.shake)
    const py = Math.round(this.camZ * this.sin + Math.sin(this.time * 97) * this.shake * 0.7)
    const D = 700
    this.camera.position.set(px, D * this.sin, py / this.sin + D * this.cos)

    for (const u of b.units) { const v = this.units[u.id]; if (v) this.updateUnit(b, v, u, self, alpha, dt) }
    this.shots.update(b, this.team, alpha)
    this.danger.update(b, self)
    this.things.update(b, this.team, dt)
    this.reveal(b, alpha, px, py)
    this.fx.draw(b, alpha, dt)
    this.garden?.update(this.time)
    if (this.field && this.world) this.land(b, this.field, alpha, dt, px, py)
    this.particles.update(dt)
    this.renderer.render(this.scene, this.camera)
  }

  private land(b: Battle, f: Field, alpha: number, dt: number, px: number, py: number): void {
    const me = b.lead(this.team)
    const c = f.crossing
    const sight = f.region.darks[0]?.sight ?? {}
    this.world!.update({
      time: this.time, dt, x: lerp(me.px, me.x, alpha), z: lerp(me.pz, me.z, alpha),
      sight: sight[f.form.main] ?? sight.other ?? 80,
      lit: f.progress.lit, gone: f.progress.gone, ripe: (id) => f.ripe(id),
      arena: f.arena, vine: c && { from: c.from, to: c.to, k: c.k },
      cam: { x: px, z: py / this.sin }, seen: this.behind(b, px, py),
    })
  }

  private updateUnit(b: Battle, v: UnitView, u: Unit, self: Unit, alpha: number, dt: number): void {
    const form = b.form(u)
    const x = lerp(u.px, u.x, alpha)
    const z = lerp(u.pz, u.z, alpha)
    const alive = u.hp > 0
    const call = b.calm ? this.field?.act : null
    // 歩いている間は、いま挑める相手を、狙っている相手と同じに見せる
    const locked = alive && (b.calm ? call?.type === 'fight' && u.team !== this.team && this.field!.spotOf(u.id) === call.spot : self.targetId === u.id)
    const ours = u.team === this.team
    // 相手が何体もいるときは、狙っている1体だけ輪郭と足元の輪を太くして見分ける
    const many = !b.calm && b.enemies(self).length > 1
    const other = !ours && !locked && many
    const picked = locked && many
    if (!v.landed && !(u.action.type === 'enter' && u.action.t < b.data.rules.relief.enter * LAND)) {
      v.landed = true
      const n = Math.round(form.radius * 0.9)
      for (let i = 0; i < n; i++) {
        const q = (i / n) * Math.PI * 2
        this.particles.add(x + Math.cos(q) * form.radius, 2, z + Math.sin(q) * form.radius, Math.cos(q) * 60, 25, Math.sin(q) * 60, 0.35, 3, this.marks.dust, 120)
      }
      this.shake = Math.max(this.shake, form.radius / 12)
    }
    // 大きい体ほど印も太くする。体の比ほどは増やさない
    const size = Math.sqrt(form.radius / 14)
    v.energy = lerp(v.energy, u.energy / b.data.rules.energy.max, 1 - Math.exp(-dt * 18))
    v.body.update(b, u, alpha, dt, ours ? this.marks.ally : this.marks.enemy, picked ? 2.2 + size * 0.6 : locked ? 1.6 + size * 0.5 : 1.25, locked, v.energy)

    // 足元の輪:手前を中心に、気力の分だけ左右へ伸びる。減っても手前に残るので体に隠れない
    const r0 = form.radius + 3
    const r1 = r0 + (other ? 2 : picked ? 4 : 3)
    const half = FULL * clamp(v.energy, 0, 1)
    const wob = u.engaged || b.calm ? 0 : 1
    const lobes = Math.round(5 * size)
    const ring = (from: number, to: number): Pairs => {
      const p = arcPairs(0, 0, r0, r1, from, to, 60)
      return p.map(([ix, iz, ox, oz]) => {
        const a = Math.atan2(oz, ox)
        const w = wob * Math.sin(a * lobes + this.time * 7) * 2.4 * size
        const c = Math.cos(a) * w
        const s = Math.sin(a) * w
        return [x + ix + c, z + iz + s, x + ox + c, z + oz + s]
      })
    }
    v.ringBack.set(arcPairs(x, z, form.radius * 0.5, r1 + 1, 0, Math.PI * 2, 60))
    const fill = ring(Math.PI / 2 - half, Math.PI / 2 + half)
    v.ringFull.set(ring(Math.PI / 2 - FULL, Math.PI / 2 + FULL))
    v.ring.set(fill)
    v.ringThrough.set(fill)
    // ゆらいでいても、満ちた所とうすい所の差は残す
    v.ring.mesh.material.opacity = wob ? 0.82 + 0.18 * Math.sin(this.time * 9) : 1
    // 歩いている間は、気力は満ちたままなので、自分と、挑める相手にだけ輪を付ける
    const here = alive && !b.away(u) && (!b.calm || ours || locked)
    v.ring.mesh.visible = here && half > 0.02
    v.ringBack.mesh.visible = here
    v.ringFull.mesh.visible = here

    // 地面の線:自分とロック中の相手だけ。今の距離帯を強調する
    const show = here && b.target(u) !== null && (u === self || locked)
    v.bandGlow = Math.max(0, v.bandGlow - dt * 4)
    const t = b.units[u.targetId]
    const dir = t ? Math.atan2(lerp(t.pz, t.z, alpha) - z, lerp(t.px, t.x, alpha) - x) : u.facing
    const edgeOf = (band: Band): number =>
      form.radius + (band === 'far' ? gapRange(b.move(form.moves.far.normal), form.radius).max : form.bands[band])
    BANDS.forEach((band, i) => {
      const l = v.edges[i]
      const now = band === u.band
      l.visible = show
      l.position.set(x, 0, z)
      l.rotation.y = -dir
      l.scale.setScalar(edgeOf(band))
      l.material.opacity = now ? (u.outOfRange ? 0.6 : 1) : 0.38
    })
    v.edgeBack.mesh.visible = show
    if (show) {
      v.edgeBack.set(BANDS.flatMap((band): Pairs => {
        const p = arcPairs(x, z, edgeOf(band) - 1.6, edgeOf(band) + 1.6, dir - FAN, dir + FAN, 21)
        // 両端をつぶし、3本を1つの帯で描いてもつなぎ目が出ないようにする
        const shut = ([x0, z0]: Pairs[number]): Pairs[number] => [x0, z0, x0, z0]
        return [shut(p[0]), ...p, shut(p[21])]
      }))
    }
    // 大技が本当に届く所の、短い太い印。撃てる気力があるときだけ、自分の分を出す
    const bigId = form.moves[u.band].big
    const big = bigId ? b.move(bigId) : null
    v.bigMark.mesh.visible = show && ours && t !== undefined && big !== null && u.energy >= big.cost
    if (big && v.bigMark.mesh.visible) {
      const r = Math.min(form.radius + trueReach(big, form.radius, b.form(t).radius), edgeOf(u.band))
      v.bigMark.set(arcPairs(x, z, r - 1.5, r + 1.5, dir - MARK, dir + MARK, 12))
      v.bigMark.mesh.material.opacity = b.bigReaches(u) ? 1 : 0.45
    }
    const i = BANDS.indexOf(u.band)
    // 面を塗るのは自分だけ。相手の側は線だけにして、地面をうるさくしない
    v.zone.mesh.visible = show && ours && !u.outOfRange
    // 相手が大技を構えている間は、自分の面を消えかけまで薄くして、赤を目立たせる
    const threatened = b.units.some((o) => o.team !== u.team && o.action.type === 'move' && b.move(o.action.moveId).kind === 'big' && o.action.t <= b.move(o.action.moveId).windup)
    if (v.zone.mesh.visible) {
      v.zone.set(arcPairs(x, z, i === 0 ? form.radius + 6 : edgeOf(BANDS[i - 1]), edgeOf(u.band), dir - FAN, dir + FAN, 32))
      v.zone.mesh.material.opacity = threatened ? 0.03 : 0.085 + v.bandGlow * 0.16
    }

    v.justLife = Math.max(0, v.justLife - dt)
    v.just.mesh.visible = v.justLife > 0
    if (v.just.mesh.visible) {
      const q = 1 - v.justLife / JUST_TIME
      const r = form.radius + 6 + 20 * (1 - (1 - q) ** 2)
      v.just.set(arcPairs(x, z, r, r + 4 * (1 - q) + 1, 0, Math.PI * 2, 48))
      v.just.mesh.material.opacity = q < 0.5 ? 1 : 0.55
    }
  }
}
