import * as THREE from 'three'
import type { Form } from '../../../sim/types.ts'
import type { Figure, Kit, Sway } from '../../figure.ts'
import { CastShadow, Outline, soften } from '../../materials.ts'
import type { Palette, Species } from '../look.ts'
import { type Clod, type V3, carve, coat, egg, join, lump, mold, petal, pillar, plane, pressed, put, rope, twin } from './sculpt.ts'

/** 遅れて付いてくる揺れ。ばねでつないだ重りとして動かす */
class Lag {
  at = 0
  private speed = 0
  private stiff: number
  private drag: number
  constructor(stiff: number, drag: number) { this.stiff = stiff; this.drag = drag }
  to(goal: number, dt: number): number {
    const t = Math.min(dt, 1 / 30)
    this.speed += ((goal - this.at) * this.stiff - this.speed * this.drag) * t
    this.at += this.speed * t
    return this.at
  }
}
/** 体の向きが変わった速さ。葉や羽を、回った向きと反対へ取り残す */
class Turn {
  private last: number | null = null
  of(root: THREE.Object3D, dt: number): number {
    const now = root.rotation.y
    let d = this.last === null ? 0 : now - this.last
    this.last = now
    d = Math.atan2(Math.sin(d), Math.cos(d))
    return Math.max(-1, Math.min(1, (d / Math.max(dt, 1 / 120)) * 0.09))
  }
}

/**
 * 目。頭の中心 from から、上へ up、横へ side だけ向いた先の、粘土の表面に置く。
 * 見下ろす目線なので、高く、横へ寄せて付ける。そうすると、斜め後ろを向いても片目が残る。
 */
function eyes(c: Clod, from: V3, up: number, side: number, r: number): { eyes: THREE.BufferGeometry; glint: THREE.BufferGeometry } {
  const d = [Math.cos(up) * Math.cos(side), Math.sin(up), Math.cos(up) * Math.sin(side)]
  let t = 0
  while (c(from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t) < 0) t += 0.1
  const [x, y, z] = from.map((v, i) => v + d[i] * (t - r * 0.3))
  const pair = (size: number): THREE.BufferGeometry => lump([-1, 1].map((k) => new THREE.SphereGeometry(size, 8, 8).translate(x, y, z * k)))
  const glint = pair(r * 0.28)
  // 光の粒は、くぼみの影を受けない
  glint.setAttribute('shade', new THREE.BufferAttribute(new Float32Array(glint.getAttribute('position').count), 1))
  return { eyes: pair(r), glint }
}

/** 三日月。+x が開いた側。輪にしないのは、足元の輪や目と見間違えないため */
function crescent(R: number, thick: number, tip: number): Clod {
  const at = (a: number, d: number): V3 => [-Math.cos(a) * R, Math.sin(a) * R * d, 0]
  return join(0.3, ...[-1, 1].map((d) => rope([0, 0.7, 1.4, 2.1].map((a) => at(a, d)), thick, tip)))
}

const noLine = { line: false, cast: false }

type Mesh = Record<string, THREE.BufferGeometry>
type Ramp = readonly string[]
interface Model { build(): Mesh; stand(k: Kit, m: Mesh, main: Ramp, sub: Ramp): Figure }
/** 同じ5色のまま、1段暗く、または明るく見せる。重なった部品を、線に頼らず見分けるため */
const deeper = ([a, b, c, d]: Ramp): string[] => [a, a, b, c, d]
const brighter = ([, b, c, d, e]: Ramp): string[] => [b, c, d, e, e]

/** 目。足元の輪が体に透けて重なっても隠れないよう、地面の印より後に描く */
function addEyes(k: Kit, m: Mesh): void {
  k.ink.transparent = true
  k.add(m.eyes, k.ink, [0, 0, 0], noLine).renderOrder = 15
}
/** 目に映る月の粒。体が回っても、いつも月のある左上に置く。返すのは、毎回の置き直し */
function addGlint(k: Kit, m: Mesh, main: Ramp, r: number): () => void {
  const skin = k.skin(main)
  skin.transparent = true
  const glint = k.add(m.glint, skin, [0, 0, 0], noLine)
  glint.renderOrder = 15
  return () => {
    const [c, s] = [Math.cos(k.root.rotation.y) * r, Math.sin(k.root.rotation.y) * r]
    glint.position.set(-0.3 * c - 0.34 * s, 0.82 * r, -0.3 * s + 0.34 * c)
  }
}

