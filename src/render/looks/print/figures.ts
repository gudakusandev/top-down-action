import * as THREE from 'three'
import type { Form } from '../../../sim/types.ts'
import type { AddOptions, Figure, Kit } from '../../figure.ts'
import { Outline, type Skin } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { Keyline, Paper, Sheet, type V3 } from './paper.ts'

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
  const eye = k.skin([paper, paper, paper, paper, paper])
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
      s.disc(p, n.toArray(), w, h, 6, 4).disc(q, n.toArray(), w * 0.5, h * 0.56, 4, 1)
    }
    k.add(s.build(), eye, [0, 0, 0], { line: false, cast: false, parent })
  }
  const turn = turning(k.root)

  switch (form.look.shape) {
    case 'ball': { // 葉の裾をひろげた、つぼみのような体。こぶしと角は欠けた石
      const s = form.radius / 14
      put(new Sheet().loft([{ y: 0, r: 9 * s }, { y: 8 * s, r: 12.4 * s }, { y: 16 * s, r: 12 * s }, { y: 22.5 * s, r: 7.4 * s }, { y: 25 * s, r: 2.4 * s, x: -1 * s }], 7, PI / 7, { ink: (i, j) => [i === 2 && (j === 1 || j === 4), false] }), k.main, [0, 0, 0], false)
      const skirt = k.joint([-1 * s, 14.5 * s, 0])
      const leaves = new Sheet()
      for (const a of [1.92, 2.52, PI, -2.52, -1.92]) leaves.blade([polar(a, 9 * s, 2.5 * s), polar(a, 13.4 * s, -1.5 * s), polar(a, 16 * s, -7 * s), polar(a, 19 * s, -11.5 * s)], [2.6 * s, 6.4 * s, 5.4 * s, 0], 1.4 * s, [2, 1])
      put(leaves, k.main, [0, 0, 0], true, { parent: skirt })
      const sprout = k.joint([-4 * s, 23 * s, 0])
      const top = new Sheet()
      for (const d of [-1, 1]) top.blade([[0, 0, 1 * s * d], [-4 * s, 5.5 * s, 4 * s * d], [-11 * s, 7 * s, 8 * s * d], [-18 * s, 3 * s, 10 * s * d]], [1.4 * s, 4 * s, 3.8 * s, 0], 1.3 * s, d > 0 ? [3, 2] : [2, 3])
      put(top, k.main, [0, 0, 0], true, { parent: sprout, cast: false })
      put(new Sheet().blade([[3 * s, 21.5 * s, 0], [10 * s, 25.5 * s, 0], [17 * s, 36 * s, 0]], [3.3 * s, 2.8 * s, 0], 2.7 * s, [3, 2]), k.sub, [0, 0, 0], true, { cast: false })
      eyes([7.4 * s, 18.6 * s, 8.2 * s], [0.9, 0.95, 1], 3 * s, 3.5 * s)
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
        // 振り上げたこぶしは、目に重ならないよう頭の上で寄せる。置く場所は共通の動きが決めるので、内側だけをずらす
        parts.forEach((p, i) => {
          const up = Math.min(1, Math.max(0, p.position.y / s - 9) / 8)
          p.children[0].position.set(-4 * up, 8 * up, (i ? -4 : 4) * up).multiplyScalar(s)
        })
      } }
    }
    case 'small': { // 背の割れ目がはっきりした小さな虫。触角は横へ反り、尾の先は三日月
      const body = { ink: (i: number, j: number): [boolean, boolean] => [i > 0 && j === 3, i === 2 && (j === 1 || j === 4)] }
      put(new Sheet().loft([{ y: 0, r: 4.8, x: -0.5 }, { y: 4.8, r: 7.6, x: -0.5 }, { y: 9.6, r: 6.6 }, { y: 13.6, r: 2.6, x: 1 }], 6, 0, body), k.main, [0, 0, 0], false)
      const feel = k.joint([2.6, 12.4, 0])
      const horns = new Sheet()
      for (const d of [-1, 1]) horns.blade([[0, 0, 1.6 * d], [1.5, 3.5, 4 * d], [2, 4.6, 7.4 * d], [5, 3, 10 * d]], [1.3, 1.3, 1, 0], 0.8, [1, 2])
      put(horns, k.main, [0, 0, 0], false, { parent: feel, cast: false })
      eyes([5.1, 9.4, 4.3], [1, 1, 0.8], 2.3, 3)
      const tail = put(crescent(5.6, 4.3, 2.4, 1.2, 8), k.sub, [-7.5, 5, 0], true)
      const [tip, yaw] = [lag(130, 8), lag(110, 8)]
      return { height: 15, parts: [tail], sway: (w) => {
        feel.rotation.z = tip(w.speed * 0.7 + w.swing * 0.5 - w.stretch + Math.sin(w.time * 3.4) * 0.12, w.dt)
        feel.rotation.y = yaw(-turn(w.dt) * 0.9, w.dt)
        // 三日月は、いつも背を外へ向ける
        tail.rotation.set(0.35, PI - Math.atan2(tail.position.z, tail.position.x), 0.3)
      } }
    }
    case 'huge': { // 峰を背負った岩。首を低く出し、草の蓑を引きずる
      ;(k.main as Paper).carve()
      // 頭と角は、彫り目のない明るい石にして、胴から浮かせる
      const [, dark, mid, lit, chalk] = palette.species.stone
      const face = k.skin([dark, mid, lit, chalk, chalk])
      const bone = k.skin([mid, lit, chalk, paper, paper])
      const shell = new Sheet()
        .loft([{ y: 0, r: 32, x: -4 }, { y: 11, r: 38.5, x: -4 }, { y: 26, r: 35, x: -4 }, { y: 37, r: 24, x: -6 }], 9, 0.2, { top: 2, paint: (i) => (i === 2 ? 2 : 0), ink: (i, j) => [i === 1 ? j % 3 === 0 : i === 2 && j % 3 === 1, i === 1 && j % 2 === 0] })
      const peaks: [number, number, number, number, number, number][] = [[-8, -2, 20, 58, 6, 0.3], [-20, 17, 13, 45, 5, 0.9], [-19, -19, 14, 48, 5, 0.1], [9, 13, 10, 43, 5, 0.5], [10, -14, 9, 41, 5, 1.1]]
      const moss = new Sheet()
      for (const [x, z, r, y, n, a] of peaks) {
        const low = Math.max(24, y - r * 1.5)
        shell.loft([{ y: low, r, x, z }, { y: y - 1, r: r * 0.28, x, z }], n, a, { ink: (_, j) => [j % 2 === 0, false] })
        cap(moss, x, z, r, low, y, n, a)
      }
      put(shell, k.main, [0, 0, 0], false)
      put(moss, k.sub, [0, 0, 0], true)
      const neck = k.joint([24, 20, 0])
      put(new Sheet().loft([{ y: -13, r: 9, x: 6 }, { y: -4, r: 14.5, x: 7, sz: 1.06 }, { y: 7, r: 12.5, x: 6, sz: 1.06 }, { y: 13, r: 6.5, x: 3 }], 7, PI / 7, { ink: (i, j) => [i === 1 && (j === 1 || j === 4), false] }), face, [0, 0, 0], true, { parent: neck })
      const horns = new Sheet()
      for (const d of [-1, 1]) horns.blade([[-3, 10, 7 * d], [-3, 19, 15 * d], [3, 30, 20 * d], [13, 39, 18 * d]], [4.4, 4.4, 3.2, 0], 3, d > 0 ? [3, 1] : [2, 1], { rib: true })
      put(horns, bone, [0, 0, 0], true, { parent: neck })
      eyes([16.4, 7, 10], [1, 0.9, 0.85], 4.8, 5.2, neck)
      const cloak = k.joint([-4, 27, 0])
      const grass = new Sheet()
      for (let i = 0; i < 13; i++) {
        const a = PI + (i - 6) * 0.335
        const long = i % 2 ? 1 : 0.86
        grass.blade([polar(a, 31, 1), polar(a, 39, -6), polar(a, 45 * (0.5 + long * 0.5), -16), polar(a, 48 * long, -24)], [2.5, 6.6, 5.6, 0], 1.8, [3, 2], { rib: true })
      }
      put(grass, k.sub, [0, 0, 0], true, { parent: cloak })
      const parts = [-1, 1].map((d) => {
        const arm = k.joint([26, 9, 33 * d])
        // 置く場所は共通の動きが決めるので、顔から離す分は内側の入れ物でずらす
        const foot = k.joint([0, 0, 5 * d], arm)
        put(new Sheet().loft([{ y: -9, r: 11 }, { y: -2, r: 13.5 }, { y: 7, r: 9, x: -1 }], 6, 0.3, { ink: (i, j) => [i === 0 && j % 2 === 0, i === 0] }), k.main, [0, 0, 0], true, { parent: foot })
        const tuft = new Sheet()
        for (const a of [1.6, 3.1, 4.6]) tuft.blade([polar(a, 2, 7.5), polar(a, 6, 7.5), polar(a, 11, 3)], [2.4, 3.4, 0], 1.2, [3, 2])
        put(tuft, k.sub, [0, 0, 0], true, { parent: foot })
        return arm
      })
      const [hem, nod, yaw] = [lag(60, 6), lag(50, 7), lag(40, 6)]
      return { height: 54, parts, sway: (w) => {
        const r = turn(w.dt)
        cloak.scale.y = 1 - hem(w.speed * 0.3 + w.stretch * 1.3 + Math.sin(w.time * 1.3) * 0.05, w.dt)
        neck.rotation.z = nod(w.swing * 0.16 + Math.sin(w.time * 1.1) * 0.035, w.dt)
        neck.rotation.y = yaw(r * 0.5, w.dt)
        cloak.rotation.y = -neck.rotation.y * 0.5
        // 振り上げた前足は、顔の前を空けて後ろへ引く
        for (const p of parts) p.children[0].position.x = -12 * Math.min(1, Math.max(0, p.position.y - 9) / 40)
      } }
    }
    default: { // 折り紙の衣を着た、背の高い月。頭の後ろに三日月の輪、背に虫の羽
      const s = form.radius / 14
      put(new Sheet().loft([{ y: 0, r: 10.4 * s }, { y: 5 * s, r: 10.2 * s }, { y: 14 * s, r: 7.2 * s }, { y: 23 * s, r: 4.6 * s }, { y: 26 * s, r: 6.4 * s, x: 1 * s }, { y: 31 * s, r: 8.6 * s, x: 1.4 * s }, { y: 36.5 * s, r: 6 * s, x: 0.3 * s }, { y: 38.5 * s, r: 2 * s, x: -0.5 * s }], 6, PI / 6, { paint: (i, j) => i === 0 ? (j % 2 ? 3 : 1) : 0, ink: (i, j) => [i === 1 || (i === 2 && j % 2 === 0), i === 0 || i === 3] }), k.main, [0, 0, 0], false)
      const ring = k.joint()
      put(crescent(14 * s, 11.7 * s, 5.4 * s, 1.5 * s, 14), k.main, [0, 0, 0], false, { parent: ring, cast: false })
      const feel = k.joint([2 * s, 37 * s, 0])
      const horns = new Sheet()
      for (const d of [-1, 1]) horns.blade([[0, -1 * s, 2 * s * d], [-1 * s, 4 * s, 4.6 * s * d], [3 * s, 7 * s, 8 * s * d]], [1.3 * s, 1.5 * s, 0], 0.9 * s, [2, 3])
      put(horns, k.sub, [0, 0, 0], false, { parent: feel, cast: false })
      const wings = k.joint([-3.5 * s, 23 * s, 0])
      const fan = new Sheet()
      for (const d of [-1, 1]) {
        fan.blade([[0, 0, 1.5 * s * d], [-5 * s, -1 * s, 7 * s * d], [-9 * s, -6 * s, 13 * s * d], [-11 * s, -14 * s, 17 * s * d]], [1.4 * s, 5 * s, 5 * s, 0], 1.1 * s, d > 0 ? [2, 3] : [3, 2], { rib: true })
        fan.blade([[0, -3 * s, 1 * s * d], [-6 * s, -9 * s, 4.5 * s * d], [-11 * s, -18 * s, 6 * s * d]], [1.4 * s, 3.4 * s, 0], 1 * s, d > 0 ? [1, 2] : [2, 1])
      }
      put(fan, k.sub, [0, 0, 0], true, { parent: wings, cast: false })
      eyes([6.6 * s, 32.4 * s, 5.6 * s], [1, 0.9, 0.85], 2.9 * s, 3.5 * s)
      const orb = k.joint([13 * s, 24 * s, 0])
      const gem = put(new Sheet().loft([{ y: -5.4 * s, r: 0 }, { y: 0, r: 5 * s }, { y: 5.4 * s, r: 0 }], 4, 0, { ink: () => [true, true] }), k.sub, [0, 0, 0], true, { parent: orb })
      const [flap, yaw, tilt] = [lag(110, 8), lag(80, 7), lag(70, 8)]
      return { height: 38 * s, parts: [orb], sway: (w) => {
        const r = turn(w.dt)
        wings.rotation.z = -flap(w.speed * 0.5 + Math.max(0, -w.swing) * 0.5 - w.stretch + Math.sin(w.time * 1.7) * 0.07, w.dt)
        wings.rotation.y = yaw(-r * 0.9, w.dt)
        feel.rotation.z = wings.rotation.z * 0.8
        hang(ring, k.root.rotation.y, 31 * s, 5 * s, tilt(w.speed * 0.3 - w.swing * 0.25 + Math.sin(w.time * 1.2) * 0.06, w.dt))
        // 玉は、ふだんは胸の前に浮かべ、大技の溜めでは頭の上に掲げる。置く場所は共通の動きが決めるので、顔に重なる分だけ内側でずらす
        const up = Math.min(1, Math.max(0, orb.position.y / s - 26) / 6)
        const far = Math.hypot(orb.position.x, orb.position.z)
        const out = (1 - up) * Math.max(0, 15 * s / Math.max(far, 1) - 1)
        gem.position.set(orb.position.x * out, up * 15 * s - (1 - up) * orb.position.y * 0.4, orb.position.z * out).divideScalar(orb.scale.x)
        gem.scale.setScalar(1 - up * 0.35)
        gem.rotation.y = w.time * 0.9
      } }
    }
  }
}

const AXIS = new THREE.Vector3()
const SPIN = new THREE.Quaternion()
/**
 * 切り紙の月を、頭の後ろに掛ける。どちらを向いても三日月に見えるよう、いつも画面へ面を向ける。
 * 口は上を向き、体の向く側へ傾く。yaw: 体の向き / y: 高さ / back: 頭から奥へ離す分
 */
function hang(o: THREE.Object3D, yaw: number, y: number, back: number, swing: number): void {
  o.position.set(Math.sin(yaw) * back, y, -Math.cos(yaw) * back)
  const open = Math.atan2(0.35, Math.cos(yaw)) + swing
  o.quaternion.setFromAxisAngle(AXIS.set(Math.cos(yaw), 0, Math.sin(yaw)), 0.5).multiply(SPIN.setFromAxisAngle(AXIS.set(0, 1, 0), open - yaw))
}

/** 寝かせた三日月。背は -x、先は +x を向く。半径 outer の円から、shift だけずらした半径 inner の円を切り抜く */
function crescent(outer: number, inner: number, shift: number, thick: number, n: number): Sheet {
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
