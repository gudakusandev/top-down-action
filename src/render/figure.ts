import * as THREE from 'three'
import { type CastShadow, type Outline, type Skin, soften } from './materials.ts'

/** 飾りをゆらすための、いまの体の様子 */
export interface Sway { time: number; dt: number; /** 0: 止まっている / 1: いちばん速い */ speed: number; /** -1: 引ききった / 1: 出しきった */ swing: number; hop: number; stretch: number; /** 0〜1 */ energy: number; /** 倒れた。目を閉じる */ down: boolean; /** 前へ転がった角度。転がっていなければ0 */ spin: number }

/**
 * 体の構え。Body が技と時刻から決め、体の形の側が、手や尾や玉の置き場所に直す。
 *   sweep: 横へ払う / slam: 掲げて叩きつける / thrust: まっすぐ突く / throw: 投げる / cast: 離れた所へ出す(地面や空に働きかける)
 *   roll: 丸まって転がる / run: 走り回る / upper: 下から突き上げる / guard: 踏ん張って耐える
 */
export type Stance = 'rest' | 'sweep' | 'slam' | 'thrust' | 'throw' | 'cast' | 'roll' | 'run' | 'upper' | 'guard'

/** 通常技 / 種で決まる大技 / 固有の大技。技が終わって戻る間も、その技のまま */
export type Weight = 'normal' | 'big' | 'own'

export interface Pose {
  style: Stance
  kind: Weight
  /** 0〜1。引いた分、出した分。roll、run、guard では out が1のまま続く */
  back: number
  out: number
  time: number
  /** 体の向き(Three の y まわり) */
  yaw: number
  /** 体が前へ傾いても、つぶれても、床に沈まない高さに直す。x: 体の前への距離 / y: 床からの高さ */
  level(x: number, y: number): number
}

/**
 * 体の形。床は y=0、手前の向きは +x。radius は、この寸法で作ったときの体の半径(データの半径に合わせて Body が拡大する)。
 * pose: 技で動く部品を置く / sway: 羽や葉のように、動きに遅れて付いてくる飾りをゆらす。どちらも毎回、pose、sway の順に呼ぶ
 */
export interface Figure {
  radius: number
  height: number
  /** 苔の付く面。無ければ、種の色をした面のすべて */
  hide?: THREE.Mesh[]
  pose(q: Pose): void
  sway?(s: Sway): void
}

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
