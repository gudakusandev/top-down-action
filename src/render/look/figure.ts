import * as THREE from 'three'
import type { Form } from '../../sim/types.ts'
import type { Figure, Kit, Sway } from '../figure.ts'
import type { Palette } from './look.ts'
import { FLAME } from '../garden.ts'
import { CastShadow, FOOT, Outline } from '../materials.ts'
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

/** 歩きの左右1歩ずつのゆれ。reach が大きい体ほど遅い(弾みの周期は Body と同じ) */
const stride = (q: Sway, reach: number): number => Math.sin((q.time * 8.5) / reach) * q.speed

/** 頭を、胴に遅れて付いてこさせる。胴が縮む時は上に残り、行き過ぎて、戻る。体が1つの固まりで動くと、硬い人形に見える */
function follow(head: THREE.Object3D, reach: number): (q: Sway) => void {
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
const deep = (r: string[]): string[] => [r[0], r[1], r[1], r[2], r[3]]
const pale = (r: string[]): string[] => [r[1], r[2], r[3], r[4], r[4]]

interface Look { /** 頭の中心 */ at: V3; /** 頭の半径 */ r: V3; /** 両目の開き(顔の中心からの角度) */ side: number; size: number; /** 目尻のつり上がり */ slant?: number; parent?: THREE.Object3D }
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
function eyes(k: Kit, shine: THREE.Material, { at, r, side, size, slant = 0, parent }: Look): (q: Sway) => void {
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
    glint.visible = !q.down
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
    const { x: px, z: pz } = k.root.parent!.position
    spark.set(FLAME.x - px, 0, FLAME.z - pz).normalize().multiplyScalar(0.5).setY(0.72)
    glint.position.copy(spark).applyQuaternion(undo).applyQuaternion(back.copy(face.quaternion).invert()).multiplyScalar(size / r[0])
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
      const look = eyes(k, shine, { at: [0, 2 * s, 0], r: size, side: 0.54, size: 2.8 * s, parent: head })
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
      const [trail, nod] = [new Trail(), follow(head, 1)]
      return {
        height: 27 * s, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          nod(q)
          look(q)
          fists.forEach((g, i) => { g.position.x = stride(q, 1) * (i * 2 - 1) * 5 * s })
          const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
          // 根もとは、いつも頭の向こう側に置く。手前だと、奥を向いた時に両目の間をふさいで、くちばしに見える
          horn.position.set(-4.5 * c * c + n * 7.5, 7.5, -c * (4.5 * n + 7.5)).multiplyScalar(s)
          horn.quaternion.setFromUnitVectors(UP, lean.set(-0.5 + n * 0.8, 1, -c * 0.8).normalize())
          leaves.forEach((j, i) => { const d = i - 1; j.rotation.set(0, Math.PI + d * (0.72 - a * 0.2), (d ? 0.3 : 0.42) - a * 0.5 + Math.sin(q.time * 2.3 + i) * 0.07) })
        },
      }
    }
    case 'small': { // 羽虫。頭と暗い胴の2つの丸に、横へ開いた明るい羽。羽を立てると獣の耳に見える。尾は三日月
      const dark = k.skin(deep(main))
      k.add(place(ball(1, 14, 10), [3, 9.5, 0], [0, 0, 0], [6.4, 6, 6.6]), k.main, [0, 0, 0])
      k.add(place(ball(1, 12, 8), [-5, 6.5, 0], [0, 0, 0], [6.5, 4.2, 4.6]), dark, [0, 0, 0])
      const look = eyes(k, shine, { at: [3, 9.5, 0], r: [6.4, 6, 6.6], side: 0.56, size: 2.1 })
      // 羽は左右に1枚ずつ、体と同じ大きさにする。この小ささでは、分けた羽や触角は固まりにつぶれる
      const thin = k.skin(pale(main))
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-1.5, 10, 2.5 * d])
        k.add(blade(16, 10, 1.6, 1, 0.66), thin, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      const tail = k.add(crescent(5.4, 4.4, 2.6, 1.6).rotateX(Math.PI / 2).rotateY(Math.PI).translate(1.5, 0, 0), k.skin(pale(p.species[form.look.sub as keyof Palette['species']])), [-10, 6, 0])
      parts.push(tail)
      const trail = new Trail(200, 12)
      return {
        height: 16, parts,
        sway(q) {
          look(q)
          const a = trail.step(drag(q), q.dt)
          // 三日月の背を、いつも体の外へ向ける
          tail.rotation.y = -Math.atan2(tail.position.z, tail.position.x)
          // 速く動くほど、羽を大きく速く打つ
          const beat = Math.sin(q.time * (16 + q.speed * 26)) * (0.1 + q.speed * 0.3 + Math.min(1, q.hop / 10) * 0.3)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.35 - a * 0.35), 0.3 + beat - a * 0.2) })
        },
      }
    }
    case 'huge': { // 暗い岩山の前に、明るい岩の大きな頭。山の平らな段に草が生える
      const dark = k.skin(deep(main))
      const light = k.skin(pale(main))
      // 下が広く、上へ行くほど細い山。上の段は平らにする。見下ろしでは、上の面がいちばん広く見える
      k.add(merge([
        place(prism(30, 39, 28, 9), [-3, 14, 0], [0, 0.3, 0]),
        ...[-1, 1].map((d) => place(rock(1, 9 + d, 0, 0.1), [-2, 17, 23 * d], [0, 0.4 * d, 0.2], [22, 18, 18])),
        place(prism(20, 31, 26, 7), [-11, 37, 0], [0, 0.3, 0]),
        place(prism(0, 13, 32, 5), [-20, 64, -5], [0.06, 0.4, 0.1]), place(prism(0, 8, 18, 5), [-11, 58, -13], [-0.2, 1, 0]),
      ]), dark, [0, 0, 0])
      const head = k.joint([23, 33, 0])
      const size: V3 = [18, 16, 20]
      k.add(place(rock(1, 2, 1, 0.05), [0, 0, 0], [0, 0.2, 0], size), light, [0, 0, 0], { parent: head })
      const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.52, size: 4.4, slant: 0.5, parent: head })
      // 段の上だけを草地にする。体の横や首に付けると、毛の生えた獣に見える
      k.add(merge([place(prism(19, 22, 5, 9), [-11, 50, 0], [0, 0.1, 0]), place(rock(1, 4, 0, 0.1), [-11, 34, 27], [0, 0, 0.1], [13, 4, 10]), place(rock(1, 6, 0, 0.1), [-13, 34, -27], [0, 0, 0.1], [12, 4, 9])]), k.sub, [0, 0, 0], { cast: false })
      const tuft = (long: number): THREE.BufferGeometry => merge([0, 1, 2, 3, 4].map((i) => aim(blade(long * (i ? 0.85 : 1.15), 7, 4, 0, 0.35, 5), [0, -2, 0], i ? [Math.cos(i * 1.57 + 0.5) * 0.7, 1, Math.sin(i * 1.57 + 0.5) * 0.7] : [0.01, 1, 0])))
      const tufts = ([[-2, 51, 8, 18], [-14, 35, 29, 15]] as const).map(([x, y, z, long]) => {
        const j = k.joint([x, y, z])
        k.add(tuft(long), k.sub, [0, 0, 0], { parent: j })
        return j
      })
      for (const d of [-1, 1]) {
        const j = k.joint([26, 9, 33 * d])
        // 手の石は外へ寄せる。内側だと、横向きの時に手前の目を隠す
        k.add(place(rock(1, 20 + d, 0, 0.09), [-1, -2, 4 * d], [0, 0.5 * d, 0], [15, 10.5, 13]), k.main, [0, 0, 0], { parent: j })
        parts.push(j)
      }
      const [trail, nod] = [new Trail(70, 6), follow(head, Math.sqrt(3))]
      return {
        height: 54, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          nod(q)
          look(q)
          tufts.forEach((j, i) => j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, a * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06))
        },
      }
    }
    default: { // 月のような丸い頭と細い体。蛾の羽をまとい、頭の上に三日月がのぼる
      const prof = [[0, 2], [9, 2.4], [10, 5], [7.4, 12], [4.8, 20], [4, 25], [0, 26]]
      const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x, y)))
      const size: V3 = [8 * s, 7.8 * s, 8.4 * s]
      k.add(sized(new THREE.LatheGeometry(curve.getPoints(18).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)), 16)), k.main, [0, 0, 0])
      const head = k.joint([0.5 * s, 31 * s, 0])
      k.add(place(ball(1, 16, 12), [0, 0, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
      // 首まわりの毛。頭と体のくびれを隠し、雪だるまに見えないようにする
      k.add(sized(merge(Array.from({ length: 8 }, (_, i) => place(ball(3, 8, 6), [Math.cos(i * 0.785) * 4.6, 23.4 + (i % 2) * 0.8, Math.sin(i * 0.785) * 4.6], [0, -i * 0.785, -0.5], [1.5, 0.8, 1])))), k.sub, [0, 0, 0])
      // 三日月は、どちらを向いても月に見えるように、いつもカメラへ向ける(カメラは回らない)。
      // 頭から離して浮かべる。頭の後ろに重ねると、取っ手やかぶり物に見える
      const sky = k.joint([0, 0, 0])
      const moon = k.add(sized(crescent(7.6, 6, 3.6, 2.6).rotateZ(0.45)), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
      const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.54, size: 2.4 * s, parent: head })
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-2.5 * s, 19 * s, 3 * s * d])
        k.add(sized(merge([blade(21, 12, 1.6, -3, 0.66), blade(15, 9, 1.6, -2, 0.62).rotateY(-0.8 * d)])), k.sub, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      const orb = k.joint()
      const pearl = k.joint([0, 0, 0], orb)
      const spot = new THREE.Vector3()
      k.add(sized(ball(4, 12, 8)), k.skin(pale(p.species[form.look.sub as keyof Palette['species']])), [0, 0, 0], { parent: pearl, cast: false })
      parts.push(orb)
      const [trail, nod, slide] = [new Trail(90, 8), follow(head, 1), new Trail(60, 13)]
      let hand = 1
      return {
        height: 40 * s, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          nod(q)
          look(q)
          const beat = Math.sin(q.time * 2.6)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 + beat * 0.08 + q.hop * 0.02 - a * 0.3), -0.4 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6) })
          // 体が傾いても、月は頭の真上に残す。一緒に傾けると、頭に重なってかぶり物に見える
          const level = sky.quaternion.copy(k.root.quaternion).invert()
          // 大技の溜めで玉を掲げる間は、三日月の口を上へ向け、両端の上に玉を浮かせる。
          // 月を太らせて玉を抱かせると、頭と同じ大きさの丸が積み重なって、頭が2つあるように見える
          const full = THREE.MathUtils.smoothstep(orb.position.y / s, 28, 42)
          moon.rotation.set(-0.96, 0, full * 1.12)
          moon.position.copy(head.position).applyQuaternion(k.root.quaternion).add(lean.set(0, 21 + Math.sin(q.time * 2.1) * 0.8 + full * 2, -8).multiplyScalar(s))
          moon.scale.setScalar(1 + full * 0.25)
          spot.set(9.9, 4.8, 0).applyEuler(moon.rotation).multiplyScalar(moon.scale.x * s).add(moon.position).applyQuaternion(level).sub(orb.position).divideScalar(orb.scale.x)
          // ふだんは、画面で体の横に浮かべる。体の前だと、胸のボタンや鼻に見える。打つ時だけ正面へ出す
          const right = Math.cos(k.root.rotation.y)
          if (Math.abs(right) > 0.25) hand = Math.sign(right)
          pearl.position.set(slide.step(hand, q.dt) * 16, 35, 3).applyQuaternion(level).sub(lean.set(13, 24, 0)).multiplyScalar(s * (1 - Math.max(0, q.swing))).lerp(spot, full)
        },
      }
    }
  }
}
