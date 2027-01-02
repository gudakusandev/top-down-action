import * as THREE from 'three'
import type { Battle } from '../sim/battle.ts'
import type { Band, GameData, Move, SimEvent, Unit } from '../sim/types.ts'
import { BANDS } from '../sim/types.ts'
import { gapRange, trueReach } from '../sim/data.ts'
import { clamp, lerp } from '../sim/math.ts'
import { around, color, footing, lineMat, overlay } from './materials.ts'
import { Body, LAND } from './body.ts'
import { Edge, type Pairs, Strip, arcPairs, shapePairs } from './strip.ts'
import { Particles } from './particles.ts'
import type { Garden } from './garden.ts'
import type { Look, Marks } from './look/look.ts'

/** 射程の線を引く広がり(片側) */
const FAN = 0.62
/** 気力が満ちたときの、足元の輪の広がり(片側)。これより後ろは体に隠れ、どこまで満ちたか読めない */
const FULL = 2.1
/** 大技の届く印の広がり(片側) */
const MARK = 0.3
/** 危険色の濃さ [固まる前の範囲, 満ちた分, 固まった後の範囲, 満ちた分]。自分の大技は薄くし、濃い赤=相手の攻撃にする */
const DANGER_OWN = [0.1, 0.18, 0.16, 0.26]
const DANGER_FOE = [0.36, 0.54, 0.46, 0.64]
/** 見切ったときに、足元の輪が広がる時間(秒) */
const JUST_TIME = 0.36
/** 右下のボタンに相手が隠れにくいように、戦いを少し左へ寄せる(画素) */
const BUTTON_SIDE = 12
/** 画面の外を知らせる矢印。danger: 大技を構えている */
export interface Arrow { x: number; y: number; angle: number; danger: boolean }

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
  danger: Strip
  dangerFill: Strip
  dangerEdge: Edge
  swing: Strip
  bigMark: Strip
  just: Strip
  justLife = 0
  swingLife = 0
  swingFull = 1
  swingPairs: Pairs = []
  /** 弧の通常技。刃の形で描く */
  blade = false
  energy = 1
  bandGlow = 0
  landed = true
  constructor(scene: THREE.Scene, body: Body, team: THREE.Color, c: Marks) {
    this.body = body
    this.ringBack = new Strip(footing(overlay(c.ink, 0.6)), 1.5)
    this.ringFull = new Strip(overlay(team, 0.28), 1.55)
    // 赤い範囲の中でも気力が読めるように、輪は危険色より後に描く
    this.ring = new Strip(overlay(team, 1), 8.5)
    this.ringThrough = new Strip(overlay(team, 0.15, true), 5)
    this.zone = new Strip(around(overlay(team, 0.1)), 2)
    this.edgeBack = new Strip(around(overlay(c.ink, 0.4)), 2.5)
    this.danger = new Strip(overlay(c.danger, 0.3), 6)
    this.dangerFill = new Strip(overlay(c.danger, 0.5), 7)
    this.dangerEdge = new Edge(lineMat(c.danger), 8)
    this.swing = new Strip(overlay(c.text, 0.8), 8.2)
    this.bigMark = new Strip(around(overlay(team, 1)), 4)
    this.just = new Strip(overlay(c.text, 1), 11)
    scene.add(this.bigMark.mesh, this.just.mesh, body.group, this.ringBack.mesh, this.ringFull.mesh, this.ring.mesh, this.ringThrough.mesh, this.zone.mesh, this.edgeBack.mesh, this.danger.mesh, this.dangerFill.mesh, this.dangerEdge.line, this.swing.mesh)
    for (let i = 0; i < 3; i++) {
      const pts: THREE.Vector3[] = []
      for (let k = 0; k <= 40; k++) { const a = -FAN + (k / 40) * FAN * 2; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))) }
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), around(lineMat(team, 0.5)))
      l.renderOrder = 3
      l.frustumCulled = false
      this.edges.push(l)
      scene.add(l)
    }
  }
}

