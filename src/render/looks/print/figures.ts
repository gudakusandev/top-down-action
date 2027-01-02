import * as THREE from 'three'
import type { Form } from '../../../sim/types.ts'
import type { AddOptions, Figure, Kit } from '../../figure.ts'
import { Outline, type Skin } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { Keyline, Sheet, type V3 } from './paper.ts'

/** 遅れてついてくる値。葉や羽が、体の動きのあとからゆれる */
function lag(stiff: number, damp: number): (goal: number, dt: number) => number {
  let x = 0
  let v = 0
  return (goal, dt) => {
    const h = Math.min(dt, 1 / 30)
    v += ((goal - x) * stiff - v * damp) * h
    x += v * h
    return x
  }
}

/** 体の向きの変わる速さ。Sway には無いので、体の入れ物から読む */
function turning(root: THREE.Object3D): (dt: number) => number {
  let was = root.rotation.y
  return (dt) => {
    const d = root.rotation.y - was
    was = root.rotation.y
    return Math.max(-1, Math.min(1, Math.atan2(Math.sin(d), Math.cos(d)) / Math.max(dt, 1e-3) / 8))
  }
}

const PI = Math.PI
/** 前を 0 とした角度 a、中心からの距離 r、高さ y の点 */
const polar = (a: number, r: number, y: number, x = 0): V3 => [x + Math.cos(a) * r, y, Math.sin(a) * r]

