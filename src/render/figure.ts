import * as THREE from 'three'
import type { Form } from '../sim/types.ts'
import { type CastShadow, type Outline, type Skin, soften } from './materials.ts'

/** 飾りをゆらすための、いまの体の様子 */
export interface Sway { time: number; dt: number; /** 0: 止まっている / 1: いちばん速い */ speed: number; /** -1: 引ききった / 1: 出しきった */ swing: number; hop: number; stretch: number; /** 0〜1 */ energy: number }

/**
 * 体の形。床は y=0、手前の向きは +x、中型の半径は14。
 * parts は技で動く部品で、置く場所は Body.pose が毎回決める(形は部品の原点のまわりに作る)。
 *   ball: [左のこぶし, 右のこぶし] / small: [尾] / tower: [浮かぶ玉](大きさも変わる) / huge: [左の前足, 右の前足]
 */
export interface Figure { height: number; parts: THREE.Object3D[]; sway?(s: Sway): void }

type V3 = [number, number, number]
export interface AddOptions { scale?: V3; rot?: V3; parent?: THREE.Object3D; /** 輪郭線を付けるか */ line?: boolean; /** 影を落とすか */ cast?: boolean }

/** 体を組み立てる道具。足した形には、輪郭線と落ちる影が付く */
export class Kit {
  skins: Skin[] = []
  main: Skin
  sub: Skin
  /** 目など、いちばん暗い色 */
  ink: THREE.MeshBasicMaterial
  root: THREE.Object3D
  private make: (ramp: readonly string[]) => Skin
  private outline: Outline
  private shadow: CastShadow | null
  constructor(root: THREE.Object3D, make: (ramp: readonly string[]) => Skin, main: readonly string[], sub: readonly string[], ink: THREE.Color, outline: Outline, shadow: CastShadow | null) {
    this.root = root
    this.make = make
    this.outline = outline
    this.shadow = shadow
    this.main = this.skin(main)
    this.sub = this.skin(sub)
    this.ink = new THREE.MeshBasicMaterial({ color: ink })
  }
  /** 体の色と飾りの色のほかに、材質を足す。気力、被弾の光り、透かしが同じように効く */
  skin(ramp: readonly string[]): Skin {
    const s = this.make(ramp)
    this.skins.push(s)
    return s
  }
  add(g: THREE.BufferGeometry, mat: THREE.Material, at: V3, o: AddOptions = {}): THREE.Mesh {
    const m = new THREE.Mesh(g, mat)
    m.position.set(...at)
    if (o.scale) m.scale.set(...o.scale)
    if (o.rot) m.rotation.set(...o.rot)
    if (o.line !== false) m.add(new THREE.Mesh(soften(g), this.outline))
    if (this.shadow && o.cast !== false) {
      const s = new THREE.Mesh(g, this.shadow)
      s.renderOrder = 1
      s.frustumCulled = false
      m.add(s)
    }
    ;(o.parent ?? this.root).add(m)
    return m
  }
  /** 部品をまとめる入れ物 */
  joint(at: V3 = [0, 0, 0], parent: THREE.Object3D = this.root): THREE.Group {
    const g = new THREE.Group()
    g.position.set(...at)
    parent.add(g)
    return g
  }
  /** 左右の目 */
  eyes(x: number, y: number, z: number, size: number, parent?: THREE.Object3D): void {
    for (const k of [-1, 1]) this.add(new THREE.SphereGeometry(size, 8, 8), this.ink, [x, y, z * k], { scale: [1, 1.35, 1], line: false, cast: false, parent })
  }
}

const ball = (r: number, w = 16, h = 12): THREE.SphereGeometry => new THREE.SphereGeometry(r, w, h)

/** 飾りのない、丸い形だけの体。画風ごとの形を作るときの下敷き */
export function plainFigure(form: Form, k: Kit): Figure {
  const s = form.radius / 14
  const parts: THREE.Object3D[] = []
  switch (form.look.shape) {
    case 'ball': // 低くて丸い体と、大きなこぶし
      k.add(ball(13 * s, 20, 16), k.main, [0, 12 * s, 0], { scale: [1, 0.92, 1] })
      k.add(ball(4 * s), k.sub, [-3 * s, 23.5 * s, 0], { scale: [1.5, 0.7, 0.8] })
      k.eyes(9.6 * s, 17.5 * s, 4.6 * s, 1.9 * s)
      for (const d of [-1, 1]) parts.push(k.add(ball(5.6 * s), k.sub, [8 * s, 8 * s, 12.5 * s * d]))
      return { height: 25 * s, parts }
    case 'small': // 頭だけのような丸い体と、2つの耳。振るのは尾
      k.add(ball(6.8), k.main, [0, 6.4, 0], { scale: [1.08, 0.94, 1] })
      for (const d of [-1, 1]) k.add(ball(2.3, 8, 8), k.main, [-1, 12.6, 3.6 * d], { scale: [0.8, 1.7, 0.8] })
      k.eyes(5.2, 8, 2.7, 1.3)
      parts.push(k.add(ball(2.9, 8, 8), k.sub, [-7.5, 5, 0]))
      return { height: 15, parts }
    case 'huge': // 低く広い甲羅と、前に出た小さな頭。両の前足で打つ
      k.add(ball(39, 28, 18), k.main, [-3, 22, 0], { scale: [1, 0.8, 1] })
      for (const [x, y, z, r] of [[-4, 50, 0, 11], [-20, 43, 15, 8], [-20, 43, -15, 8], [12, 44, 14, 7], [12, 44, -14, 7]]) k.add(ball(r), k.sub, [x, y, z], { scale: [1, 0.62, 1] })
      k.add(ball(13), k.main, [33, 22, 0], { scale: [1, 0.9, 1.05] })
      k.eyes(43, 27, 5.5, 2.4)
      for (const d of [-1, 1]) parts.push(k.add(ball(12), k.sub, [26, 9, 33 * d], { scale: [1.15, 0.8, 1] }))
      return { height: 54, parts }
    default: { // 細長い体と、前に浮かぶ玉
      const prof = [[0, 0], [9.5, 0.5], [11, 4], [9, 12], [6.2, 21], [6.6, 27], [7.6, 31], [5.8, 36], [0, 38.5]]
      const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x * s, y * s)))
      k.add(new THREE.LatheGeometry(curve.getPoints(26).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), 20), k.main, [0, 0, 0])
      k.add(new THREE.TorusGeometry(8.2 * s, 1.7 * s, 8, 20), k.sub, [0, 17 * s, 0], { rot: [Math.PI / 2, 0, 0] })
      k.eyes(6 * s, 31 * s, 3.3 * s, 1.7 * s)
      parts.push(k.add(ball(4.6 * s), k.sub, [13 * s, 24 * s, 0]))
      return { height: 38 * s, parts }
    }
  }
}
