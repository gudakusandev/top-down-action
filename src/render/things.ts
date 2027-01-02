import * as THREE from 'three'
import { type Battle, LAND } from '../sim/battle.ts'
import type { SimEvent, Thing, ThingSpec } from '../sim/types.ts'
import { clamp } from '../sim/math.ts'
import { Kit } from './figure.ts'
import { CastShadow, Holes, Outline, type Skin, around, color, overlay } from './materials.ts'
import type { Particles } from './particles.ts'
import { type Pairs, arcPairs } from './strip.ts'
import type { Look, Marks } from './look/look.ts'
import { type Mood, type ThingFigure, lampThing, tonesOf } from './look/things.ts'

/** 砕けた欠片が落ちきるまでと、時間切れで消えるまで(秒) */
const SHATTER = 0.36
const WITHER = 0.18
/** 残りがこのティック数を切ったら、消えそうに見せる。短い物は、全体のこの割合から */
const LAST = 60
const LAST_SHARE = 0.35
/** 持ち主の線の太さ。足元の輪(3)の半分より細くする */
const RIM = 1.3
const TAU = Math.PI * 2

/** 足元の形。丸か、両端の丸い棒。r0 から r1 までを塗る */
const base = (half: number, r0: number, r1: number): Pairs => {
  const out = [...arcPairs(half, 0, r0, r1, -TAU / 4, TAU / 4, 16), ...arcPairs(-half, 0, r0, r1, TAU / 4, (TAU * 3) / 4, 16)]
  return [...out, out[0]]
}
/** 途切れた輪 */
const dashes = (r0: number, r1: number): Pairs[] => {
  const n = Math.round((r1 * TAU) / 9)
  return Array.from({ length: n }, (_, i) => arcPairs(0, 0, r0, r1, (i / n) * TAU, ((i + 0.55) / n) * TAU, 3))
}
/** 動かない帯 */
function ribbon(parts: Pairs[]): THREE.BufferGeometry {
  const pos = parts.flatMap((p) => p.slice(1).flatMap(([ix, iz, ox, oz], i) => {
    const [jx, jz, px, pz] = p[i]
    return [jx, 0, jz, px, 0, pz, ix, 0, iz, px, 0, pz, ox, 0, oz, ix, 0, iz]
  }))
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
}

/** 足元のふちに並べた点と、外向き */
function edge(spec: ThingSpec, angle: number, n: number): [x: number, z: number, dx: number, dz: number][] {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * TAU
    const [u, v] = [Math.cos(a), Math.sin(a)]
    // 長い壁では、長い向きへ等しく散らす
    const [x, z] = [u * spec.radius + (spec.halfLength ?? 0) * Math.asin(u) * (4 / TAU), v * spec.radius]
    return [x * c - z * s, x * s + z * c, u * c - v * s, u * s + v * c]
  })
}

/** 場に残る物1つぶんの表示 */
class ThingView {
  root = new THREE.Group()
  /** 立体の側だけを縮める入れ物。足元の線は、消える時まで元の大きさで残し、まだ効いていることを示す */
  private shell = new THREE.Group()
  private figure: ThingFigure
  private skins: Skin[]
  private outline: Outline
  private shadow: CastShadow
  private ground: THREE.MeshBasicMaterial
  private line: THREE.MeshBasicMaterial
  /** 狙う向きの印。撃たない物には無い */
  private needle: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null
  /** 落ちる影と、足元の丸の濃さ */
  private cast: number
  private pool: number
  private marks: Marks
  private spec: ThingSpec
  private mood: Mood
  /** 後ろや中に隠れた体を見せるために、透かす場所。低い物は何も隠さないので、使わない */
  holes = new Holes()
  /** 壁の長い向き */
  angle: number
  private hp: number
  private flash = 0
  /** 壊れて飛び散る部品の速さ */
  private bits: { part: THREE.Object3D; v: THREE.Vector3; spin: number }[] = []
  /** 消え始めてからの秒数。まだ場にあれば -1 */
  private gone = -1