export function makeFigure(form: Form, k: Kit, palette: Palette): Figure {
  const paper = palette.species.moon[4]
  const [black, dark, mid, lit, chalk] = palette.species.stone
  const eye = k.skin([paper, paper, paper, paper, paper])
  eye.transparent = true // 足元の輪は体に透けて重なる。目だけはその後に描いて、濁らせない
  const keys = new Map<Skin, Keyline>()
  /** 形を1つ足す。key: 体の上に重なった所を、墨で縁取る */
  const put = (s: Sheet, skin: Skin, at: V3, key: boolean, o: AddOptions = {}): THREE.Mesh => {
    const m = k.add(s.build(), skin, at, o)
    // 味方・敵の色の輪郭は、体の外だけに出す。体の中の境目は墨で描くため
    for (const c of m.children as THREE.Mesh[]) {
      if (!(c.material instanceof Outline)) continue
      c.renderOrder = 0.4
      Object.assign(c.material, { stencilWrite: true, stencilRef: k.main.stencilRef, stencilFunc: THREE.NotEqualStencilFunc })
    }
    if (!key) return m
    const mat = keys.get(k.main) ?? new Keyline(k.main)
    keys.set(k.main, mat)
    const line = new THREE.Mesh(m.geometry, mat)
    line.renderOrder = 0.5
    m.add(line)
    return m
  }
  /** 墨の目に、紙の色の瞳。明るい体でも暗い体でも読める */
  const eyes = (at: V3, to: V3, w: number, h: number, parent?: THREE.Object3D): void => {
    const s = new Sheet()
    for (const d of [-1, 1]) {
      const n = new THREE.Vector3(to[0], to[1], to[2] * d).normalize()
      const p: V3 = [at[0], at[1], at[2] * d]
      const q: V3 = [p[0] + n.x * 0.5, p[1] + n.y * 0.5, p[2] + n.z * 0.5]
      s.disc(p, n.toArray(), w, h, 6, 4).disc(q, n.toArray(), w * 0.52, h * 0.56, 6, 3)
    }
    k.add(s.build(), eye, [0, 0, 0], { line: false, cast: false, parent }).renderOrder = 5.5
  }
  const turn = turning(k.root)

  switch (form.look.shape) {
    case 'ball': { // 葉の裾をひろげた、つぼみのような体。こぶしと角は欠けた石
      const s = form.radius / 14
      put(new Sheet().loft([{ y: 0, r: 9 * s }, { y: 8 * s, r: 12.4 * s }, { y: 16 * s, r: 12 * s }, { y: 22.5 * s, r: 7.4 * s }, { y: 25 * s, r: 2.4 * s, x: -1 * s }], 7, PI / 7, { ink: (i, j) => [i === 2 && (j === 1 || j === 4), false] }), k.main, [0, 0, 0], false)
      const skirt = k.joint([-1 * s, 14.5 * s, 0])
      const leaves = new Sheet()
      for (const a of [2.3, 2.72, PI, -2.72, -2.3]) leaves.blade([polar(a, 9 * s, 2.5 * s), polar(a, 13.4 * s, -1.5 * s), polar(a, 16 * s, -7 * s), polar(a, 19 * s, -11.5 * s)], [2.6 * s, 6.4 * s, 5.4 * s, 0], 1.4 * s, [2, 1])
      put(leaves, k.main, [0, 0, 0], true, { parent: skirt })
      const sprout = k.joint([-4 * s, 23 * s, 0])
      const top = new Sheet()
      for (const d of [-1, 1]) top.blade([[0, 0, 1 * s * d], [-3 * s, 8 * s, 3 * s * d], [-8.5 * s, 13 * s, 5.5 * s * d], [-16 * s, 13.5 * s, 7 * s * d]], [1.4 * s, 4 * s, 3.8 * s, 0], 1.3 * s, d > 0 ? [3, 2] : [2, 3])
      put(top, k.main, [0, 0, 0], true, { parent: sprout, cast: false })
      // 角は、奥のこぶしと重なっても分かるよう、こぶしより一段明るい石にする
      put(new Sheet().blade([[-4 * s, 23 * s, 0], [-3 * s, 32 * s, 0], [5 * s, 46 * s, 0]], [3.5 * s, 3 * s, 0], 2.8 * s, [3, 2]), k.skin([dark, mid, lit, chalk, paper]), [0, 0, 0], true, { cast: false })
      eyes([7.9 * s, 21.4 * s, 4.7 * s], [1, 1.5, 0.45], 3 * s, 3.8 * s)
      const fist = (d: number): Sheet => new Sheet().loft([{ y: -4.8 * s, r: 4 * s, x: 3 * s }, { y: 0.4 * s, r: 6.4 * s, x: 3 * s }, { y: 4.8 * s, r: 4 * s, x: 2.4 * s }], 5, 0.5 * d, { ink: (i, j) => [i === 1 && j === (d > 0 ? 3 : 1), false] })
      const parts = [-1, 1].map((d) => {
        const arm = k.joint([8 * s, 8 * s, 12.5 * s * d])
        put(fist(d), k.sub, [0, 0, 0], true, { parent: arm })
        return arm
      })
      const [hem, tip, yaw] = [lag(120, 9), lag(90, 7), lag(70, 7)]
      return { height: 25 * s, parts, sway: (w) => {
        const r = turn(w.dt)
        skirt.scale.y = 1 - hem(w.speed * 0.5 + w.stretch * 1.1 + Math.sin(w.time * 1.9) * 0.07, w.dt)
        sprout.rotation.z = tip(w.speed * 0.45 + w.swing * 0.45 - w.stretch * 1.4 + Math.sin(w.time * 2.3) * 0.09, w.dt)
        sprout.rotation.y = yaw(-r * 1.3 + Math.sin(w.time * 1.5) * 0.07, w.dt)
        // こぶしは目に重ならないよう、ふだんは低く前に置き、振り上げたら頭の上で寄せる。突き出す時は、届く所より先に見えないよう前へのずらしを減らす
        parts.forEach((p, i) => {
          const up = Math.min(1, Math.max(0, p.position.y / s - 9) / 8)
          const out = Math.min(1, Math.max(0, p.position.x / s - 10) / 8)
          p.children[0].position.set((7.5 - 4.5 * out) * (1 - up) - 4 * up, 10.5 * up - 3, (i ? -1 : 1) * 3).multiplyScalar(s)
        })
      } }
    }
    case 'small': { // 背の割れ目がはっきりした小さな虫。触角は横へ反り、尾の先は三日月
      const body = { ink: (i: number, j: number): [boolean, boolean] => [i > 0 && j === 3, false] }
      put(new Sheet().loft([{ y: 0, r: 4.8, x: -0.5 }, { y: 4.5, r: 7.7, x: -0.5 }, { y: 8.5, r: 7.3, x: 0.2 }, { y: 13.8, r: 2.6, x: -0.5 }], 7, PI / 7, body), k.main, [0, 0, 0], false)
      const feel = k.joint([0, 12.6, 0])
      const horns = new Sheet()
      for (const d of [-1, 1]) horns.blade([[0, 0, 1.6 * d], [-0.5, 3.5, 4 * d], [-1.5, 4.8, 7.2 * d], [-0.5, 4, 10.5 * d]], [1.3, 1.3, 1, 0], 0.8, [1, 2])
      put(horns, k.main, [0, 0, 0], false, { parent: feel, cast: false })
      eyes([5.1, 11, 3], [1, 1.05, 0.4], 2.4, 3)
      const tail = put(crescent(5.6, 4.3, 2.4, 1.2, 8), k.sub, [-7.5, 5, 0], true)
      const [tip, yaw] = [lag(130, 8), lag(110, 8)]
      return { height: 15, parts: [tail], sway: (w) => {
        feel.rotation.z = tip(w.speed * 0.7 + w.swing * 0.5 - w.stretch + Math.sin(w.time * 3.4) * 0.12, w.dt)
        feel.rotation.y = yaw(-turn(w.dt) * 0.9, w.dt)
        // 三日月は、いつも背を外へ向ける
        tail.rotation.set(0.35, PI - Math.atan2(tail.position.z, tail.position.x), 0.3)
      } }
    }
    case 'huge': { // 峰を背負った岩。首を低く出し、草の蓑を引きずる。暗い胴、明るい頭、白い角の3つに分ける
      const rock = k.skin([black, black, dark, mid, mid])
      const face = k.skin([dark, mid, lit, chalk, chalk])
      const bone = k.skin([mid, lit, chalk, paper, paper])
      const shell = new Sheet().loft([{ y: 0, r: 32, x: -4 }, { y: 11, r: 38.5, x: -4 }, { y: 26, r: 35, x: -4 }, { y: 37, r: 24, x: -6 }], 9, 0.2)
      const moss = new Sheet()
      for (const [x, z, r, y, n, a] of [[-10, 0, 23, 60, 6, 0.3], [-20, 20, 15, 47, 5, 0.9], [-20, -20, 15, 49, 5, 0.1]]) {
        const low = Math.max(24, y - r * 1.5)
        shell.loft([{ y: low, r, x, z }, { y: y - 1, r: r * 0.28, x, z }], n, a)
        cap(moss, x, z, r, low, y, n, a)
      }
      put(shell, rock, [0, 0, 0], false)
      put(moss, k.sub, [0, 0, 0], true)
      const neck = k.joint([24, 20, 0])
      put(new Sheet().loft([{ y: -12, r: 9, x: 7 }, { y: -3, r: 15, x: 8 }, { y: 6, r: 13.5, x: 6 }, { y: 12, r: 7, x: 1 }], 7, PI / 7), face, [0, 0, 0], true, { parent: neck })
      // 角は横へ張り出してから前へ曲げる。見下ろすと頭の左右に分かれ、顔に重ならない
      const horns = new Sheet()
      for (const d of [-1, 1]) horns.blade([[1, 6, 9 * d], [1, 10, 21 * d], [9, 14, 28 * d], [23, 19, 25 * d]], [5, 4.8, 3.6, 0], 3, d > 0 ? [3, 2] : [2, 3])
      put(horns, bone, [0, 0, 0], true, { parent: neck })
      eyes([15, 9.4, 6.2], [1, 1.7, 0.4], 4.6, 5.8, neck)
      const cloak = k.joint([-4, 27, 0])
      const grass = new Sheet()
      for (let i = 0; i < 11; i++) {
        const a = PI + (i - 5) * 0.38
        const long = i % 2 ? 1 : 0.86
        grass.blade([polar(a, 31, 1), polar(a, 39, -6), polar(a, 45 * (0.5 + long * 0.5), -16), polar(a, 48 * long, -24)], [3, 7.6, 6.6, 0], 1.8, [3, 2])
      }
      put(grass, k.sub, [0, 0, 0], true, { parent: cloak })
      const parts = [-1, 1].map((d) => {
        const arm = k.joint([26, 9, 33 * d])
        // 置く場所は共通の動きが決めるので、顔から離す分は内側の入れ物でずらす
        const foot = k.joint([0, 0, 5 * d], arm)
        put(new Sheet().loft([{ y: -9, r: 11 }, { y: -2, r: 13.5 }, { y: 7, r: 9, x: -1 }], 6, 0.3), k.main, [0, 0, 0], true, { parent: foot })
        return arm
      })
      const [hem, nod, yaw] = [lag(60, 6), lag(50, 7), lag(40, 6)]
      return { height: 54, parts, sway: (w) => {
        const r = turn(w.dt)
        cloak.scale.y = 1 - hem(w.speed * 0.3 + w.stretch * 1.3 + Math.sin(w.time * 1.3) * 0.05, w.dt)
        neck.rotation.z = nod(w.swing * 0.16 + Math.sin(w.time * 1.1) * 0.035, w.dt)
        neck.rotation.y = yaw(r * 0.5, w.dt)
        cloak.rotation.y = -neck.rotation.y * 0.5
        // 前足は角と離れるよう少し後ろに置き、顔の前を払う時は前へ出して、目に重ねない。伸び切る所では、届く所より先に見えないよう戻す
        for (const p of parts) p.children[0].position.x = -10 + 20 * Math.min(1, Math.max(0, p.position.x - 30) / 14) - 10 * Math.min(1, Math.max(0, p.position.x - 48) / 12)
      } }
    }
    default: { // 折り紙の衣を着た、背の高い月。頭のまわりに三日月の輪、背に虫の羽
      const s = form.radius / 14
      put(new Sheet().loft([{ y: 0, r: 10.4 * s }, { y: 5 * s, r: 10.2 * s }, { y: 14 * s, r: 7.2 * s }, { y: 23 * s, r: 4.6 * s }, { y: 25.5 * s, r: 6.4 * s, x: 1 * s }, { y: 30 * s, r: 8.8 * s, x: 1.6 * s, sz: 1.14 }, { y: 36.5 * s, r: 5.2 * s, x: -0.8 * s, sz: 1.2 }, { y: 38.5 * s, r: 1.6 * s, x: -1.2 * s }], 6, PI / 6, { paint: (i, j) => i === 0 ? (j % 2 ? 3 : 1) : 0, ink: (i, j) => [i === 1 || (i === 2 && j % 2 === 0), i === 0 || i === 3] }), k.main, [0, 0, 0], true)
      // 月は頭に付けて寝かせる。見下ろすカメラからは、どちらを向いても三日月に見え、体と一緒に回る
      const ring = k.joint([-3 * s, 33 * s, 0])
      put(crescent(14.5 * s, 12 * s, 4.6 * s, 1.4 * s, 14, true), k.main, [0, 0, 0], false, { parent: ring, cast: false })
      const wings = k.joint([-3.5 * s, 19 * s, 0])
      const fan = new Sheet()
      for (const d of [-1, 1]) {
        fan.blade([[0, 0, 1.5 * s * d], [-5 * s, -1 * s, 7 * s * d], [-9 * s, -6 * s, 13 * s * d], [-11 * s, -14 * s, 17 * s * d]], [1.4 * s, 5 * s, 5 * s, 0], 1.1 * s, d > 0 ? [2, 3] : [3, 2], { rib: true })
        fan.blade([[0, -3 * s, 1 * s * d], [-6 * s, -9 * s, 4.5 * s * d], [-11 * s, -18 * s, 6 * s * d]], [1.4 * s, 3.4 * s, 0], 1 * s, d > 0 ? [1, 2] : [2, 1])
      }
      put(fan, k.sub, [0, 0, 0], true, { parent: wings, cast: false })
      eyes([7.1 * s, 33.6 * s, 3.9 * s], [1, 1.35, 0.4], 2.5 * s, 3.4 * s)
      const orb = k.joint([13 * s, 24 * s, 0])
      const gem = put(new Sheet().loft([{ y: -5 * s, r: 2 * s }, { y: -1.6 * s, r: 5 * s }, { y: 2 * s, r: 5 * s }, { y: 5.4 * s, r: 2 * s }], 6, 0), k.sub, [0, 0, 0], true, { parent: orb, cast: false })
      const [flap, yaw, tilt] = [lag(110, 8), lag(80, 7), lag(70, 8)]
      return { height: 38 * s, parts: [orb], sway: (w) => {
        const r = turn(w.dt)
        // 溜める間は羽をたたみ、撃つ時にひろげる。頭と玉のまわりを空けるため
        wings.rotation.z = -flap(w.speed * 0.5 + w.swing * 0.45 + Math.sin(w.time * 1.7) * 0.07, w.dt)
        wings.rotation.y = yaw(-r * 0.9, w.dt)
        ring.rotation.set(0, wings.rotation.y * 0.3, -0.22 - tilt(w.swing * (w.swing < 0 ? 0.28 : 0.12) + Math.sin(w.time * 1.2) * 0.05, w.dt))
        // 玉は、ふだんは胸の前に浮かべ、大技の溜めでは月より高く掲げる。置く場所は共通の動きが決めるので、足りない分だけ内側でずらす
        const up = Math.min(1, Math.max(0, orb.position.y / s - 26) / 6)
        const far = Math.hypot(orb.position.x, orb.position.z)
        const out = (1 - up) * Math.max(0, 15 * s / Math.max(far, 1) - 1)
        gem.position.set(orb.position.x * out - up * 4 * s, up * 48 * s - (1 - up) * orb.position.y * 0.4, orb.position.z * out).divideScalar(orb.scale.x)
        gem.scale.setScalar(1 - up * 0.3)
        gem.rotation.y = w.time * 0.9
      } }
    }
  }
}

