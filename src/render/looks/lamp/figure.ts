import * as THREE from 'three'
import type { Form } from '../../../sim/types.ts'
import type { Figure, Kit, Sway } from '../../figure.ts'
import type { Palette } from '../look.ts'
import { ball, blade, crescent, halo, merge, place, prism, rock, seal } from './shapes.ts'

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

/** 5色を1段暗くした組。重なった葉や岩を、同じ種の色のまま見分けさせる */
const deep = (r: string[]): string[] => [r[0], r[0], r[1], r[2], r[3]]

/**
 * 黒い目と、灯りを映した小さな点。暗がりでもどちらを向いているか分かる。
 * 見下ろしなので頭の高い所に置き、斜めを向いても両目が見えるように間をつめる
 */
function eyes(k: Kit, shine: THREE.Material, [x, y]: [number, number], r: number, size: number): void {
  const at = (d: number): [number, number, number] => [x + r * 0.75, y + r * 0.5, r * 0.44 * d]
  k.add(merge([-1, 1].map((d) => place(ball(size, 8, 8), at(d), [0, -0.5 * d, 0.3], [0.8, 1.3, 1]))), k.ink, [0, 0, 0], { line: false, cast: false })
  k.add(merge([-1, 1].map((d) => { const [ex, ey, ez] = at(d); return place(ball(size * 0.44, 6, 5), [ex + size * 0.45, ey + size * 0.85, ez + size * 0.25]) })), shine, [0, 0, 0], { line: false, cast: false })
}