  constructor(look: Look, marks: Marks, w: Thing, spec: ThingSpec, tone: THREE.Color) {
    this.marks = marks
    this.spec = spec
    this.angle = w.angle
    this.hp = w.hp
    this.mood = { time: w.id * 1.7, age: w.t / 60, aim: w.angle, charge: 0, kick: 0, worn: 0, stir: 0 }
    const { max, cast, contact } = look.shadow
    this.cast = cast
    // 輪郭は暗い色にする。体の輪郭は敵味方の色なので、体と物を見分けられる
    this.outline = new Outline(this.holes, marks.ink)
    this.outline.set(marks.ink, 1.1, false)
    this.shadow = new CastShadow(marks.ink, cast, max)
    const inner = new THREE.Group()
    this.shell.add(inner)
    const kit = new Kit(inner, (ramp) => look.skin(ramp, this.holes), ...tonesOf(look.palette, w.kind), marks.ink, this.outline, this.shadow)
    this.figure = lampThing(look.palette, w.kind, spec, kit)
    this.skins = kit.skins

    const half = spec.halfLength ?? 0
    const [r, r1] = [spec.radius, spec.radius + RIM]
    const { low } = this.figure
    const mark = (parts: Pairs[], m: THREE.MeshBasicMaterial, order: number): THREE.MeshBasicMaterial => {
      const mesh = new THREE.Mesh(ribbon(parts), m)
      mesh.renderOrder = order
      this.root.add(mesh)
      // 低い物の線は葉の下に敷く。葉は不透明の組で描くので、線も同じ組に入れる
      return low ? Object.assign(m, { transparent: false, blending: THREE.CustomBlending }) : m
    }
    // 光る物だけは、足元を暗くせず、照らす
    this.pool = spec.lure ? 0.25 : contact
    this.ground = mark([base(half, 0, r)], overlay(spec.lure ? marks.text : marks.ink, this.pool), low ? -4.2 : 1.2)
    // 通れない物は続いた線、通れる物は途切れた線にして、線だけでも分かるようにする
    this.line = mark(spec.solid ? [base(half, r, r1)] : dashes(r, r1), around(overlay(tone)), low ? -4.05 : 1.51)
    if (spec.shoots) {
      this.needle = new THREE.Mesh(ribbon([[[0, -2.2, 0, 2.2], [1, 0, 1, 0]]]), around(overlay(tone)))
      this.needle.renderOrder = 3
      this.root.add(this.needle)
    }
    this.root.add(this.shell)
    // 長い壁だけ、置いた向きに合わせる。丸い物は、いつも同じ側を見せる
    this.root.rotation.y = half ? -w.angle : 0
    this.root.position.set(w.x, 0, w.z)
  }

  get low(): boolean { return this.figure.low === true }

  /** 撃った */
  kick(): void { this.mood.kick = 1 }

  /** 場にある間。stirred: 足を取られた相手が、中を動いている */
  live(w: Thing, stirred: boolean, dt: number): void {
    const { mood: m, spec } = this
    m.stir = clamp(m.stir + (stirred ? dt * 8 : -dt * 4), 0, 1)
    m.aim = w.angle
    m.kick = Math.max(0, m.kick - dt * 5)
    if (w.hp < this.hp) this.flash = 0.1
    this.hp = w.hp
    const gun = spec.shoots
    if (gun && this.needle) {
      const next = Math.max(0, Math.ceil((w.t - gun.first) / gun.every))
      const left = gun.first + next * gun.every - w.t
      const done = next >= gun.times
      m.charge = done || w.wait > 0 ? 0 : 1 - left / (next ? gun.every : gun.first)
      m.worn = clamp(m.worn + (done ? dt * 3 : -dt * 3), 0, 1)
      // 狙っている間は細く伸び、向きが固まったら、太く濃くする
      const fixed = m.charge > 0 && left < gun.lock
      this.needle.visible = m.charge > 0
      this.needle.rotation.y = -w.angle
      this.needle.position.set(Math.cos(w.angle) * (spec.radius + 4), 0, Math.sin(w.angle) * (spec.radius + 4))
      this.needle.scale.set(fixed ? 26 : 8 + m.charge * 14, 1, fixed ? 1.5 : 1)
      this.needle.material.opacity = fixed ? 1 : 0.5
    }
    const last = clamp((w.life - w.t) / Math.min(LAST, spec.life * LAST_SHARE), 0, 1)
    this.draw(dt, (1 - last) * 0.5, 1)
    this.shell.scale.setScalar(0.7 + 0.3 * last)
  }

