import * as THREE from 'three'
import type { Figure, Pose, Sway } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, UP, type V3, deep, drag, eyes, follow, pale } from './parts.ts'
import { aim, blade, crescent, merge, place, prism, rock } from './shapes.ts'
import type { Species } from './look.ts'

/** サブの種の飾り。体と同じく、pose、sway の順に呼ぶ */
interface Trim { pose(q: Pose): void; /** lag: 動きに遅れてなびく角度 */ sway(q: Sway, lag: number): void }

const [dir, curl, side] = [0, 0, 0].map(() => new THREE.Vector3())
const axes = new THREE.Matrix4()
const { smoothstep } = THREE.MathUtils

/** 石。太い角を3本、冠のように立てる。大技の溜めで1本に束ねて掲げ、打つと四方へ開く */
function crown({ k, sub }: Draft): Trim {
  const light = k.skin(pale(sub))
  const horns = ([[-28, 0, 2.3], [-7, -20, 2.1], [-7, 20, 2.1]] as V3[]).map(([x, z, big]) => {
    const j = k.joint([x, 46, z])
    k.add(merge([place(prism(4, 6.2, 9, 5), [0, 5, 0], [0, 0.3, 0]), place(prism(0, 4.3, 10, 5), [-1.9, 13.2, 0], [0, 0.3, 0.42])]).scale(big, big, big), light, [0, 0, 0], { parent: j })
    k.add(rock(7 * big, 9).scale(1, 0.5, 1), k.sub, [0, 0, 0], { parent: j })
    return { j, x, z }
  })
  let [back, out] = [0, 0]
  return {
    pose(q) { [back, out] = q.style === 'slam' ? [q.back, q.out] : [0, 0] },
    sway(_q, lag) {
      const yaw = k.root.rotation.y
      // 奥を向いた時は、背の低い所へずらす。手前に来た角で、顔を隠さない
      const near = Math.max(0, Math.sin(yaw))
      for (const { j, x, z } of horns) {
        const wide = 0.03 * (1 - back) + out * 0.05
        dir.set((x + 11) * wide - lag * 0.2, 1 - out * 0.65, z * wide).applyAxisAngle(UP, yaw)
        // いつも画面の上の側へ傾ける。まっすぐ立てたり手前へ倒したりすると、見下ろしでは短くつぶれる
        dir.z = lerp(dir.z * 0.4 - 0.6, dir.z, out)
        dir.applyAxisAngle(UP, -yaw).normalize()
        // 先は空へ反らせる
        curl.set(0, -1, 0).addScaledVector(dir, dir.y).normalize()
        j.quaternion.setFromRotationMatrix(axes.makeBasis(curl, dir, side.crossVectors(curl, dir)))
        const one = back * (1 - near)
        j.position.set(lerp(x - near * 10, -14, one * 0.9), 46 - near * 10, z * (1 + near * 0.35) * (1 - one * 0.85))
        // 束ねる時は後ろの1本だけを伸ばす。3本とも伸ばすと、先がぎざぎざにつぶれる。奥を向いた時は、頭の左右の2本を伸ばす
        j.scale.setScalar(1 + back * lerp(z ? -0.2 : 0.45, z ? 0.3 : -0.2, near) - out * 0.1)
      }
    },
  }
}

/** 虫。丸い背の左右に、広い羽を垂らしてたたむ。転がる前に大きく開いてふるわせ、転がる間は体に巻き付ける */
function covers({ k }: Draft): Trim {
  // 体の丸みに沿わせる。平らな羽だと、体の向こうの側が帽子のつばに見える
  const g = blade(52, 48, 3, -46, 0.55)
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - p.getZ(i) ** 2 / 60)
  g.computeVertexNormals()
  // 羽の先は体の横へ下ろす。後ろへ伸ばすと、見下ろしでは頭の上に立って、獣の耳に見える
  const wings = [-1, 1].map((d) => {
    const j = k.joint([-1, 65, 3 * d])
    k.add(g.clone(), k.sub, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  let [open, wrap] = [0, 0]
  return {
    pose({ style, back, out }) { [open, wrap] = style === 'roll' ? [back, out] : [0, 0] },
    sway(q, lag) {
      // 横を向いた時は斜め後ろ、手前や奥を向いた時は真横へ開く。どちらも、画面の真上には立てない
      const aside = open * (Math.sin(k.root.rotation.y) ** 2 - 0.6)
      const beat = Math.sin(q.time * 2.6) * 0.03 + Math.sin(q.time * 40) * open * 0.07
      wings.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (1.3 - lag * 0.15 + aside), beat - Math.min(0, lag) * 0.3 + open * 0.4)
        j.scale.x = 1 - wrap * 0.12
      })
    },
  }
}

