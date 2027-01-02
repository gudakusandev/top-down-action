import * as THREE from 'three'
import { type CastShadow, type Outline, type Skin, soften } from './materials.ts'

/** 飾りをゆらすための、いまの体の様子 */
export interface Sway { time: number; dt: number; /** 0: 止まっている / 1: いちばん速い */ speed: number; /** -1: 引ききった / 1: 出しきった */ swing: number; hop: number; stretch: number; /** 0〜1 */ energy: number; /** 倒れた。目を閉じる */ down: boolean }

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
  private shadow: CastShadow
  constructor(root: THREE.Object3D, make: (ramp: readonly string[]) => Skin, main: readonly string[], sub: readonly string[], ink: THREE.Color, outline: Outline, shadow: CastShadow) {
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
    if (o.cast !== false) {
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
}