  /** 砕く。部品を外へ飛ばし、そのあとは leave に任せる。低い物は飛ばさず、その場で広げて散らす */
  shatter(): void {
    const { parts, low } = this.figure
    this.bits = parts.map((part, i) => {
      const { x, z } = part.position
      const a = Math.hypot(x, z) > 1 ? Math.atan2(z, x) : i * 2.4
      const v = low ? 12 : 55
      return { part, v: new THREE.Vector3(Math.cos(a) * v, low ? 0 : 90 + (i % 3) * 20, Math.sin(a) * v), spin: i % 2 ? 7 : -7 }
    })
  }

  /** 場から消えた後。消え終わったら true */
  leave(dt: number): boolean {
    this.gone = Math.max(0, this.gone) + dt
    const broken = this.bits.length > 0
    const q = clamp(this.gone / (broken ? SHATTER : WITHER), 0, 1)
    if (this.needle) this.needle.visible = false
    const { low } = this.figure
    for (const { part, v, spin } of this.bits) {
      if (!low) v.y -= 420 * dt
      part.position.addScaledVector(v, dt)
      // 倒す向きに回すと、平たい葉や花びらが棒に見える
      part.rotation.y += spin * dt
      part.scale.multiplyScalar(1 + dt * (low ? 1 : -2))
    }
    this.draw(broken ? 0 : dt, broken ? q * q : 0.5 + q * 0.5, 1 - q)
    if (!broken) this.shell.scale.setScalar(0.7 * (1 - q * 0.6))
    return q >= 1
  }

  /** fade: 立体の薄さ / mark: 足元の線と影の濃さ */
  private draw(dt: number, fade: number, mark: number): void {
    this.mood.time += dt
    this.mood.age += dt
    if (!this.bits.length) this.figure.pose(this.mood)
    this.flash = Math.max(0, this.flash - dt)
    this.shell.position.x = this.flash > 0 ? Math.sin(this.mood.time * 90) * 1.2 : 0
    for (const s of this.skins) { s.fade = fade; s.tint(this.marks.text, this.flash > 0 ? 0.35 : 0) }
    this.outline.uniforms.fade.value = fade
    this.shadow.uniforms.opacity.value = this.cast * (1 - fade)
    this.ground.opacity = this.pool * mark
    this.line.opacity = mark
  }

  dispose(): void {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose() } })
  }
}

/** 場に残る物(岩、いばら、茂み、つる、花、おとり)の表示 */
export class Things {
  private seen = new Map<number, ThingView>()
  /** 場から消えて、消える動きの途中の物 */
  private leaving: ThingView[] = []
  private scene: THREE.Object3D
  private look: Look
  private marks: Marks
  private particles: Particles
  constructor(scene: THREE.Object3D, look: Look, marks: Marks, particles: Particles) { this.scene = scene; this.look = look; this.marks = marks; this.particles = particles }

