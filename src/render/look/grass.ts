import * as THREE from 'three'
import type { Figure } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, UP, type V3, deep, drag, eyes, follow, pale, stride } from './parts.ts'
import { ball, blade, merge, place, prism, rock } from './shapes.ts'

const lean = new THREE.Vector3()

/** 草。中型。明るい丸い頭と、暗い葉の胴。頭の後ろに葉が3枚。両手はサブの色 */
export function grassFigure({ k, kind, main, sub, shine }: Draft): Figure {
  const dark = k.skin(deep(main))
  k.add(place(ball(11.5, 16, 12), [-1.5, 8, 0], [0, 0, 0], [1, 0.85, 1.05]), dark, [0, 0, 0])
  const head = k.joint([2, 16, 0])
  const size: V3 = [10.6, 10, 11.2]
  k.add(place(ball(1, 18, 14), [0, 2, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
  // 角はいつも画面の上の側へ傾ける。見下ろしでは、まっすぐ立てると短くつぶれて、頭の白い当て布に見える
  const horn = k.joint([0, 0, 0], head)
  if (kind === 'stone') {
    k.add(merge([place(prism(3.2, 5, 9, 5), [0, 5, 0], [0, 0.3, 0]), place(prism(0, 3.5, 10, 5), [-1.9, 13.2, 0], [0, 0.3, 0.42])]), k.skin(pale(sub)), [0, 0, 0], { parent: horn })
    k.add(rock(5.8, 9).scale(1, 0.45, 1).translate(0, 1.5, 0), k.sub, [0, 0, 0], { parent: horn })
  }
  const look = eyes(k, shine, { at: [0, 2, 0], r: size, side: 0.54, size: 2.8, parent: head })
  // 葉は頭の後ろに3枚だけ。頭と同じ明るさにすると、体じゅうが葉の固まりに見える
  const leaves = [-1, 0, 1].map((d) => {
    const j = k.joint([d ? -4 : -6, 15, 4.5 * d])
    k.add(blade(d ? 16 : 19, d ? 9 : 10.5, 2, -3, 0.5), dark, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  // こぶしは外の低い所へ寄せ、両目の前を空ける
  const hands = [-1, 1].map((d) => {
    const j = k.joint()
    return { j, fist: k.add(rock(6, 3 + d).translate(0, -2, 1.5 * d), k.sub, [0, 0, 0], { parent: j }) }
  })
  const [trail, nod] = [new Trail(), follow(head, 1)]
  /** 両手を画面の左右へ開く向き。溜めの途中では入れ替えない */
  let side = 1
  return {
    radius: 14, height: 27,
    pose({ style, back, out, time, yaw, level }) {
      hands.forEach(({ j }, i) => {
        const d = i === 0 ? -1 : 1
        let [x, y, z] = [8, 8 + Math.sin(time * 3.2 + i) * 0.6, 12.5 * d]
        const raise = style === 'slam' || style === 'cast'
        if (style === 'sweep' && i === 0) {
          const ang = lerp(0, -1.9, back) + lerp(0, 1.5, out) - 0.9 * (1 - out)
          const reach = 15 + out * 15
          x = Math.cos(ang) * reach
          z = Math.sin(ang) * reach
        } else if (raise) {
          // 両手を頭の上へ掲げ、いつも画面の左右へ開く。体の向きで開くと、横向きの時に両手と角が1本の柱に見える
          if (back < 0.02) side = Math.sin(yaw) < 0 ? -1 : 1
          const open = back * d * 8.5 * side
          x = 8 - back * 6 + out * 18 + Math.cos(yaw) * open
          y = 8 + back * 42
          z = d * (12.5 - back * 12.5 - out * 5) + Math.sin(yaw) * open
        } else if (style === 'thrust') {
          x = 8 - back * 12 + out * 26
          z = d * (12.5 - out * 8)
        } else if (style === 'throw' && i === 0) {
          x = 8 - back * 16 + out * 16
          y = 8 + back * 24 // 頭の向こう側の手で投げる時も、手が頭の上に見える高さ
        }
        j.position.set(x, level(x, y), z)
        j.scale.setScalar(raise ? 1 + back * 0.3 : 1)
      })
    },
    sway(q) {
      const a = trail.step(drag(q), q.dt)
      nod(q)
      look(q)
      hands.forEach(({ fist }, i) => { fist.position.x = stride(q, 1) * (i * 2 - 1) * 5 })
      const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
      // 根もとは、いつも頭の向こう側に置く。手前だと、奥を向いた時に両目の間をふさいで、くちばしに見える
      horn.position.set(-4.5 * c * c + n * 7.5, 7.5, -c * (4.5 * n + 7.5))
      horn.quaternion.setFromUnitVectors(UP, lean.set(-0.5 + n * 0.8, 1, -c * 0.8).normalize())
      leaves.forEach((j, i) => { const d = i - 1; j.rotation.set(0, Math.PI + d * (0.72 - a * 0.2), (d ? 0.3 : 0.42) - a * 0.5 + Math.sin(q.time * 2.3 + i) * 0.07) })
    },
  }
}