/** 寝かせた三日月。背は -x、先は +x を向く。半径 outer の円から、shift だけずらした半径 inner の円を切り抜く。dark: 抜いた所の後ろ半分を、月の欠けた側として墨で埋める */
function crescent(outer: number, inner: number, shift: number, thick: number, n: number, dark = false): Sheet {
  const s = new Sheet()
  const tip = Math.acos((outer * outer - inner * inner + shift * shift) / (2 * shift * outer))
  const at = (i: number): { o: V3; i: V3 } => {
    const a = tip + (i / n) * 2 * (PI - tip)
    const [c, d] = [Math.cos(a), Math.sin(a)]
    const r = shift * c + Math.sqrt(inner * inner - shift * shift * d * d)
    return { o: [c * outer, 0, d * outer], i: [c * r, 0, d * r] }
  }
  const up = (p: V3, y: number): V3 => [p[0], y, p[2]]
  for (let j = 0; j < n; j++) {
    const [a, b] = [at(j), at(j + 1)]
    s.face([up(a.o, thick), up(a.i, thick), up(b.i, thick), up(b.o, thick)], 3)
    s.face([up(a.o, -thick), up(b.o, -thick), up(b.i, -thick), up(a.i, -thick)], 1)
    s.face([up(a.o, -thick), up(a.o, thick), up(b.o, thick), up(b.o, -thick)], 2)
    s.face([up(a.i, -thick), up(b.i, -thick), up(b.i, thick), up(a.i, thick)], 1)
    if (dark && Math.max(a.i[0], b.i[0]) < 1) s.face([a.i, [0, 0, 0], b.i], 4)
  }
  return s
}

/** 峰にかぶさる草。下の縁をぎざぎざに切る */
function cap(s: Sheet, x: number, z: number, r: number, low: number, y: number, n: number, a: number): void {
  const at = (j: number, h: number): V3 => {
    const q = a + (j / n) * PI * 2
    const k = (r + (r * 0.28 - r) * h) * 1.05 + 0.8
    return [x + Math.cos(q) * k, low + (y - 1 - low) * h + 0.8, z + Math.sin(q) * k]
  }
  const top: V3 = [x, y + 2, z]
  for (let j = 0; j < n; j++) {
    s.face([at(j, 1), top, at(j + 1, 1)])
    for (const h of [j, j + 0.5]) s.face([at(h, 0.5), at(h, 1), at(h + 0.5, 1), at(h + 0.5, 0.5), at(h + 0.25, 0.12 + (h % 1) * 0.3)])
  }
}