export function lampFigure(p: Palette, form: Form, k: Kit): Figure {
  const s = form.radius / 14
  const main = p.species[form.look.main as keyof Palette['species']]
  const shine = k.skin(Array(5).fill(p.text))
  const parts: THREE.Object3D[] = []
  const sized = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.scale(s, s, s)
  switch (form.look.shape) {
    case 'ball': { // 葉にくるまれた丸い体。頭に石の角、両手は石
      const dark = k.skin(deep(main))
      k.add(sized(place(ball(12.6, 18, 14), [0, 12, 0], [0, 0, 0], [1, 0.9, 1])), k.main, [0, 0, 0])
      // 腰を包む葉。丸のままだと石や玉に見えるので、裾をとがらせる
      k.add(sized(merge(Array.from({ length: 7 }, (_, i) => place(blade(15, 11, 2.4, 6), [Math.cos(i * 0.9 + 0.45) * 5, 2.5, Math.sin(i * 0.9 + 0.45) * 5], [0, -(i * 0.9 + 0.45), 0.1])))), dark, [0, 0, 0])
      // 角は目の後ろに立てる。額から前へ出すと、正面では顔の真ん中の点になる
      k.add(sized(place(prism(0, 4.4, 15, 5), [3.5, 27, 0], [0, 0.3, -0.2])), k.sub, [0, 0, 0])
      eyes(k, shine, [0, 11 * s], 12.4 * s, 2.5 * s)
      // 頭の葉は3枚。2枚だと獣の耳に見える。後ろへ立ててまとめ、先の輪郭線が顔や胸にかからないようにする
      const leaves = [-1, 0, 1].map((d) => {
        const j = k.joint([(d ? -2 : -4) * s, 19.5 * s, 3.4 * s * d])
        k.add(sized(blade(d ? 18 : 20, d ? 10 : 11, 2, -3, 0.55)), k.main, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      // こぶしは外の低い所へ寄せ、両目の前を空ける
      for (const d of [-1, 1]) parts.push(k.add(sized(rock(5.5, 3 + d).translate(0, -1.5, 1.2 * d)), k.sub, [8 * s, 8 * s, 12.5 * s * d]))
      const trail = new Trail()
      return {
        height: 25 * s, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          leaves.forEach((j, i) => { const d = i - 1; j.rotation.set(0, Math.PI + d * (0.62 - a * 0.2), (d ? 0.72 : 0.86) - a * 0.5 + Math.sin(q.time * 2.3 + i) * 0.07) })
        },
      }
    }
    case 'small': { // 羽虫。頭と胴の2つの丸に、横へ開いた広い羽と触角。羽を立てると獣の耳に見える。尾は三日月
      const dark = k.skin(deep(main))
      k.add(merge([
        place(ball(6, 14, 10), [3, 7.4, 0], [0, 0, 0], [1, 0.95, 1.05]),
        ...[-1, 1].map((d) => place(blade(11, 2.6, 2.2, 4, 0.55, 6), [2, 11.5, 2.2 * d], [0, Math.PI - 0.75 * d, 0.95])),
      ]), k.main, [0, 0, 0])
      k.add(place(ball(5, 12, 8), [-4.5, 4.8, 0], [0, 0, 0], [1.25, 0.9, 0.95]), dark, [0, 0, 0])
      eyes(k, shine, [2.8, 7], 6, 1.8)
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-1, 9, 1.8 * d])
        k.add(merge([blade(15, 9.5, 1.2, 1, 0.66, 6), blade(10.5, 7.5, 1.2, 0, 0.6, 6).rotateY(-0.72 * d)]), k.main, [0, 0, 0], { parent: j })
        // 羽の月の紋
        k.add(ball(1.9, 8, 6).scale(1, 0.5, 1), k.sub, [9.6, 1, 0], { parent: j, line: false, cast: false })
        j.rotation.order = 'YZX'
        return j
      })
      parts.push(k.add(crescent(4, 2), k.sub, [-7.5, 5, 0]))
      const trail = new Trail(200, 12)
      return {
        height: 15, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          // 速く動くほど、羽を大きく速く打つ
          const beat = Math.sin(q.time * (16 + q.speed * 26)) * (0.1 + q.speed * 0.3 + Math.min(1, q.hop / 10) * 0.3)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 - a * 0.35), 0.02 + beat - a * 0.2) })
        },
      }
    }
    case 'huge': { // 肩の張った岩山。頭から背へ、とがった岩が連なり、すき間に草が生える
      k.add(merge([
        place(rock(1, 5, 1, 0.07), [-8, 21, 0], [0, 0.3, 0], [34, 27, 35]),
        ...[-1, 1].map((d) => place(rock(1, 9 + d, 0, 0.1), [9, 27, 17 * d], [0, 0.4 * d, 0.2], [20, 19, 18])),
        place(prism(5, 13, 24, 5), [-6, 47, 2], [0.1, 0.4, 0.25]), place(prism(4, 11, 20, 5), [-24, 41, -9], [-0.2, 1, 0.45]), place(prism(4, 10, 18, 5), [-22, 40, 12], [0.25, 0.2, 0.5]),
      ]), k.main, [0, 0, 0])
      // 頭は幅の広い1つの岩。体へ埋まる側では輪郭線を出さない(横に裂けた口に見えるため)
      k.add(seal(place(rock(1, 2, 1, 0.05), [32, 20, 0], [0, 0.2, 0], [17, 14.5, 20]), (x, y) => x < 34 || y > 30), k.main, [0, 0, 0])
      // 目の上に張り出した岩。にらむ顔になり、丸い顔の家畜に見えない
      k.add(merge([-1, 1].map((d) => place(rock(1, 30 + d, 0, 0.1), [41, 35.5, 8.5 * d], [0.5 * d, -0.35 * d, -0.35], [6.5, 3, 8.5]))), k.main, [0, 0, 0], { line: false })
      // 額の角。2つに分けて左右へ寝かせると獣の耳に見えるので、真ん中の1本を太く立てる
      k.add(seal(merge([place(prism(6, 10, 14, 5), [28, 37, 0], [0, 0.3, -0.2]), place(prism(0, 6, 21, 5), [33, 53, 0], [0, 0.3, -0.4])]), (_, y) => y < 38), k.skin([main[1], main[2], main[3], main[4], main[4]]), [0, 0, 0])
      eyes(k, shine, [32, 21.5], 16.5, 4.2)
      // 岩の間の草。固い岩の体の中で、ここだけがゆれる
      const tuft = (long: number, n: number): THREE.BufferGeometry => merge(Array.from({ length: n }, (_, i) => { const c = i - (n - 1) / 2; return place(blade(long * (1.05 - Math.abs(c) * 0.09), 5.5, 3, -long * 0.3, 0.3, 5), [i % 2 ? 3 : -3, -3, c * long * 0.13], [0, Math.PI + c * 0.24, 1.1 - (i % 2) * 0.35]) }))
      const tufts = ([[3, 44, 15, 22], [3, 44, -15, 22], [-17, 43, 0, 24], [-30, 35, 0, 18]] as const).map(([x, y, z, long]) => {
        const j = k.joint([x, y, z])
        // 線は付けない。細い葉ごとに線が出ると、岩の面が読めなくなる
        k.add(tuft(long, 7), k.sub, [0, 0, 0], { parent: j, line: false })
        return j
      })
      for (const d of [-1, 1]) {
        const j = k.joint([26, 9, 33 * d])
        k.add(place(rock(1, 20 + d, 0, 0.09), [0, 0, 0], [0, 0.5 * d, 0], [15, 10.5, 13]), k.main, [0, 0, 0], { parent: j })
        k.add(tuft(13, 5), k.sub, [1, 9, 0], { parent: j, line: false, cast: false })
        parts.push(j)
      }
      const trail = new Trail(70, 6)
      return {
        height: 54, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          tufts.forEach((j, i) => j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, a * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06))
        },
      }
    }
    default: { // 月のような丸い頭と細い体。蛾の羽をまとい、頭のうしろから細い月がのぼる
      const prof = [[0, 0], [9.4, 0.4], [10, 3], [7.4, 10], [4.8, 18], [4, 23], [0, 24]]
      const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x, y)))
      k.add(sized(merge([
        new THREE.LatheGeometry(curve.getPoints(18).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)), 16),
        place(ball(7.4, 16, 12), [0.5, 29.2, 0]),
      ])), k.main, [0, 0, 0])
      // 首まわりの毛。頭と体のくびれを隠し、雪だるまに見えないようにする
      k.add(sized(merge(Array.from({ length: 8 }, (_, i) => place(ball(3, 8, 6), [Math.cos(i * 0.785) * 4.6, 22 + (i % 2) * 0.8, Math.sin(i * 0.785) * 4.6], [0, -i * 0.785, -0.5], [1.5, 0.8, 1])))), k.sub, [0, 0, 0])
      // 満ち欠けの月の輪。どちらを向いても月に見えるように、いつもカメラへ向ける(カメラは回らない)
      // 頭の後ろ上へ離す。頭を囲むと、顔の縁取りやかぶり物に見える
      const ring = k.joint([0, 29 * s, 0])
      k.add(sized(halo(12, 2.3).translate(0, 6, -8)), k.main, [0, 0, 0], { parent: ring, line: false, cast: false })
      ring.rotation.order = 'YXZ'
      eyes(k, shine, [0.5 * s, 29.2 * s], 7.4 * s, 2.1 * s)
      // 触角は頭の後ろへ流し、顔の前を通さない。太いと獣の耳に見えるので、細い柄の先に玉を付ける
      const feelers = k.joint([-5 * s, 34 * s, 0])
      k.add(sized(merge([-1, 1].flatMap((d) => [place(new THREE.CylinderGeometry(0.8, 0.9, 12, 5).translate(0, 6, 0), [0, 0, 1.5 * d], [0.5 * d, 0, 0.65]), place(ball(2.2, 8, 6), [-7, 9, 7 * d])]))), k.sub, [0, 0, 0], { parent: feelers, line: false })
      const wings = [-1, 1].map((d) => {
        const j = k.joint([-2.5 * s, 22.5 * s, 2 * s * d])
        k.add(sized(blade(23, 14, 1.6, -4, 0.66)), k.sub, [0, 0, 0], { parent: j })
        j.rotation.order = 'YZX'
        return j
      })
      const orb = k.joint()
      const pearl = k.joint([0, 0, 0], orb)
      k.add(sized(ball(3.8, 12, 8)), k.sub, [0, 0, 0], { parent: pearl })
      parts.push(orb)
      const trail = new Trail(90, 8)
      return {
        height: 38 * s, parts,
        sway(q) {
          const a = trail.step(drag(q), q.dt)
          const beat = Math.sin(q.time * 2.6)
          wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (0.85 + beat * 0.08 + q.hop * 0.02 - a * 0.3), -0.55 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6) })
          // 大技の溜めでふくらむ玉は、頭の上まで持ち上げる。そのままだと顔をふさぎ、向きが読めない
          pearl.position.y = Math.max(0, orb.scale.x - 1.35) * 17 * s
          feelers.rotation.z = a * 0.4 + Math.sin(q.time * 3.1) * 0.08
          ring.rotation.set(-0.96, -k.root.rotation.y, 0)
          ring.position.y = (29 + Math.sin(q.time * 2.1) * 0.8) * s
        },
      }
    }
  }
}
