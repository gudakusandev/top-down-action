import * as THREE from 'three'
import type { Form } from '../../../sim/types.ts'
import type { Figure, Kit, Sway } from '../../figure.ts'
import type { Palette } from '../look.ts'
import { FLAME } from '../../garden.ts'
import { CastShadow, Outline } from '../../materials.ts'
import { aim, ball, blade, crescent, merge, place, prism, rock } from './shapes.ts'

type V3 = [number, number, number]

/** 動きに遅れて付いてくる飾りの角度。引っぱられて、行き過ぎて、戻る */
class Trail {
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
const drag = (s: Sway): number => s.speed * 0.45 + s.swing * 0.5 - Math.min(1, s.hop / 30) * 0.5 - s.stretch * 0.8

/** 同じ種の5色のまま、1段暗くした組と、1段明るくした組。重なった部品を、線を引かずに見分けさせる */
const deep = (r: string[]): string[] => [r[0], r[1], r[1], r[2], r[3]]
const pale = (r: string[]): string[] => [r[1], r[2], r[3], r[4], r[4]]

interface Look { /** 頭の中心 */ at: V3; /** 頭の半径 */ r: V3; /** 目の向き。上へ up、横へ side */ up: number; side: number; size: number; /** 目尻のつり上がり */ slant?: number; /** 横向きの時に、目をカメラの側へ回す角度 */ turn?: number; parent?: THREE.Object3D }
/**
 * 黒い目と、灯りを映した小さな点。返すのは、目の向きと点の場所を合わせ直す関数。
 * 目だけは少しカメラの側へ向ける。体の向きどおりだと、真横や奥を向いた時に輪郭の外へ隠れて、顔がなくなる。
 */
function eyes(k: Kit, shine: THREE.Material, { at, r, up, side, size, slant = 0, turn = 0.48, parent }: Look): () => void {
  const on = (d: number): V3 => [r[0] * 0.96 * Math.cos(up) * Math.cos(side), r[1] * 0.96 * Math.sin(up), r[2] * 0.96 * Math.cos(up) * Math.sin(side) * d]
  const shape: V3 = slant ? [0.75, 0.85, 1.35] : [0.75, 1.15, 1]
  const face = k.joint(at, parent)
  const both = (f: (d: number) => THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    const m = k.add(merge([-1, 1].map(f)), mat, [0, 0, 0], { line: false, cast: false, parent: face })
    // 体に薄く重なる足元の輪(順番は5)より後に描き、目を輪の色に染めない
    mat.transparent = true
    m.renderOrder = 5.5
    return m
  }
  both((d) => place(ball(size, 10, 8).scale(...shape).rotateX(-slant * d), on(d), [0, -side * d, up]), k.ink)
  const glint = both((d) => place(ball(size * 0.36, 6, 5), on(d)), shine)
  return () => {
    const { x, z } = k.root.parent!.position
    const way = k.root.rotation.y
    face.rotation.set(0, -turn * Math.cos(way), 0.45 * Math.max(0, Math.sin(way)))
    const a = Math.atan2(FLAME.z - z, FLAME.x - x) + way + face.rotation.y
    glint.position.set(Math.cos(a) * 0.5, 0.72, Math.sin(a) * 0.5).multiplyScalar(size)
  }
}

const UP = new THREE.Vector3(0, 1, 0)
const lean = new THREE.Vector3()

/** 体ごとの番号。型抜きに使う。1 は影が使う */
let stamp = 1
/**
 * 味方・敵の色の線を、体の外まわりだけに引く。体を描いた所に番号を残し、線はその外にだけ描く。
 * 葉や岩の継ぎ目にも線が出ると、体の中がちぎれた線だらけになるため。
 */
function onlyRim(root: THREE.Object3D): void {
  stamp = stamp >= 255 ? 2 : stamp + 1
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.material instanceof CastShadow) return
    const m = o.material as THREE.Material
    m.stencilWrite = true
    m.stencilRef = stamp
    if (m instanceof Outline) { m.stencilFunc = THREE.NotEqualStencilFunc; o.renderOrder = 0.5 }
    else if (m.transparent) m.stencilFunc = THREE.EqualStencilFunc // 目。体の上にだけ描く
    else m.stencilZPass = THREE.ReplaceStencilOp
  })
}

export function lampFigure(p: Palette, form: Form, k: Kit): Figure {
  const f = build(p, form, k)
  onlyRim(k.root)
  return f
}