/** 近距離:草の体。ずんぐりした胴に、背から尾までかぶさる1枚の葉。額とこぶしは石 */
const near: Model = {
  build() {
    const floor = plane([0, -1, 0], 0)
    const body = carve(2, pressed(join(6, egg([-1.5, 9, 0], [12.5, 10, 13]), egg([4, 14, 0], [9, 9, 10.4])), 0.5, 4), floor)
    // 角の根元は太くして体に沈め、額から生えて見えるようにする
    const horns = twin(rope([[-2.5, 15, 5], [-5, 23, 8], [-3.5, 32, 9.5]], 6.2, 1.5))
    const all = join(2, body, horns)
    const fist = carve(1.6, egg([0, 0, 0], [6.4, 5.8, 6.2]), plane([1, 0.3, 0.2], 4.9), plane([-0.2, 1, 0.3], 4.6), plane([0, 0.4, 1], 5), plane([0, 0.4, -1], 5), plane([-1, 0.2, 0], 5))
    return {
      body: mold(body, [-16, 0, -15], [15, 25, 15], 2, all, 5),
      horns: mold(horns, [-12, 9, -15], [6, 35, 15], 1.95, all, 3),
      leaf: petal(20, (t) => 8.5 * Math.sin(Math.PI * t ** 0.75) ** 0.8, 1.6, (t) => 6 * Math.sin(Math.PI * t * 0.85) - 7 * t * t),
      fist: mold(fist, [-7, -7, -7], [7, 7, 7], 1.9).translate(2, -1.5, 0),
      ...eyes(body, [3, 13, 0], 0.62, 0.72, 2.9),
    }
  },
  stand(k, m, main) {
    k.add(m.body, k.main, [0, 0, 0])
    k.add(m.horns, k.sub, [0, 0, 0])
    addEyes(k, m)
    const look = addGlint(k, m, main, 2.9)
    const leaf = k.joint([-3, 19.5, 0])
    k.add(m.leaf, k.skin(deeper(main)), [0, 0, 0], { parent: leaf })
    const parts = [-1, 1].map((d) => k.add(m.fist, k.sub, [8, 8, 12.5 * d]))
    const [lift, side, turn] = [new Lag(190, 9), new Lag(150, 8), new Turn()]
    return {
      height: 25, parts,
      sway(s: Sway) {
        look()
        leaf.rotation.z = -lift.to(0.16 * s.speed * (1 + 0.5 * Math.sin(s.time * 17)) + s.hop * 0.02 + s.swing * 0.3 - s.stretch * 0.9 + Math.sin(s.time * 2.1) * 0.05, s.dt)
        leaf.rotation.y = side.to(-turn.of(k.root, s.dt) + Math.sin(s.time * 1.6) * 0.06, s.dt)
      },
    }
  },
}