  /** 置かれた、壊れた、撃った、弾を止めた、の知らせ。View が受け取った順に渡す */
  event(b: Battle, e: SimEvent): void {
    if (e.type === 'place') this.dust(b.data.things[e.kind], b.things.find((w) => w.id === e.id)?.angle ?? 0, e.x, e.z)
    else if (e.type === 'break') {
      // 戦場の外へ落ちた岩は、置かれないまま壊れる。その時は欠片だけを出す
      const v = this.seen.get(e.id)
      this.crumble(e.kind, b.data.things[e.kind], v?.angle ?? 0, e.x, e.z)
      if (!v) return
      v.shatter()
      this.seen.delete(e.id)
      this.leaving.push(v)
    } else if (e.type === 'shoot') {
      this.seen.get(e.id)?.kick()
      const a = b.things.find((w) => w.id === e.id)?.angle ?? 0
      this.particles.burst(e.x + Math.cos(a) * 8, 13, e.z + Math.sin(a) * 8, Math.cos(a), Math.sin(a), 5, 80, 3, this.marks.text)
    } else if (e.type === 'block') this.particles.burst(e.x, 11, e.z, 0, -1, 6, 70, 3, this.marks.text)
  }

  /** team: 自分の側。だれが置いた物かを、足元の線の色で分ける */
  update(b: Battle, team: number, dt: number): void {
    const now = new Set<number>()
    for (const w of b.things) {
      // 地形は、庭の絵の側で描いている
      if (w.team === LAND) continue
      now.add(w.id)
      let v = this.seen.get(w.id)
      if (!v) {
        v = new ThingView(this.look, this.marks, w, b.spec(w), w.team === team ? this.marks.ally : this.marks.enemy)
        this.seen.set(w.id, v)
        this.scene.add(v.root)
      }
      const caught = b.spec(w).slow === undefined ? undefined : b.units.find((u) => u.hp > 0 && u.team !== w.team && Math.hypot(u.vx, u.vz) > 10 && Math.hypot(u.x - w.x, u.z - w.z) < b.spec(w).radius)
      v.live(w, caught !== undefined, dt)
      // 体の下に隠れる物なので、葉をふちの外まで散らして、足を取られていることを知らせる
      if (caught && dt > 0 && Math.random() < dt * 14) {
        const a = Math.random() * TAU
        const r = b.form(caught).radius
        this.particles.add(caught.x + Math.cos(a) * r, 5, caught.z + Math.sin(a) * r, Math.cos(a) * 65, 75, Math.sin(a) * 65, 0.45, 5, this.chips(w.kind)[1], 240)
      }
    }
    for (const [id, v] of this.seen) if (!now.has(id)) { this.seen.delete(id); this.leaving.push(v) }
    this.leaving = this.leaving.filter((v) => {
      if (!v.leave(dt)) return true
      this.scene.remove(v.root)
      v.dispose()
      return false
    })
  }

  /** 体を隠す高い物の、透かす場所。低い物と、まだ描いていない物には無い */
  holes(id: number): Holes | undefined { const v = this.seen.get(id); return v?.low ? undefined : v?.holes }

  /** 置いた時の土ぼこり。足元のふちから、外へ */
  private dust(spec: ThingSpec, angle: number, x: number, z: number): void {
    for (const [px, pz, dx, dz] of edge(spec, angle, Math.round((spec.radius + (spec.halfLength ?? 0)) / 3))) {
      this.particles.add(x + px, 2, z + pz, dx * 45, 22, dz * 45, 0.3, 3, this.marks.dust, 110)
    }
  }

  /** 砕けた欠片 */
  private crumble(kind: string, spec: ThingSpec, angle: number, x: number, z: number): void {
    const tones = this.chips(kind)
    edge(spec, angle, 10 + Math.round((spec.radius + (spec.halfLength ?? 0)) / 3)).forEach(([px, pz, dx, dz], i) => {
      const v = 50 + Math.random() * 60
      this.particles.add(x + px * 0.6, 6 + Math.random() * 8, z + pz * 0.6, dx * v, 40 + Math.random() * 60, dz * v, 0.3 + Math.random() * 0.25, 4, tones[i % 3], 260)
    })
  }

  /** 欠片の色。その物の色から取る */
  private chips(kind: string): THREE.Color[] {
    const [main, sub] = tonesOf(this.look.palette, kind)
    return [main[2], main[3], sub[3]].map(color)
  }
}
