import * as THREE from 'three'
import type { Kit, Sway } from '../figure.ts'
import { FLAME } from '../garden.ts'
import { CastShadow, FOOT, Outline } from '../materials.ts'
import type { Skin } from '../materials.ts'
import type { Species } from './look.ts'
import { ball, merge, place } from './shapes.ts'

// 体を組み立てる道具のうち、どの種でも使うもの

export type V3 = [number, number, number]

/** 1体を作る材料。kind: サブの種。見分けの試験で飾りを隠す間は null で、飾りを何も付けない。main, sub: 暗い順の5色 / shine: 目に映る灯り */
export interface Draft { k: Kit; kind: Species | null; main: string[]; sub: string[]; shine: Skin }

/** 動きに遅れて付いてくる飾りの角度。引っぱられて、行き過ぎて、戻る */
export class Trail {
  x = 0
  private v = 0
  private stiff: number
  private damp: number
  constructor(stiff = 130, damp = 9) { this.stiff = stiff; this.damp = damp }
  step(goal: number, dt: number): number {
    const t = Math.min(dt, 0.033)
    this.v += ((goal - this.x) * this.stiff - this.v * this.damp) * t
    this.x += this.v * t
    return this.x
  }
}

/** 進む、引く、跳ねるの3つから、飾りが後ろへなびく強さを出す */
export const drag = (s: Sway): number => s.speed * 0.45 + s.swing * 0.5 - Math.min(1, s.hop / 30) * 0.5 - s.stretch * 0.8

/** 歩きの左右1歩ずつのゆれ。reach が大きい体ほど遅い(弾みの周期は Body と同じ) */
export const stride = (q: Sway, reach: number): number => Math.sin((q.time * 8.5) / reach) * q.speed

/** 頭を、胴に遅れて付いてこさせる。胴が縮む時は上に残り、行き過ぎて、戻る。体が1つの固まりで動くと、硬い人形に見える */
export function follow(head: THREE.Object3D, reach: number): (q: Sway) => void {
  const y = head.position.y
  const [bob, tip] = [new Trail(260 / reach, 13 / reach), new Trail(170 / reach, 11 / reach)]
  return (q) => {
    const late = bob.step(q.stretch, q.dt) - q.stretch
    head.position.y = y * (1 + late * 0.9)
    head.scale.set(1 - late * 0.4, 1 + late * 0.7, 1 - late * 0.4)
    head.rotation.set(stride(q, reach) * 0.13, 0, tip.step(q.stretch * 0.5 - q.swing * 0.1, q.dt))
  }
}

/** 同じ種の5色のまま、1段暗くした組と、1段明るくした組。重なった部品を、線を引かずに見分けさせる */
export const deep = (r: string[]): string[] => [r[0], r[1], r[1], r[2], r[3]]
export const pale = (r: string[]): string[] => [r[1], r[2], r[3], r[4], r[4]]

export interface Face { /** 頭の中心 */ at: V3; /** 頭の半径 */ r: V3; /** 両目の開き(顔の中心からの角度) */ side: number; size: number; /** 目尻のつり上がり */ slant?: number; /** くちばし。いつも両目の間から、体の向きへ出す */ beak?: THREE.Object3D; parent?: THREE.Object3D }
/** カメラの座標(右、画面の上、見る側)を、床の座標へ直す回転。見下ろしの角度55度で決まる */
const SCREEN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (-55 * Math.PI) / 180)
const [ahead, above, across, spark] = [0, 0, 0, 0].map(() => new THREE.Vector3())
const [undo, back] = [new THREE.Quaternion(), new THREE.Quaternion()]
const axes = new THREE.Matrix4()
/**
 * 黒い目と、灯りを映した小さな点。返すのは、目の向きと点の場所を合わせ直す関数。
 * 顔は体の向きどおりには付けず、頭の見えている丸の中で、向いている側へ決まった分だけ寄せる。
 * 体の向きどおりだと、横や奥を向いた時に目がふちでつぶれ、黒い欠片になる。
 */
