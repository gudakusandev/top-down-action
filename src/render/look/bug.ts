import type { Figure } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, deep, drag, eyes, pale } from './parts.ts'
import { ball, blade, crescent, place, rock } from './shapes.ts'

/** 虫。小型。頭と暗い胴の2つの丸に、横へ開いた明るい羽。羽を立てると獣の耳に見える。尾はサブの色 */
export function bugFigure({ k, kind, main, sub, shine }: Draft): Figure {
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
  // 尾の先が武器になる。月は三日月
  const tip = kind === 'moon' ? crescent(5.4, 4.4, 2.6, 1.6).rotateX(Math.PI / 2).rotateY(Math.PI).translate(1.5, 0, 0) : rock(3.4, 5)
  const tail = k.add(tip, k.skin(pale(sub)), [-10, 6, 0])
  const trail = new Trail(200, 12)
  return {
    radius: 7, height: 16,
    pose({ style, back, out, time }) {
      // 尾を後ろで溜めて、体の横から前へ振り出す
      const ang = Math.PI * (style === 'sweep' ? 1 - back * 0.25 + out * 1.25 : 1 + back * 0.25 - out * 0.9)
      const far = 10 + back * 2 + out * 5
      tail.position.set(Math.cos(ang) * far, 6 + back * 5 + Math.sin(time * 9) * 0.5, Math.sin(ang) * far)
      tail.scale.setScalar(1 + back * 0.5)
      if (back > 0 && (style === 'slam' || style === 'cast' || style === 'upper')) {
        // 大技だけは、尾を頭の上へ大きく掲げる。通常技と形で見分けさせる
        tail.position.set(lerp(-10, -2, back), 6 + back * 22, 0)
        tail.scale.setScalar(1 + back * 0.9)
      }
    },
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