/** 遠距離:月の体。細い胴の上に、三日月が浮かぶ。背に蛾の羽、前に繭の玉 */
const far: Model = {
  build() {
    const floor = plane([0, -1, 0], 0)
    const trunk = carve(1.5, join(5, egg([0, 4.5, 0], [9.5, 6, 9.5]), rope([[0, 6, 0], [-0.5, 16, 0], [1, 26, 0]], 7.4, 5), egg([2, 26.5, 0], [7.8, 7.2, 8])), floor)
    const wing = (length: number, width: number, out: number, droop: number): THREE.BufferGeometry[] => [-1, 1].map((d) =>
      petal(length, (t) => width * Math.sin(Math.PI * (0.05 + 0.95 * t) ** 1.3) ** 0.7, 1.3, (t) => 2.5 * Math.sin(Math.PI * t)).applyMatrix4(
        new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(d * 0.25, d * out, droop, 'YZX')).setPosition(-3, 0, 3 * d)))
    return {
      body: mold(trunk, [-12, 0, -12], [12, 36, 12], 1.7, trunk, 4),
      wings: lump([...wing(23, 6.6, 1.05, 0.35), ...wing(18, 5.6, 0.45, 0.75)]),
      crescent: mold(crescent(6, 2.7, 0.9), [-10, -10, -4], [8, 10, 4], 1.3).rotateZ(0.7),
      orb: mold(pressed(egg([0, 0, 0], [5, 5, 5]), 0.4, 2), [-6, -6, -6], [6, 6, 6], 1.4),
      ...eyes(trunk, [2, 26.5, 0], 0.5, 0.78, 2.6),
    }
  },
  stand(k, m, main) {
    k.add(m.body, k.main, [0, 0, 0])
    addEyes(k, m)
    const look = addGlint(k, m, main, 2.6)
    const back = k.joint([0, 21, 0])
    k.add(m.wings, k.sub, [0, 0, 0], { parent: back })
    // 三日月は、体がどこを向いても正面を見せる。横を向いたときに、線や耳に見えないように
    const sky = k.joint([0, 0, 0])
    const moon = k.add(m.crescent, k.skin(brighter(main)), [0, 42, -9], { parent: sky, cast: false, rot: [-0.96, 0, 0] })
    const hand = k.joint([13, 24, 0])
    const orb = k.add(m.orb, k.sub, [0, 0, 0], { parent: hand })
    const [lift, side, turn, bob] = [new Lag(120, 8), new Lag(110, 7), new Turn(), new Lag(60, 6)]
    return {
      height: 40, parts: [hand],
      sway(s: Sway) {
        look()
        const flap = Math.sin(s.time * 2.3) * 0.05
        back.rotation.z = -lift.to(0.22 * s.speed + s.hop * 0.02 - s.swing * 0.25 - s.stretch * 1.1 + flap, s.dt)
        back.rotation.y = side.to(-turn.of(k.root, s.dt) * 0.8, s.dt)
        // ふだんの玉は胸の前に下げ、大技で膨らむときは頭の上へ掲げる。どちらも顔を隠さないため
        const up = Math.min(1, Math.max(0, (hand.scale.x - 1.35) / 0.4))
        orb.position.set(-1, -7 + 16 * up, 0)
        sky.rotation.y = -k.root.rotation.y
        const float = bob.to(Math.sin(s.time * 1.7) * 0.8 - s.hop * 0.15 - s.speed * 1.5 - s.stretch * 8, s.dt)
        moon.position.y = 42 + float
        moon.rotation.z = float * 0.05
      },
    }
  },
}

/** 小型:虫の体。まん丸の体に、先に月の玉が付いた2本の触角。尾は三日月の鎌 */
const small: Model = {
  build() {
    const floor = plane([0, -1, 0], 0)
    const body = carve(1, join(2.5, egg([-0.8, 5.8, 0], [7, 6.4, 6.8]), egg([1.5, 7.2, 0], [5.4, 5.4, 6])), floor)
    return {
      body: mold(body, [-9, 0, -8], [8, 13.5, 8], 1.7, body, 2),
      stalks: mold(twin(rope([[0, 0, 2], [-2, 5, 4.2], [-0.6, 9.5, 5.2]], 1.4, 1.1)), [-5, -2, -8], [4, 12, 8], 1.35),
      knobs: lump([-1, 1].map((d) => mold(egg([-0.2, 10.4, 5.6 * d], [2.4, 2.4, 2.4]), [-3, 7, 5.6 * d - 3], [3, 14, 5.6 * d + 3], 1.5))),
      tail: mold(crescent(4.2, 2.3, 0.7), [-8, -7, -3], [6, 7, 3], 1.3).rotateX(-Math.PI / 2).translate(4, 0, 0),
      eyes: eyes(body, [0.5, 6.4, 0], 0.5, 0.66, 1.7).eyes,
    }
  },
  stand(k, m) {
    k.add(m.body, k.main, [0, 0, 0])
    addEyes(k, m)
    const head = k.joint([0, 10.6, 0])
    k.add(m.stalks, k.main, [0, 0, 0], { parent: head })
    k.add(m.knobs, k.sub, [0, 0, 0], { parent: head })
    const tail = k.add(m.tail, k.sub, [-7.5, 5, 0])
    const [lean, side, turn] = [new Lag(260, 9), new Lag(220, 9), new Turn()]
    return {
      height: 15, parts: [tail],
      sway(s: Sway) {
        head.rotation.z = lean.to(0.4 * s.speed + s.hop * 0.03 - s.swing * 0.4 - s.stretch * 1.2 + Math.sin(s.time * 3.1) * 0.08, s.dt)
        head.rotation.y = side.to(-turn.of(k.root, s.dt) * 0.8, s.dt)
        // 鎌の2つの先を、いつも体の外へ向ける
        tail.rotation.y = -Math.atan2(tail.position.z, tail.position.x)
      },
    }
  },
}

