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
const undo = new THREE.Quaternion()
const { smoothstep } = THREE.MathUtils

/** 飾りを大技に合わせて動かす強さ。種で決まる大技では少しだけ、固有の大技では大きく動かし、どちらが来るかを形で見分けさせる */
const much = (q: Pose): number => (q.kind === 'own' ? 1 : q.kind === 'big' ? 0.2 : 0)

/** 石。真ん中に太く長い角を1本、左右に短い角を外へ開いて立てる。同じ長さの2本が並ぶと、獣の耳に見える。固有の大技の溜めで1本に束ねて掲げ、打つと左右へ開く */
function crown({ k, sub }: Draft): Trim {
  const light = k.skin(pale(sub))
  const horns = ([[-22, 0, 2.7], [-20, -21, 1.3], [-20, 21, 1.3]] as V3[]).map(([x, z, big]) => {
    const j = k.joint()
    // 左右の角は根元も下げる。奥の側の角の先が、真ん中の角と同じ高さに並ばない
    const y = z ? 39 : 46
    k.add(merge([place(prism(4, 6.2, 9, 5), [0, 5, 0], [0, 0.93, 0]), place(prism(0, 4.3, 10, 5).rotateY(0.63), [-1.9, 13.2, 0], [0, 0.3, 0.42])]).scale(big, big, big), light, [0, 0, 0], { parent: j })
    k.add(rock(7 * big, 9).scale(1, 0.5, 1), k.sub, [0, 0, 0], { parent: j })
    return { j, x, y, z }
  })
  let [back, out] = [0, 0]
  return {
    pose(q) { [back, out] = [q.back * much(q), q.out * much(q)] },
    sway(_q, lag) {
      const yaw = k.root.rotation.y
      // 奥を向いた時は、背の低い所へずらす。手前に来た角で、顔を隠さない。
      // その代わりに左右の角を大きくし、体の外へ張り出す。中に収まると、影絵がほかの石の型と同じになる
      const near = Math.max(0, Math.sin(yaw))
      const apart = near * (1 - back)
      for (const { j, x, y, z } of horns) {
        // 開くのは左右の角だけ。真ん中の1本は、いつも立てておく
        const open = z ? smoothstep(out, 0, 0.6) : 0
        const wide = 0.045 * (1 - back) + open * 0.05 + apart * 0.05
        dir.set(-lag * 0.2, 1 - open * 0.65, z * wide).applyAxisAngle(UP, yaw)
        // いつも画面の上の側へ傾ける。まっすぐ立てたり手前へ倒したりすると、見下ろしでは短くつぶれる
        dir.z = lerp(dir.z * 0.4 - 0.6 - Math.max(0, lag) * 0.4, dir.z, open)
        // 体が前へのめっても、角の先はこちらへ向けない
        dir.applyQuaternion(undo.copy(k.root.quaternion).invert()).normalize()
        // 先は空へ反らせる
        curl.set(0, -1, 0).addScaledVector(dir, dir.y).normalize()
        j.quaternion.setFromRotationMatrix(axes.makeBasis(curl, dir, side.crossVectors(curl, dir)))
        j.position.set(x - near * 10, y - near * 10, z * (1 + apart * 0.5) * (1 - back * 0.6))
        j.scale.setScalar(1 + back * 0.4 + out * (z ? 0.15 : 0.35) + (z ? apart * 0.7 : 0))
      }
    },
  }
}