export function eyes(k: Kit, shine: THREE.Material, { at, r, side, size, slant = 0, beak, parent }: Face): (q: Sway) => void {
  const head = k.joint(at, parent)
  head.scale.set(...r)
  const face = k.joint([0, 0, 0], head)
  const flat = new THREE.Matrix4().makeScale(1 / r[0], 1 / r[1], 1 / r[2])
  const both = (f: (d: number) => THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    const on = (d: number): V3 => [0.96 * Math.cos(side), 0, 0.96 * Math.sin(side) * d]
    const m = k.add(merge([-1, 1].map((d) => place(f(d).applyMatrix4(flat), on(d), [0, -side * d, 0]))), mat, [0, 0, 0], { line: false, cast: false, parent: face })
    // 体に薄く重なる足元の輪(順番は5)より後に描き、目を輪の色に染めない
    mat.transparent = true
    m.renderOrder = 5.5
    return m
  }
  const shape: V3 = slant ? [0.75, 0.85, 1.35] : [0.75, 1.15, 1]
  const lids = both((d) => ball(size, 10, 8).scale(...shape).rotateX(-slant * d), k.ink)
  const glint = both(() => ball(size * 0.36, 6, 5), shine)
  return (q) => {
    // 倒れたら、閉じた線の目にする
    lids.scale.y = q.down ? 0.25 : 1
    // 転がっている間は、顔を内側へしまう
    lids.visible = !q.spin
    glint.visible = !q.down && !q.spin
    const way = -k.root.rotation.y
    // のけぞると顔は上へ、うつむくと向いている側へ動く
    const nod = k.root.rotation.z + (parent?.rotation.z ?? 0)
    const [x, y] = [Math.cos(way) * (0.47 - nod * 0.3), 0.04 - Math.sin(way) * (0.38 - nod * 0.3) + nod * 0.4]
    ahead.set(x, y, Math.sqrt(Math.max(0.1, 1 - x * x - y * y))).normalize().applyQuaternion(SCREEN)
    across.set(-Math.sin(way), 0, Math.cos(way))
    across.addScaledVector(ahead, -across.dot(ahead)).normalize()
    undo.copy(k.root.quaternion)
    if (parent) undo.multiply(parent.quaternion)
    face.quaternion.setFromRotationMatrix(axes.makeBasis(ahead, above.crossVectors(across, ahead), across)).premultiply(undo.invert())
    beak?.position.copy(ahead.applyQuaternion(undo)).multiply(head.scale).add(head.position)
    const { x: px, z: pz } = k.root.parent!.position
    spark.set(FLAME.x - px, 0, FLAME.z - pz).normalize().multiplyScalar(0.5).setY(0.72)
    glint.position.copy(spark).applyQuaternion(undo).applyQuaternion(back.copy(face.quaternion).invert()).multiplyScalar(size / r[0])
  }
}

export const UP = new THREE.Vector3(0, 1, 0)

/** 体ごとの番号。型抜きに使う。1 は影が使う */
let stamp = 1
/**
 * 味方・敵の色の線を、体の外まわりだけに引く。体を描いた所に番号を残し、線はその外にだけ描く。
 * 葉や岩の継ぎ目にも線が出ると、体の中がちぎれた線だらけになるため。
 */
export function onlyRim(root: THREE.Object3D): void {
  stamp = stamp + 1 >= FOOT ? 2 : stamp + 1
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.material instanceof CastShadow) return
    const m = o.material as THREE.Material
    m.stencilWrite = true
    m.stencilRef = stamp
    // 線は体より奥へずらして描くので、足元では床の下になる。床の影(順番は1)より後に描き、線が影の色に染まらないようにする
    if (m instanceof Outline) { m.stencilFunc = THREE.NotEqualStencilFunc; m.transparent = true; o.renderOrder = 1.6 }
    else if (m.transparent) m.stencilFunc = THREE.EqualStencilFunc // 目。体の上にだけ描く
    else m.stencilZPass = THREE.ReplaceStencilOp
  })
}