const AHEAD = new THREE.Vector3(1, 0, 0)
/** 腕の形の長さと、肩の側の太さ */
const ARM = 30
const SHOULDER = 13

/** 巨大:石の体。岩を積んだ背と、2本の角。背に苔がたまり、大きな葉がのびる。太い腕の先は、丸い岩のこぶし */
const huge: Model = {
  build() {
    const floor = plane([0, -1, 0], 0)
    const shell = carve(3, egg([-5, 15, 0], [40, 33, 38]), floor, plane([0.35, 1, 0.1], 35), plane([-0.75, 0.8, 0.5], 35), plane([-0.6, 0.8, -0.7], 34), plane([0.45, 0.7, 0.85], 33), plane([0.45, 0.75, -0.8], 34), plane([-0.15, 0.25, 1], 36), plane([-0.2, 0.25, -1], 36), plane([-1, 0.25, 0.1], 39))
    // 背から突き出す岩。高さと傾きを変えて、山の稜線にする
    const spire = (x: number, z: number, h: number, r: number, tilt: V3): Clod => put(carve(2.2, pillar(-20, h, r, r * 0.42, 3, 5, tilt[1]), plane([-0.5, 1, 0.3], h * 0.86)), [x, 28, z], tilt)
    const peaks = join(2, spire(-8, 0, 29, 17, [0, 0.4, 0.22]), spire(-24, 19, 19, 13, [0.3, 1.2, 0.4]), spire(-24, -19, 21, 13, [-0.3, 2, 0.4]))
    // 顔は、足元の輪の線より高い所に置く
    const head = carve(3, join(6, egg([26, 26, 0], [18, 15, 17]), egg([36, 20, 0], [11, 9, 13])), plane([1, 0.1, 0.75], 45), plane([1, 0.1, -0.75], 45))
    const horns = twin(rope([[15, 33, 13], [10, 46, 26], [20, 59, 32]], 9, 2.4))
    const body = join(5, shell, peaks, head)
    const moss = coat(body, 2.4, pressed(join(6, egg([-20, 50, -2], [22, 21, 26]), egg([-36, 20, 20], [14, 18, 16])), 3, 3.4))
    const all = join(2, body, moss, horns)
    const paw = carve(2.5, join(5, egg([1, 1, 0], [13, 10.5, 13]), egg([11, -2, -8], [6, 6, 5]), egg([13, -2, 0], [6, 6.5, 5]), egg([11, -2, 8], [6, 6, 5])), plane([0, -1, 0], 8.5), plane([-0.4, 1, 0], 9), plane([1, 0.9, 0], 13))
    return {
      body: mold(body, [-48, 0, -42], [52, 62, 42], 3.8, all, 8),
      horns: mold(horns, [-4, 20, -44], [32, 66, 44], 3.9, all, 5),
      moss: mold(moss, [-52, 0, -42], [10, 64, 42], 3.5, all, 6),
      leaves: lump([[0.55, 32, 11, 4], [-0.7, 27, 10, -4]].map(([turn, l, w, z]) => petal(l, (t) => w * Math.sin(Math.PI * t ** 0.8) ** 0.8, 2.6, (t) => 15 * Math.sin(Math.PI * t * 0.8) - 6 * t).rotateY(turn).translate(0, 0, z))),
      paw: mold(paw, [-14, -9, -16], [21, 13, 16], 3.4),
      arm: mold(pressed(rope([[0, 0, 0], [ARM, 0, 0]], SHOULDER, 6.5), 0.8, 4), [-14, -14, -14], [ARM + 10, 14, 14], 4.8),
      ...eyes(body, [26, 26, 0], 0.5, 0.76, 4.6),
    }
  },
  stand(k, m, main) {
    k.add(m.body, k.main, [0, 0, 0])
    k.add(m.moss, k.sub, [0, 0, 0])
    addEyes(k, m)
    const look = addGlint(k, m, main, 4.6)
    const fern = k.joint([-18, 49, 0])
    k.add(m.leaves, k.sub, [0, 0, 0], { parent: fern })
    const shade = k.skin(deeper(main))
    k.add(m.horns, shade, [0, 0, 0])
    const parts = [-1, 1].map((d) => k.add(m.paw, k.main, [26, 9, 33 * d]))
    const arms = [-1, 1].map((d) => k.add(m.arm, shade, [6, 22, 25 * d]))
    const [lift, side, turn, way] = [new Lag(70, 5), new Lag(60, 5), new Turn(), new THREE.Vector3()]
    return {
      height: 57, parts,
      sway(s: Sway) {
        look()
        fern.rotation.z = -lift.to(0.12 * s.speed * (1 + 0.6 * Math.sin(s.time * 9.8)) + s.hop * 0.012 + s.swing * 0.22 - s.stretch * 0.8 + Math.sin(s.time * 1.4) * 0.05, s.dt)
        fern.rotation.y = side.to(-turn.of(k.root, s.dt) * 1.4 + Math.sin(s.time * 1.1) * 0.05, s.dt)
        arms.forEach((arm, i) => {
          // 振り上げたこぶしは肩の外へ開く。内へ寄せたままだと、手前のこぶしが目を隠す
          const at = parts[i].position
          const raised = Math.min(1, Math.max(0, (at.y - 9) / 22))
          at.z += ((i ? 42 : -42) - at.z) * raised
          // こぶしがどこへ動いても、腕が肩からつながる
          arm.position.set(6, 22, i ? 25 : -25)
          way.subVectors(at, arm.position)
          // 先はこぶしの上へ突き抜けない長さまで。伸ばしたぶん前へずらし、肩の丸みが体の反対側へ突き出ないようにする
          arm.scale.x = (way.length() - 6 + SHOULDER) / (ARM + SHOULDER)
          arm.quaternion.setFromUnitVectors(AHEAD, way.normalize())
          arm.position.addScaledVector(way, SHOULDER * (arm.scale.x - 1))
        })
      },
    }
  },
}