/** 草。段の上だけを草地にし、頂に低い房を散らし、両肩と背中の外へ葉を垂らす。房が2つだけ並んで立つと、獣の耳や角に見える。固有の大技の溜めで草が長く伸び、打つと外へ倒れる */
function moss({ k, sub }: Draft): Trim {
  const light = k.skin(pale(sub))
  k.add(merge([
    place(prism(18, 22, 7, 9), [-13, 48, 0], [0, 0.1, 0]),
    ...[-1, 1].map((d) => place(rock(1, 5 + d, 0, 0.1), [-12, 33, 33 * d], [0, 0, 0.1], [15, 6, 12])),
    place(rock(1, 7, 1, 0.1), [-31, 31, 0], [0, 0, 0.2], [14, 8, 27]),
  ]), k.sub, [0, 0, 0], { cast: false })
  const tuft = (x: number, z: number, long: number): THREE.BufferGeometry[] => [0, 1, 2, 3, 4].map((i) => aim(blade(long * (i ? 0.85 : 1.15), 7, 4, 0, 0.35, 5), [x, -2, z], i ? [Math.cos(i * 1.57 + 0.5) * 0.7, 1, Math.sin(i * 1.57 + 0.5) * 0.7] : [0.01, 1, 0]))
  /** 並んで外へ垂れる葉。+X へ出す。体の外へ長く出すと、そばに居る小さい型が隠れる */
  const drape = (n: number, long: number): THREE.BufferGeometry[] => Array.from({ length: n }, (_, i) => i - (n - 1) / 2).map((i) => aim(blade(long - Math.abs(i) * 2, 13, 5, -9, 0.6, 5), [0, 1, i * 9], [1, 0, i * 0.16]))
  const tufts = ([
    [[-13, 51, 0], 0, [...tuft(-10, -13, 12), ...tuft(8, -6, 14), ...tuft(-9, 5, 15), ...tuft(4, 15, 12)]],
    [[-12, 36, 32], -Math.PI / 2, drape(3, 17)],
    [[-12, 36, -32], Math.PI / 2, drape(3, 17)],
    [[-30, 34, 0], Math.PI, drape(5, 23)],
  ] as [V3, number, THREE.BufferGeometry[]][]).map(([at, turn, leaves]) => {
    const j = k.joint(at)
    k.add(merge(leaves), turn ? k.sub : light, [0, 0, 0], { rot: [0, turn, 0], parent: j })
    return { j, x: at[0] }
  })
  let [back, out] = [0, 0]
  return {
    pose(q) { [back, out] = [q.back * much(q), q.out * much(q)] },
    sway(q, lag) {
      // 奥を向いた時は、後ろへずらして、伸びも抑える。手前に来た草で、顔を隠さない
      const near = Math.max(0, Math.sin(k.root.rotation.y))
      tufts.forEach(({ j, x }, i) => {
        j.position.x = x - near * 14
        j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, lag * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06 + Math.sin(q.time * 30 + i) * back * 0.06)
        // 垂れる葉は、もとから長い。伸びは半分にする
        const wide = 1 + (back + out * 1.2) * (i ? 0.5 : 1)
        j.scale.set(wide, 1 + back * (3 - near * 1.5) - out * 0.4, wide)
      })
    },
  }
}

/** 転がり出しと転がり終わりの、体の丸まり具合 */
const curled = (out: number): number => smoothstep(out, 0.4, 0.9)

/** 虫。丸い背の左右に、広い羽を垂らしてたたむ。転がる前に大きく開いてふるわせ、転がる間は体に巻き付ける */
function covers({ k }: Draft): Trim {
  // 体の丸みに沿わせる。平らな羽だと、体の向こうの側が帽子のつばに見える
  const g = blade(52, 48, 3, -46, 0.55)
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) - p.getZ(i) ** 2 / 60)
  g.computeVertexNormals()
  // 羽の先は体の横へ下ろす。後ろへ伸ばすと、見下ろしでは頭の上に立って、獣の耳に見える
  const wings = [-1, 1].map((d) => {
    const j = k.joint([-1, 60, 3 * d])
    k.add(g.clone(), k.sub, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  let [open, wrap] = [0, 0]
  return {
    pose({ style, back, out }) { [open, wrap] = style === 'roll' ? [back, curled(out)] : [0, 0] },
    sway(q, lag) {
      // 横を向いた時は斜め後ろ、手前や奥を向いた時は真横へ開く。どちらも、画面の真上には立てない
      const aside = open * (Math.sin(k.root.rotation.y) ** 2 - 0.6)
      const beat = Math.sin(q.time * 2.6) * 0.03 + Math.sin(q.time * 40) * open * 0.07
      wings.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (1.3 - lag * 0.15 + aside), beat - Math.min(0, lag) * 0.15 + open * 0.2 - wrap * 0.2)
        // 丸まった岩に、羽がめり込まない高さ
        j.position.y = 60 + wrap * 19
      })
    },
  }
}