/** 月。背に大きな三日月を立てる。大技の溜めで頭の上へ掲げ、高く跳ぶほど大きくなる */
function rise({ k, sub }: Draft): Trim {
  const sky = k.joint()
  const moon = k.add(crescent(28, 22, 13, 7), k.skin(pale(sub)), [0, 0, 0], { parent: sky })
  let [back, out] = [0, 0]
  return {
    pose(q) { [back, out] = q.style === 'slam' ? [q.back, q.out] : [0, 0] },
    sway(q, lag) {
      const yaw = k.root.rotation.y
      // どちらを向いても三日月に見えるように、いつもカメラへ向ける(カメラは回らない)
      sky.rotation.y = -yaw
      // 口は、頭のある側の上へ向ける。腹が頭に重ならない
      moon.rotation.set(-0.96, 0, Math.PI / 2 - Math.cos(yaw) * 0.8 * (1 - back) + lag * 0.3)
      // 奥を向いた時は背の低い所へずらし、手前に来た月で顔を隠さない
      const near = Math.max(0, Math.sin(yaw))
      moon.position.set(-17 - near * 17, 66 + back * 22 - out * 8 + Math.sin(q.time * 1.6) * 0.8, 0).applyAxisAngle(UP, yaw)
      moon.scale.setScalar(1 + back * 0.15 + smoothstep(q.hop, 20, 70) * 0.3)
    },
  }
}

const TRIM: Partial<Record<Species, (d: Draft) => Trim>> = { stone: crown, bug: covers, moon: rise }