export class View {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-240, 240, 135, -135, 1, 1600)
  private data: GameData
  private canvas: HTMLCanvasElement
  private units: UnitView[] = []
  private shots = new Map<number, THREE.Group>()
  private look: Look
  private garden!: Garden
  private marks: Marks
  private shotMats = { 0: new THREE.MeshBasicMaterial(), 1: new THREE.MeshBasicMaterial() }
  private coreMat = new THREE.MeshBasicMaterial()
  private shotShadow = overlay('#000', 0.7)
  /** 使い回す材質。対戦ごとに捨てない */
  private shared = new Set<unknown>()
  private particles = new Particles()
  private columns: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; life: number; full: number }[] = []
  private team = 0
  private camX = 0
  private camZ = 0
  private shake = 0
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
    for (const m of [this.shotMats[0], this.shotMats[1], this.coreMat, this.shotShadow]) this.shared.add(m)
    const c = look.palette
    this.look = look
    this.marks = { ally: color(c.ally), enemy: color(c.enemy), text: color(c.text), danger: color(c.danger), dust: color(c.ground[7]), ink: color(c.ground[0]) }
    this.renderer.setClearColor(this.marks.ink)
    this.shotMats[0].color.copy(this.marks.ally)
    this.shotMats[1].color.copy(this.marks.enemy)
    this.coreMat.color.copy(this.marks.text)
    this.shotShadow.color.copy(this.marks.ink)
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

  reset(b: Battle, team: number): void {
    this.scene.remove(this.particles.points)
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points)) return
      o.geometry.dispose()
      if (o instanceof THREE.InstancedMesh) o.dispose()
      if (!this.shared.has(o.material)) o.material.dispose()
    })
    this.garden?.dispose?.()
    this.scene.clear()
    this.shots.clear()
    this.columns = []
    this.units = []
    this.team = team
    this.shake = 0
    const R = this.data.rules.arenaRadius
    this.garden = this.look.garden(R)
    this.scene.add(this.garden.group, this.particles.points)
    this.particles.clear()
    this.sync(b)
    const c = this.focus(b, 1)
    this.camX = c.x
    this.camZ = c.z
  }

  /** 途中から出てきた個体の表示を作る */
  private sync(b: Battle): void {
    for (let i = this.units.length; i < b.units.length; i++) {
      const u = b.units[i]
      const v = new UnitView(this.scene, new Body(b.form(u), b.data.rules.relief.enter, this.look, this.marks), u.team === this.team ? this.marks.ally : this.marks.enemy, this.marks)
      v.landed = u.action.type !== 'enter'
      this.units.push(v)
    }
  }

  private focus(b: Battle, alpha: number): { x: number; z: number } {
    const s = b.lead(this.team)
    const t = b.units[s.targetId] ?? s
    const sx = lerp(s.px, s.x, alpha)
    const sz = lerp(s.pz, s.z, alpha)
    // 自分は必ず画面に入れる
    const mx = this.width / 2 - 120
    const mz = (this.height / 2 - 38) / this.sin
    return {
      x: clamp((sx + lerp(t.px, t.x, alpha)) / 2, sx - mx, sx + mx),
      z: clamp((sz + lerp(t.pz, t.z, alpha)) / 2, sz - mz, sz + mz),
    }
  }

  onEvents(b: Battle, events: SimEvent[]): void {
    this.sync(b)
    for (const e of events) {
      if (e.type === 'active') {
        const u = b.units[e.unit]
        const m = b.move(e.moveId)
        if (m.shape.type === 'shot') continue
        const v = this.units[e.unit]
        const pairs = shapePairs(m.shape, b.strikePose(u))
        v.swingPairs = pairs
        v.blade = m.kind !== 'big' && m.shape.type === 'arc'
        v.swingLife = v.swingFull = (m.active + (m.kind === 'big' ? 10 : 5)) / 60
        v.swing.mesh.material.color.copy(m.kind === 'big' ? this.marks.danger : u.team === this.team ? this.marks.ally : this.marks.enemy)
        if (m.kind === 'big') this.bigRelease(u, m, pairs)
      } else if (e.type === 'hit') {
        const big = b.move(e.moveId).kind === 'big'
        this.units[e.to].body.hit(big)
        const f = b.units[e.from]
        const y = this.units[e.to].body.top * 0.45
        this.particles.burst(e.x, y, e.z, e.x - f.x, e.z - f.z, big ? 26 : 9, big ? 190 : 120, big ? 5 : 3, this.marks.text)
        this.shake = Math.max(this.shake, big ? 6 : 1.6)
      } else if (e.type === 'dodge') {
        const u = b.units[e.unit]
        const wide = b.form(u).radius / 14
        this.particles.burst(u.x, 2, u.z, -(u.action.type === 'dodge' ? u.action.dx : 0), -(u.action.type === 'dodge' ? u.action.dz : 0), Math.round(7 * wide), 60 * Math.sqrt(wide), 3, this.marks.dust)
      } else if (e.type === 'evade' && e.just) {
        const u = b.units[e.unit]
        this.units[e.unit].justLife = JUST_TIME
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2
          const r = b.form(u).radius + 4
          this.particles.add(u.x + Math.cos(a) * r, 3, u.z + Math.sin(a) * r, Math.cos(a) * 70, 40, Math.sin(a) * 70, 0.34, 3, this.marks.text)
        }
      } else if (e.type === 'band') this.units[e.unit].bandGlow = 1
    }
  }

  private bigRelease(u: Unit, m: Move, pairs: Pairs): void {
    this.shake = Math.max(this.shake, 3)
    for (let i = 0; i < 22; i++) {
      const p = pairs[Math.floor(Math.random() * pairs.length)]
      const k = Math.random()
      this.particles.add(p[0] + (p[2] - p[0]) * k, 1, p[1] + (p[3] - p[1]) * k, 0, 50 + Math.random() * 70, 0, 0.3 + Math.random() * 0.25, 4, this.marks.dust, 240)
    }
    const s = m.shape
    let g: THREE.BufferGeometry | null = null
    const at = new THREE.Vector3()
    let rot = 0
    if (s.type === 'circle' && s.at === 'target') {
      g = new THREE.CylinderGeometry(s.radius * 0.55, s.radius * 0.55, 130, 16, 1, true)
      const a = u.action
      if (a.type === 'move') at.set(a.aimX, 65, a.aimZ)
    } else if (s.type === 'line') {
      const r = this.data.forms[u.formId].radius
      const from = r + 4
      const to = r + s.outer
      g = new THREE.BoxGeometry(to - from, 2, s.halfWidth * 1.3)
      const mid = (from + to) / 2
      // 地面すれすれに描き、危険色の範囲とずれて見えないようにする
      at.set(u.x + Math.cos(u.facing) * mid, 1.5, u.z + Math.sin(u.facing) * mid)
      rot = -u.facing
    }
    if (!g) return
    const mesh = new THREE.Mesh(g, overlay(this.marks.text, 0.9))
    mesh.position.copy(at)
    mesh.rotation.y = rot
    mesh.renderOrder = 12
    this.scene.add(mesh)
    this.columns.push({ mesh, life: 0.24, full: 0.24 })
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

  /** 体が別の体に隠れるとき、手前の体に穴を開けて見せる */
  private reveal(b: Battle, alpha: number, px: number, py: number): void {
    const at = b.units.map((u) => ({ u, x: lerp(u.px, u.x, alpha), z: lerp(u.pz, u.z, alpha), r: b.form(u).radius, top: this.units[u.id].body.top * this.cos }))
    for (const v of this.units) v.ringThrough.mesh.visible = false
    for (const front of at) {
      const { holes } = this.units[front.u.id].body
      holes.clear()
      // 同じくらいの大きさどうしは、隠れても半分までなので、そのまま重ねる
      for (const o of at) {
        if (o.u.hp <= 0 || front.r < o.r * 1.5 || o.z >= front.z) continue
        // 手前の体が画面の上へ届く高さより、奥の体の真ん中が低ければ、半分より多く隠れている
        const up = (front.z - o.z) * this.sin + o.top * 0.5
        if (Math.abs(front.x - o.x) > front.r * 0.95 || up > front.top * 0.4 + front.r * 0.9) continue
        this.units[o.u.id].ringThrough.mesh.visible = this.units[o.u.id].ring.mesh.visible
        holes.add(this.width / 2 + o.x - px, this.height / 2 - (o.z * this.sin - py) + o.top * 0.5, o.r * 1.25 + o.top * 0.3 + 3)
      }
    }
  }

  render(b: Battle, alpha: number, dt: number): void {
    this.time += dt
    this.sync(b)
    const self = b.lead(this.team)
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

    for (const u of b.units) this.updateUnit(b, u, self, alpha, dt)
    this.reveal(b, alpha, px, py)
    this.updateShots(b, alpha)
    for (const c of this.columns) {
      c.life -= dt
      const q = clamp(c.life / c.full, 0, 1)
      c.mesh.material.opacity = q > 0.5 ? 0.95 : 0.6
      if (c.mesh.geometry.type === 'CylinderGeometry') c.mesh.scale.set(0.3 + q * 0.7, 1, 0.3 + q * 0.7)
      else c.mesh.scale.set(1, 1, 0.2 + q * 0.8)
      if (c.life <= 0) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh.material.dispose() }
    }
    this.columns = this.columns.filter((c) => c.life > 0)
    this.garden.update?.({ time: this.time, dt, x: px, z: py / this.sin, width: this.width, height: this.height, units: this.units.map((v, i) => ({ x: v.body.group.position.x, z: v.body.group.position.z, r: b.form(b.units[i]).radius, up: b.units[i].hp > 0 })) })
    this.particles.update(dt)
    this.renderer.render(this.scene, this.camera)
  }

  private updateUnit(b: Battle, u: Unit, self: Unit, alpha: number, dt: number): void {
    const v = this.units[u.id]
    const form = b.form(u)
    const x = lerp(u.px, u.x, alpha)
    const z = lerp(u.pz, u.z, alpha)
    const alive = u.hp > 0
    const locked = self.targetId === u.id && alive
    const ours = u.team === this.team
    // 相手が何体もいるときは、狙っている1体だけ輪郭と足元の輪を太くして見分ける
    const other = !ours && !locked && b.enemies(self).length > 1
    const picked = locked && b.enemies(self).length > 1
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
    v.body.update(u, (id) => b.move(id), alpha, dt, ours ? this.marks.ally : this.marks.enemy, picked ? 2.2 + size * 0.6 : locked ? 1.6 + size * 0.5 : 1.25, locked, v.energy)

    // 足元の輪:手前を中心に、気力の分だけ左右へ伸びる。減っても手前に残るので体に隠れない
    const r0 = form.radius + 3
    const r1 = r0 + (other ? 2 : picked ? 4 : 3)
    const half = FULL * clamp(v.energy, 0, 1)
    const wob = u.engaged ? 0 : 1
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
    v.ringFull.set(arcPairs(x, z, r0, r1, Math.PI / 2 - FULL, Math.PI / 2 + FULL, 60))
    v.ring.set(fill)
    v.ringThrough.set(fill)
    v.ring.mesh.material.opacity = wob ? 0.55 + 0.25 * Math.sin(this.time * 9) : 1
    v.ring.mesh.visible = alive && half > 0.02
    v.ringBack.mesh.visible = alive
    v.ringFull.mesh.visible = alive

    // 地面の線:自分とロック中の相手だけ。今の距離帯を強調する
    const show = alive && b.target(u) !== null && (u === self || locked)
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

    // 危険色:大技の予備動作から、当たり終わるまで
    const a = u.action
    const m = a.type === 'move' ? b.move(a.moveId) : null
    const warn = a.type === 'move' && m!.kind === 'big' && a.t <= m!.windup + m!.active
    v.danger.mesh.visible = v.dangerFill.mesh.visible = v.dangerEdge.line.visible = warn
    if (warn && a.type === 'move' && m) {
      const pairs = shapePairs(m.shape, b.strikePose(u))
      v.danger.set(pairs)
      // 当たる少し前に満ちる。満ちた瞬間に回避を押せば、見切りが間に合う
      const fill = a.t / Math.max(1, m.windup - b.data.rules.dodge.just.ticks)
      v.dangerFill.set(pairs, 0, clamp(fill, 0.02, 1))
      v.dangerEdge.set(pairs)
      const [base0, fill0, base1, fill1] = ours ? DANGER_OWN : DANGER_FOE
      v.danger.mesh.material.opacity = a.aimed ? base1 : base0
      v.dangerFill.mesh.material.opacity = a.aimed ? fill1 : fill0
      v.dangerEdge.line.material.color.copy(fill >= 1 && a.t <= m.windup && !ours ? this.marks.text : this.marks.danger)
    }

    v.justLife = Math.max(0, v.justLife - dt)
    v.just.mesh.visible = v.justLife > 0
    if (v.just.mesh.visible) {
      const q = 1 - v.justLife / JUST_TIME
      const r = form.radius + 6 + 20 * (1 - (1 - q) ** 2)
      v.just.set(arcPairs(x, z, r, r + 4 * (1 - q) + 1, 0, Math.PI * 2, 48))
      v.just.mesh.material.opacity = q < 0.5 ? 1 : 0.55
    }

    v.swingLife -= dt
    v.swing.mesh.visible = v.swingLife > 0
    if (v.swingLife > 0) {
      const thin = ours && v.swing.mesh.material.color.equals(this.marks.danger) ? 0.5 : 1
      const q = v.swingLife / v.swingFull
      v.swing.mesh.material.opacity = (q > 0.5 ? 0.75 : 0.45) * thin
      // 弧は、外側の縁で届く所を示し、中ほどを厚くして刃に見せる。
      // どの形も、初めは当たる所の全部を見せ、弧は振り始めた側から、ほかは根元から消して、勢いの向きを出す
      v.swing.set(v.swingPairs, v.blade ? (k) => 1 - clamp(q * 2 - (1 - k), 0, 1) * (0.1 + 0.3 * Math.sin(k * Math.PI)) : clamp(1 - q * 1.5, 0, 1))
    }
  }

  private updateShots(b: Battle, alpha: number): void {
    const seen = new Set<number>()
    for (const s of b.shots) {
      seen.add(s.id)
      let g = this.shots.get(s.id)
      const m = b.move(s.moveId)
      const r = m.shape.type === 'shot' ? m.shape.radius : 4
      const mat = this.shotMats[s.team === this.team ? 0 : 1]
      if (!g) {
        g = new THREE.Group()
        // 速い技ほど細長く描く。幅は当たる幅と同じ
        const long = m.shape.type === 'shot' ? clamp(m.shape.speed / 110, 1, 3.4) : 1
        const shell = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat)
        const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 8, 6), this.coreMat)
        shell.scale.x = core.scale.x = long
        shell.position.y = core.position.y = 11
        core.position.y += 3
        core.position.z += 2
        const sh = new THREE.Mesh(new THREE.CircleGeometry(r, 12), this.shotShadow)
        sh.rotation.x = -Math.PI / 2
        sh.scale.x = long
        sh.renderOrder = 10
        g.add(shell, core, sh)
        g.rotation.y = -Math.atan2(s.dz, s.dx)
        this.scene.add(g)
        this.shots.set(s.id, g)
      }
      g.position.set(lerp(s.px, s.x, alpha), 0, lerp(s.pz, s.z, alpha))
      if (Math.random() < 0.5) this.particles.add(g.position.x, 11, g.position.z, 0, 0, 0, 0.16, r * 0.7, mat.color)
    }
    for (const [id, g] of this.shots) {
      if (seen.has(id)) continue
      this.scene.remove(g)
      for (const c of g.children) (c as THREE.Mesh).geometry.dispose()
      this.shots.delete(id)
    }
  }
}