/** 月。背に大きな三日月を立てる。固有の大技の溜めで頭の上へ掲げ、高く跳ぶほど大きくなる */
function rise({ k, sub }: Draft): Trim {
  const sky = k.joint()
  const moon = k.add(crescent(28, 22, 13, 7), k.skin(pale(sub)), [0, 0, 0], { parent: sky })
  let [back, out, big] = [0, 0, 0]
  /** 口が画面の右(1)と左(-1)のどちらへ傾くか。face へ、少し遅れて付いていく */
  let [face, lean] = [1, 1]
  return {
    pose(q) { [back, out, big] = [q.back * much(q), q.out * much(q), much(q)] },
    sway(q, lag) {
      const yaw = k.root.rotation.y
      const turn = Math.cos(yaw)
      if (Math.abs(turn) > 0.1) face = Math.sign(turn)
      lean += (face - lean) * (1 - Math.exp(-q.dt * 10))
      // どちらを向いても三日月に見えるように、いつもカメラへ向ける(カメラは回らない)
      sky.rotation.y = -yaw
      // 口は、頭のある側の上へ向ける。腹が頭に重ならない。真上へは向けない。先が左右にそろうと、2本の角に見える
      moon.rotation.set(-0.96, 0, Math.PI / 2 - lean * (Math.max(0.42, Math.abs(turn) * 0.8) + back * 0.6) + lag * 0.3)
      // 奥を向いた時は背の低い所へずらし、手前に来た月で顔を隠さない
      const near = Math.max(0, Math.sin(yaw))
      moon.position.set(-17 - near * 23, 66 + back * 22 - out * 8 + Math.sin(q.time * 1.6) * 0.8, 0).applyAxisAngle(UP, yaw)
      // 腹を肩の外へ張り出す。体の中に収まると、影絵がほかの石の型と同じになる
      moon.position.x -= lean * near * near * 38
      moon.scale.setScalar(1 + back * 0.15 + out * 0.2 + smoothstep(q.hop, 20, 70) * big * 0.3)
    },
  }
}

const TRIM: Partial<Record<Species, (d: Draft) => Trim>> = { stone: crown, grass: moss, bug: covers, moon: rise }

/** 石。巨大。暗い岩山の前に、明るい岩の大きな頭と、2つの前足 */
export function stoneFigure(draft: Draft): Figure {
  const { k, kind, main, shine } = draft
  const dark = k.skin(deep(main))
  const light = k.skin(pale(main))
  // 転がる型だけは、丸い岩にする
  const round = kind === 'bug'
  // 峰。飾りが付く型では、飾りに場所をゆずる
  const peaks = kind ? [] : [place(prism(0, 13, 32, 5), [-20, 64, -5], [0.06, 0.4, 0.1]), place(prism(0, 8, 18, 5), [-11, 58, -13], [-0.2, 1, 0])]
  // 下が広く、上へ行くほど細い山。上の段は平らにする。見下ろしでは、上の面がいちばん広く見える
  const hill = k.add(round ? place(rock(1, 3, 1, 0.04), [0, 0, 0], [0, 0.3, 0], [38, 31, 40]) : merge([
    place(prism(30, 39, 28, 9), [-3, 14, 0], [0, 0.3, 0]),
    ...[-1, 1].map((d) => place(rock(1, 9 + d, 0, 0.1), [-2, 17, 23 * d], [0, 0.4 * d, 0.2], [22, 18, 18])),
    place(prism(20, 31, 26, 7), [-11, 37, 0], [0, 0.3, 0]),
    ...peaks,
  ]), dark, [0, 0, 0])
  // 丸い岩の裾。底が細いと、床から浮いて見える。転がる間は、岩の中へしまう
  const base = round ? k.add(prism(29, 36, 14, 9), dark, [0, 0, 0]) : null
  const head = k.joint([23, round ? 36 : 33, 0])
  const size: V3 = [18, 16, 20]
  k.add(place(rock(1, 2, 1, 0.05), [0, 0, 0], [0, 0.2, 0], size), light, [0, 0, 0], { parent: head })
  const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.52, size: 4.4, slant: 0.5, parent: head })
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
    radius: 42, height: round ? 68 : 54, hide: [hill],
    pose(q) {
      const { style, back, out, level } = q
      trim?.pose(q)
      // 溜めでは頭と手を半分だけ引っこめ、転がり出したら体の中へしまう
      const ball = style === 'roll' ? curled(out) : 0
      const tuck = style === 'roll' ? Math.max(back * 0.4, ball) : 0
      if (round) {
        // ふだんは腰を床へ沈め、頭が前に出る分だけ後ろへ寄せる。丸まると、回る軸に真ん中を合わせる
        hill.position.set(-5 + ball * 5, 25 + ball * 9, 0)
        hill.scale.y = 1 + ball * 0.1
        base!.position.set(-2, 7 + ball * 20, 0)
        base!.scale.setScalar(1 - ball * 0.4)
        head.position.x = 30 - tuck * 11 - ball * 7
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
    },
  }
}
