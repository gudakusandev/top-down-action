import type * as THREE from 'three'
import type { Figure } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, type V3, deep, drag, eyes, follow, pale } from './parts.ts'
import { aim, blade, merge, place, prism, rock } from './shapes.ts'

/** 石。巨大。暗い岩山の前に、明るい岩の大きな頭と、2つの前足 */
export function stoneFigure({ k, kind, main, shine }: Draft): Figure {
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
  const feet = [-1, 1].map((d) => {
    const j = k.joint([26, 9, 33 * d])
    // 手の石は外へ寄せる。内側だと、横向きの時に手前の目を隠す
    k.add(place(rock(1, 20 + d, 0, 0.09), [-1, -2, 4 * d], [0, 0.5 * d, 0], [15, 10.5, 13]), k.main, [0, 0, 0], { parent: j })
    return j
  })
  const [trail, nod] = [new Trail(70, 6), follow(head, Math.sqrt(3))]
  return {
    radius: 42, height: 54,
    pose({ style, back, out, level }) {
      feet.forEach((p, i) => {
        const d = i === 0 ? -1 : 1
        let [x, y, z] = [26, 9, 33 * d]
        if (style === 'sweep' && i === 0) {
          // 片方の前足で、前をまとめて払う
          const ang = lerp(-0.9, -1.9, back) + out * 2.3
          const far = 42 + out * 30
          x = Math.cos(ang) * far
          z = Math.sin(ang) * far
        } else if (style === 'slam' || style === 'cast') {
          // 前足は体の横で高く上げる。顔の横だと、手前の足が顔に重なる
          x = 26 - back * 30 + out * 8
          y = 9 + back * 44
        } else if (style === 'thrust' || style === 'upper') {
          x = 26 - back * 10 + out * 32
          y = 9 + back * 22
          z = d * (33 - out * 24)
        } else if (style === 'throw') {
          x = 26 - back * 26 + out * 22
          y = 9 + back * 34
          z = d * (33 - back * 16 - out * 16)
        } else if (style === 'roll') {
          // 手を体の下へたたむ
          const tuck = Math.max(back, out)
          x = 26 - tuck * 14
          z = d * (33 - tuck * 14)
          y = 9 + tuck * 6
        } else if (style === 'guard') {
          // 両手を顔の前で合わせて、受ける
          x = 26 + out * 18
          z = d * (33 - out * 17)
          y = 9 + out * 10
        }
        p.position.set(x, level(x, y), z)
      })
    },
    sway(q) {
      const a = trail.step(drag(q), q.dt)
      nod(q)
      look(q)
      tufts.forEach((j, i) => j.rotation.set(Math.sin(q.time * 1.5 + i * 2) * 0.07, 0, a * 0.4 + Math.sin(q.time * 1.9 + i) * 0.06))
    },
  }
}