const MODELS: Record<string, Model> = { ball: near, tower: far, small, huge }

/** こねた形。画風を選び直しても、対戦を始め直しても、同じ物を使う */
const made = new Map<string, Mesh>()
/** 型の形をすべて先に作る。対戦の途中で初めて出る型でも、止まらないように */
export function prepareFigures(): void {
  for (const [shape, model] of Object.entries(MODELS)) {
    if (made.has(shape)) continue
    const m = model.build()
    for (const g of Object.values(m)) soften(g)
    made.set(shape, m)
  }
}

/** 体ごとの番号。型抜きに使う。1 は影が使う */
let stamp = 1
/**
 * 輪郭線を、体の外まわりだけに引く。体を描いた所に番号を残し、線はその外にだけ描く。
 * 部品の継ぎ目にも色の線が出ると、別々の物を貼り付けたように見えるため。
 */
function onlyRim(root: THREE.Object3D): void {
  stamp = stamp >= 255 ? 2 : stamp + 1
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.material instanceof CastShadow) return
    const m = o.material as THREE.Material
    m.stencilWrite = true
    m.stencilRef = stamp
    if (m instanceof Outline) { m.stencilFunc = THREE.NotEqualStencilFunc; o.renderOrder = 0.5 }
    else m.stencilZPass = THREE.ReplaceStencilOp
  })
}

export function figures(p: Palette): (form: Form, k: Kit) => Figure {
  prepareFigures()
  const ramp = (s: string): Ramp => p.species[s as Species]
  return (form, k) => {
    const { shape, main, sub } = form.look
    const key = shape in MODELS ? shape : 'tower'
    const f = MODELS[key].stand(k, made.get(key)!, ramp(main), ramp(sub))
    onlyRim(k.root)
    return f
  }
}