function build(p: Palette, form: Form, k: Kit): Figure {
  const s = form.radius / 14
  const main = p.species[form.look.main as keyof Palette['species']]
  const shine = k.skin(Array(5).fill(p.text))
  const parts: THREE.Object3D[] = []
  const sized = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.scale(s, s, s)
  switch (form.look.shape) {
    case 'ball': { // 明るい丸い頭と、暗い葉の胴。額に石の角、両手は石
      const dark = k.skin(deep(main))
      k.add(sized(place(ball(11.5, 16, 12), [-1.5, 8, 0], [0, 0, 0], [1, 0.85, 1.05])), dark, [0, 0, 0])
      const head = k.joint([2 * s, 16 * s, 0])
      const size: V3 = [10.6 * s, 10 * s, 11.2 * s]
      k.add(place(ball(1, 18, 14), [0, 2 * s, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
      // 角はいつも画面の上の側へ傾ける。見下ろしでは、まっすぐ立てると短くつぶれて、頭の白い当て布に見える
      const horn = k.joint([0, 0, 0], head)
      k.add(sized(merge([place(prism(3.2, 5, 9, 5), [0, 5, 0], [0, 0.3, 0]), place(prism(0, 3.5, 10, 5), [-1.9, 13.2, 0], [0, 0.3, 0.42])])), k.skin(pale(p.species[form.look.sub as keyof Palette['species']])), [0, 0, 0], { parent: horn })
      k.add(sized(rock(5.8, 9).scale(1, 0.45, 1).translate(0, 1.5, 0)), k.sub, [0, 0, 0], { parent: horn })
      const look = eyes(k, shine, { at: [0, 2 * s, 0], r: size, up: 0.78, side: 0.78, size: 2.8 * s, parent: head })
      // 葉は頭の後ろに3枚だけ。頭と同じ明るさにすると、体じゅうが葉の固まりに見える
      const leaves = [-1, 0, 1].map((d) => {
        const j = k.joint([(d ? -4 : -6) * s, 15 * s, 4.5 * s * d])
        k.add(sized(blade(d ? 16 : 19, d ? 9 : 10.5, 2, -3, 0.5)), dark, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      // こぶしは外の低い所へ寄せ、両目の前を空ける
      const fists = [-1, 1].map((d) => {
        const j = k.joint()
        parts.push(j)
        return k.add(sized(rock(6, 3 + d).translate(0, -2, 1.5 * d)), k.sub, [0, 0, 0], { parent: j })
      })
      const [trail, nod] = [new Trail(), new Trail(160, 12)]
      return {
        height: 27 * s, parts,
        sway(q) {
          look()
          const a = trail.step(drag(q), q.dt)
          head.rotation.z = nod.step(-q.swing * 0.05 + q.stretch * 0.3, q.dt)
          const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
          horn.position.set(-4.5 + n * 3, 9, -c * 3).multiplyScalar(s)
          horn.quaternion.setFromUnitVectors(UP, lean.set(-0.5 + n * 0.8, 1, -c * 0.8).normalize())
          // 大技で頭の上へ振りかぶる間は、こぶしを外と後ろへ開き、顔をふさがない
          fists.forEach((g, i) => { const up = THREE.MathUtils.clamp(parts[i].position.y / s / 20 - 0.5, 0, 1); g.position.set(-7 * up, 0, 7 * up * (i * 2 - 1)).multiplyScalar(s) })
          leaves.forEach((j, i) => { const d = i - 1; j.rotation.set(0, Math.PI + d * (0.72 - a * 0.2), (d ? 0.3 : 0.42) - a * 0.5 + Math.sin(q.time * 2.3 + i) * 0.07) })
        },
      }
    }
    case 'small': { // 羽虫。頭と暗い胴の2つの丸に、横へ開いた明るい羽と触角。羽を立てると獣の耳に見える。尾は三日月
      const dark = k.skin(deep(main))
      const thin = k.skin(pale(main))
      k.add(place(ball(1, 14, 10), [2, 7.8, 0], [0, 0, 0], [6.4, 6, 6.6]), k.main, [0, 0, 0])
      // 触角は、どちらを向いてもV字に見えるように、いつもカメラへ向ける
      const feelers = k.joint([1.5, 12, 0])
      k.add(merge([-1, 1].flatMap((d) => [place(prism(0.9, 1.1, 9, 5), [3.2 * d, 3.6, 0], [0, 0, -0.62 * d]), place(ball(1.7, 8, 6), [6 * d, 7.6, 0])])), k.main, [0, 0, 0], { parent: feelers })
      k.add(place(ball(5, 12, 8), [-4.5, 4.8, 0], [0, 0, 0], [1.25, 0.9, 0.95]), dark, [0, 0, 0])
      const look = eyes(k, shine, { at: [2, 7.8, 0], r: [6.4, 6, 6.6], up: 0.66, side: 0.74, size: 2.1 })
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-1, 9, 1.8 * d])
        k.add(merge([blade(13, 8, 1.2, 1, 0.66, 6), blade(9, 6.5, 1.2, 0, 0.6, 6).rotateY(-0.72 * d)]), thin, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      const tail = k.add(crescent(5.4, 4.4, 2.6, 1.6).rotateX(Math.PI / 2).rotateY(Math.PI).translate(1.5, 0, 0), k.skin(pale(p.species[form.look.sub as keyof Palette['species']])), [-7.5, 5, 0])
      parts.push(tail)
      const trail = new Trail(200, 12)
      return {
        height: 15, parts,
        sway(q) {
          look()
          const a = trail.step(drag(q), q.dt)
          feelers.rotation.set(-0.7 - a * 0.3, -k.root.rotation.y, 0, 'YXZ')
          // 三日月の背を、いつも体の外へ向ける
          tail.rotation.y = -Math.atan2(tail.position.z, tail.position.x)
          // 速く動くほど、羽を大きく速く打つ
          const beat = Math.sin(q.time * (16 + q.speed * 26)) * (0.1 + q.speed * 0.3 + Math.min(1, q.hop / 10) * 0.3)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 - a * 0.35), 0.02 + beat - a * 0.2) })
        },
      }
    }
    case 'huge': { // 暗い岩山の前に、明るい岩の大きな頭。首まわりと背に草が生える
      const dark = k.skin(deep(main))
      const light = k.skin(pale(main))
      k.add(merge([
        place(rock(1, 5, 1, 0.07), [-9, 20, 0], [0, 0.3, 0], [34, 26, 35]),
        ...[-1, 1].map((d) => place(rock(1, 9 + d, 0, 0.1), [1, 19, 20 * d], [0, 0.4 * d, 0.2], [20, 18, 17])),
        place(prism(5, 13, 24, 5), [-10, 45, 3], [0.1, 0.4, 0.25]), place(prism(4, 11, 20, 5), [-26, 39, -10], [-0.2, 1, 0.45]), place(prism(4, 10, 18, 5), [-24, 38, 13], [0.25, 0.2, 0.5]),
      ]), dark, [0, 0, 0])
      const head = k.joint([26, 30, 0])
      const size: V3 = [18, 15.5, 20]
      k.add(place(rock(1, 2, 1, 0.05), [0, 0, 0], [0, 0.2, 0], size), light, [0, 0, 0], { parent: head })
      // 角は頭の後ろ寄りに1本。2つに分けると獣の耳に見え、前へ寄せると目の間をふさぐ
      k.add(merge([place(prism(5.5, 9, 10, 5), [-5, 15, 0], [0, 0.3, 0.1]), place(prism(0, 5.5, 17, 5), [-6.3, 28, 0], [0, 0.3, 0.1])]), k.main, [0, 0, 0], { parent: head })
      // 目を回しすぎると、手前の目が胴の岩と首の草にもぐる
      const look = eyes(k, shine, { at: [0, 0, 0], r: size, up: 0.64, side: 0.7, size: 4.4, slant: 0.5, turn: 0.15, parent: head })
      // 首まわりの草。明るい頭と暗い胴の間を仕切り、どこから見ても頭がどれか分かるようにする
      const mane = k.joint([-9, 2, 0], head)
      k.add(merge(Array.from({ length: 15 }, (_, i) => {
        const a = ((i - 7) / 7) * 1.9
        return aim(blade(17 + (i % 2) * 5, 6.5, 3, 0, 0.35, 5), [0, Math.cos(a) * 13, Math.sin(a) * 17], [-0.8 + (i % 2) * 0.35, Math.cos(a), Math.sin(a)])
      })), k.sub, [0, 0, 0], { parent: mane })
      // 背の草。固い岩の体の中で、ここと首だけがゆれる
      const tuft = (long: number, n: number): THREE.BufferGeometry => merge(Array.from({ length: n }, (_, i) => { const c = i - (n - 1) / 2; return place(blade(long * (1.05 - Math.abs(c) * 0.09), 5.5, 3, -long * 0.3, 0.3, 5), [i % 2 ? 3 : -3, -3, c * long * 0.13], [0, Math.PI + c * 0.24, 1.1 - (i % 2) * 0.35]) }))
      const tufts = ([[-20, 43, 1, 22], [-32, 34, 2, 18]] as const).map(([x, y, z, long]) => {
        const j = k.joint([x, y, z])
        k.add(tuft(long, 7), k.sub, [0, 0, 0], { parent: j })
        return j
      })
      for (const d of [-1, 1]) {
        const j = k.joint([26, 9, 33 * d])
        // 手の石は外へ寄せる。内側だと、横向きの時に手前の目を隠す
        k.add(place(rock(1, 20 + d, 0, 0.09), [-1, -2, 4 * d], [0, 0.5 * d, 0], [15, 10.5, 13]), k.main, [0, 0, 0], { parent: j })
        parts.push(j)
      }
      const [trail, nod] = [new Trail(70, 6), new Trail(60, 9)]
      return {
        height: 54, parts,
        sway(q) {
          look()
          const a = trail.step(drag(q), q.dt)
          head.rotation.z = nod.step(-q.swing * 0.14, q.dt) + Math.sin(q.time * 1.3) * 0.02
          mane.rotation.z = a * 0.25 + Math.sin(q.time * 1.7) * 0.04
          tufts.forEach((j, i) => j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, a * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06))
        },
      }
    }
    default: { // 月のような丸い頭と細い体。蛾の羽をまとい、頭の上に三日月がのぼる
      const prof = [[0, 0], [9.4, 0.4], [10, 3], [7.4, 10], [4.8, 18], [4, 23], [0, 24]]
      const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x, y)))
      const size: V3 = [8 * s, 7.8 * s, 8.4 * s]
      k.add(merge([
        sized(new THREE.LatheGeometry(curve.getPoints(18).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)), 16)),
        place(ball(1, 16, 12), [0.5 * s, 29 * s, 0], [0, 0, 0], size),
      ]), k.main, [0, 0, 0])
      // 首まわりの毛。頭と体のくびれを隠し、雪だるまに見えないようにする
      k.add(sized(merge(Array.from({ length: 8 }, (_, i) => place(ball(3, 8, 6), [Math.cos(i * 0.785) * 4.6, 21.4 + (i % 2) * 0.8, Math.sin(i * 0.785) * 4.6], [0, -i * 0.785, -0.5], [1.5, 0.8, 1])))), k.sub, [0, 0, 0])
      // 三日月は、どちらを向いても月に見えるように、いつもカメラへ向ける(カメラは回らない)。
      // 頭から離して浮かべる。頭の後ろに重ねると、取っ手やかぶり物に見える
      const sky = k.joint([0, 0, 0])
      const moon = k.add(sized(crescent(7.6, 6, 3.6, 2.6).rotateZ(0.45)), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
      moon.rotation.x = -0.96
      const look = eyes(k, shine, { at: [0.5 * s, 29 * s, 0], r: size, up: 0.66, side: 0.76, size: 2.4 * s })
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-2.5 * s, 17 * s, 3 * s * d])
        k.add(sized(merge([blade(21, 12, 1.6, -3, 0.66), blade(15, 9, 1.6, -2, 0.62).rotateY(-0.8 * d)])), k.sub, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      const orb = k.joint()
      const pearl = k.joint([0, 0, 0], orb)
      const spot = new THREE.Vector3()
      k.add(sized(ball(4, 12, 8)), k.sub, [0, 0, 0], { parent: pearl })
      parts.push(orb)
      const trail = new Trail(90, 8)
      return {
        height: 38 * s, parts,
        sway(q) {
          look()
          const a = trail.step(drag(q), q.dt)
          const beat = Math.sin(q.time * 2.6)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 + beat * 0.08 + q.hop * 0.02 - a * 0.3), -0.4 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6) })
          sky.rotation.y = -k.root.rotation.y
          // 大技の溜めで玉がふくらむ間は、三日月に抱かせる。月が満ちていくように見え、顔もふさがない
          const full = THREE.MathUtils.smoothstep(orb.scale.x, 1.35, 1.85)
          moon.position.set(0, (50 + Math.sin(q.time * 2.1) * 0.8 - a + full * 9) * s, -8 * s)
          moon.scale.setScalar(1 + full * 0.4)
          spot.set(3.2, 1.6, 0).applyEuler(moon.rotation).multiplyScalar(moon.scale.x * s).add(moon.position).applyAxisAngle(UP, sky.rotation.y)
          // ふだんは画面の左下へずらして低く持つ。体の真ん中だと胸のボタン、顔の高さだと鼻に見える
          pearl.position.set(-5 * s, -6 * s, 5 * s).applyAxisAngle(UP, sky.rotation.y).lerp(spot.sub(orb.position).divideScalar(orb.scale.x), full)
        },
      }
    }
  }
}