/** 石。巨大。暗い岩山の前に、明るい岩の大きな頭と、2つの前足 */
export function stoneFigure(draft: Draft): Figure {
  const { k, kind, main, shine } = draft
  const dark = k.skin(deep(main))
  const light = k.skin(pale(main))
  // 転がる型だけは、丸い岩にする
  const round = kind === 'bug'
  // 峰。上に大きな飾りが立つ型では、飾りに場所をゆずる
  const peaks = kind === 'stone' || kind === 'moon' ? [] : [place(prism(0, 13, 32, 5), [-20, 64, -5], [0.06, 0.4, 0.1]), place(prism(0, 8, 18, 5), [-11, 58, -13], [-0.2, 1, 0])]
  // 下が広く、上へ行くほど細い山。上の段は平らにする。見下ろしでは、上の面がいちばん広く見える
  const hill = k.add(round ? place(rock(1, 3, 1, 0.04), [0, 30, 0], [0, 0.3, 0], [38, 31, 40]) : merge([
    place(prism(30, 39, 28, 9), [-3, 14, 0], [0, 0.3, 0]),
    ...[-1, 1].map((d) => place(rock(1, 9 + d, 0, 0.1), [-2, 17, 23 * d], [0, 0.4 * d, 0.2], [22, 18, 18])),
    place(prism(20, 31, 26, 7), [-11, 37, 0], [0, 0.3, 0]),
    ...peaks,
  ]), dark, [0, 0, 0])
  const head = k.joint([23, round ? 39 : 33, 0])
  const size: V3 = [18, 16, 20]
  k.add(place(rock(1, 2, 1, 0.05), [0, 0, 0], [0, 0.2, 0], size), light, [0, 0, 0], { parent: head })
  const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.52, size: 4.4, slant: 0.5, parent: head })
  const tufts: THREE.Object3D[] = []
  if (kind === 'grass') {
    // 段の上だけを草地にする。体の横や首に付けると、毛の生えた獣に見える
    k.add(merge([place(prism(19, 22, 5, 9), [-11, 50, 0], [0, 0.1, 0]), place(rock(1, 4, 0, 0.1), [-11, 34, 27], [0, 0, 0.1], [13, 4, 10]), place(rock(1, 6, 0, 0.1), [-13, 34, -27], [0, 0, 0.1], [12, 4, 9])]), k.sub, [0, 0, 0], { cast: false })
    const tuft = (long: number): THREE.BufferGeometry => merge([0, 1, 2, 3, 4].map((i) => aim(blade(long * (i ? 0.85 : 1.15), 7, 4, 0, 0.35, 5), [0, -2, 0], i ? [Math.cos(i * 1.57 + 0.5) * 0.7, 1, Math.sin(i * 1.57 + 0.5) * 0.7] : [0.01, 1, 0])))
    for (const [x, y, z, long] of [[-2, 51, 8, 18], [-14, 35, 29, 15]]) {
      const j = k.joint([x, y, z])
      k.add(tuft(long), k.sub, [0, 0, 0], { parent: j })
      tufts.push(j)
    }
  }
  const trim = kind && TRIM[kind]?.(draft)
  /** 前足の開き */
  const wide = round ? 26 : 33
  const feet = [-1, 1].map((d) => {
    const j = k.joint()
    // 手の石は外へ寄せる。内側だと、横向きの時に手前の目を隠す
    k.add(place(rock(1, 20 + d, 0, 0.09), [-1, -2, 4 * d], [0, 0.5 * d, 0], [15, 10.5, 13]), k.main, [0, 0, 0], { parent: j })
    return j
  })
  const [trail, nod] = [new Trail(70, 6), follow(head, Math.sqrt(3))]
  return {
    radius: 42, height: round ? 68 : 54,
    pose(q) {
      const { style, back, out, level } = q
      trim?.pose(q)
      const tuck = style === 'roll' ? Math.max(back, out) : 0
      if (round) {
        // ふだんは頭が前に出る分だけ後ろへ寄せ、丸まると回る軸に合わせる
        hill.position.set(-5 + tuck * 5, tuck * 4, 0)
        hill.scale.y = 1 + tuck * 0.15
        head.position.x = 30 - tuck * 11 - (style === 'roll' ? out * 7 : 0)
      }
      feet.forEach((p, i) => {
        const d = i === 0 ? -1 : 1
        let [x, y, z] = [26, 9, wide * d]
        if (style === 'sweep' && i === 0) {
          // 片方の前足で、前をまとめて払う
          const ang = lerp(-0.9, -1.9, back) + out * 2.3
          const far = 42 + out * 30
          x = Math.cos(ang) * far
          z = Math.sin(ang) * far
        } else if (style === 'slam' || style === 'cast') {
          // 前足は体の横で高く上げる。顔の横だと、手前の足が顔に重なる。羽がある型は、羽を突き抜けない高さまで
          x = 26 - back * (round ? 12 : 30) + out * 8
          y = 9 + back * (round ? 16 : 44)
        } else if (style === 'thrust' || style === 'upper') {
          x = 26 - back * 10 + out * 32
          y = 9 + back * 22
          z = d * (wide - out * 24)
        } else if (style === 'throw') {
          x = 26 - back * 26 + out * 22
          y = 9 + back * 34
          z = d * (wide - back * 16 - out * 16)
        } else if (style === 'roll') {
          // 手を体の下へたたむ
          x = 26 - tuck * 14
          z = d * (wide - tuck * 14)
          y = 9 + tuck * 6
        } else if (style === 'guard') {
          // 両手を顔の前で合わせて、受ける
          x = 26 + out * 18
          z = d * (wide - out * 17)
          y = 9 + out * 10
        }
        p.position.set(x, level(x, y), z)
      })
    },
    sway(q) {
      const a = trail.step(drag(q), q.dt)
      nod(q)
      look(q)
      trim?.sway(q, a)
      tufts.forEach((j, i) => j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, a * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06))
    },
  }
}
