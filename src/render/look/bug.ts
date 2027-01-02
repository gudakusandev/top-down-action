import * as THREE from 'three'
import type { Figure, Pose } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, UP, type V3, deep, drag, eyes, pale } from './parts.ts'
import { aim, ball, blade, crescent, merge, place, prism, rock } from './shapes.ts'

const lean = new THREE.Vector3()

/** 虫。小型。頭と暗い胴の2つの丸に、横へ開いた明るい羽。羽を立てると獣の耳に見える。尾はサブの色 */
export function bugFigure({ k, kind, main, sub, shine }: Draft): Figure {
  const dark = k.skin(deep(main))
  k.add(place(ball(1, 14, 10), [3, 9.5, 0], [0, 0, 0], [6.4, 6, 6.6]), k.main, [0, 0, 0])
  k.add(place(ball(1, 12, 8), [-5, 6.5, 0], [0, 0, 0], [6.5, 4.2, 4.6]), dark, [0, 0, 0])
  const look = eyes(k, shine, { at: [3, 9.5, 0], r: [6.4, 6, 6.6], side: 0.56, size: 2.1 })
  const pair = (long: number, wide: number, mat: THREE.Material, [x, y, z]: V3): THREE.Group[] => [-1, 1].map((d) => {
    const j = k.joint([x, y, z * d])
    k.add(blade(long, wide, 1.6, 1, 0.66), mat, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  // 羽は左右に1枚ずつ、体と同じ大きさにする。この小ささでは、分けた羽や触角は固まりにつぶれる
  const wings = pair(16, 10, k.skin(pale(main)), [-1.5, 10, 2.5])
  // 虫は、もう1対の長い羽を斜め後ろへ開く。1段暗くして、重なっても4枚に見せる
  const hind = kind === 'bug' ? pair(17, 11.5, k.sub, [-3, 8, 2]) : []
  // 石は、前へ反った太い角。根もとを暗い石で締めて、明るい羽と混ざらないようにする
  const horn = k.joint()
  if (kind === 'stone') {
    k.add(merge([place(prism(3, 4.3, 7, 5), [0, 3.5, 0], [0, 0.3, 0]), place(prism(0, 3.2, 11, 5), [1.9, 11.4, 0], [0, 0.3, -0.36])]), k.skin(pale(sub)), [0, 0, 0], { parent: horn })
    k.add(rock(4.7, 9).scale(1, 0.5, 1), k.skin(deep(sub)), [0, 0, 0], { parent: horn })
  }
  // 尾の先が武器になる。月は三日月、草は糸巻き、虫は暗い爪
  const tip = kind === 'moon' ? crescent(5.4, 4.4, 2.6, 1.6).rotateX(Math.PI / 2).rotateY(Math.PI).translate(1.5, 0, 0)
    : kind === 'grass' ? ball(4.8, 12, 8).scale(1.15, 1, 1).translate(-1, 0, 0) : kind === 'bug' ? blade(11, 6, 5, 2, 0.35).translate(-4, 0, 0) : rock(3.4, 5)
  const tail = k.add(tip, kind === 'stone' ? k.sub : kind === 'bug' ? dark : k.skin(pale(sub)), [-10, 6, 0])
  const leaves = k.joint([0, 0, 0], tail)
  if (kind === 'grass') {
    // 糸の巻き目は2本だけ。葉は上へ立てる。平らに広げると、飴の包みや魚の尾に見える
    k.add(merge([-2.9, 0.5].map((x) => new THREE.TorusGeometry(4.4, 0.75, 5, 14).rotateY(Math.PI / 2).translate(x, 0, 0))), k.skin(deep(sub)), [0, 0, 0], { parent: tail })
    k.add(merge([-1, 0, 1].map((d) => aim(blade(d ? 11 : 12, 6.5, 2.4, 0, 0.4), [1.5, -0.5, 0], [0.65, 0.9, d]))), k.sub, [0, 0, 0], { parent: leaves })
  }
  const trail = new Trail(200, 12)
  let act: Pick<Pose, 'style' | 'back' | 'out'> = { style: 'rest', back: 0, out: 0 }
  return {
    radius: 7, height: 16,
    pose({ style, back, out, time }) {
      act = { style, back, out }
      // 尾を後ろで溜めて、体の横から前へ振り出す
      const ang = Math.PI * (style === 'sweep' ? 1 - back * 0.25 + out * 1.25 : 1 + back * 0.25 - out * 0.9)
      const far = 10 + back * 2 + out * 5
      tail.position.set(Math.cos(ang) * far, 6 + back * 5 + Math.sin(time * 9) * 0.5, Math.sin(ang) * far)
      tail.scale.setScalar(1 + back * 0.5)
      if (back > 0 && (style === 'slam' || style === 'cast')) {
        // 種の大技は、尾を頭の上へ大きく掲げる。通常技と形で見分けさせる
        tail.position.set(lerp(-10, -2, back), 6 + back * 22, 0)
        tail.scale.setScalar(1 + back * 0.9)
      } else if (style === 'upper' || style === 'run') {
        // 角、羽、糸巻きを使う固有の大技では、尾を後ろに残す
        const big = Math.min(1, back * 2 + out)
        tail.position.set(-10 - big * 2, 6 + big * 2, 0)
        tail.scale.setScalar(kind === 'grass' ? 1 + big * 0.5 : 1)
      }
    },
    sway(q) {
      look(q)
      const a = trail.step(drag(q), q.dt)
      const { style, back, out } = act
      const run = style === 'run'
      // 三日月の背や葉の先を、いつも体の外へ向ける。走る間は、糸の玉だけを回す。葉も回すと、顔にかぶさる
      const turn = run && kind === 'grass' ? q.time * 24 : 0
      tail.rotation.y = -Math.atan2(tail.position.z, tail.position.x) + turn
      leaves.rotation.set(0, -turn, -a * 0.3, 'YZX')
      const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
      // 角の根もとは、いつも頭の向こう側に置いて、両目の前を空ける。手前を向くほど、前へは倒さず真上へ立てる
      const side = 1 - THREE.MathUtils.clamp((-n - 0.25) / 0.45, 0, 1)
      // 突き上げは、角を前へ寝かせて狙い、真上へ跳ね上げる
      const [low, high] = style === 'upper' ? [back, Math.min(1, out * 2)] : [0, 0]
      const fwd = (0.85 + low * 0.5 - high * 1.1) * side
      // 手前を向いた時は、画面の奥へ倒す。まっすぐ立てると、見下ろしでは短くつぶれる
      const far = 0.35 * (1 - low * side) + 0.5 * (1 - side)
      const grow = Math.max(low, high)
      const root = 5.2 + grow * 1.6
      horn.position.set(2 + n * root, 13, -c * root)
      horn.quaternion.setFromUnitVectors(UP, lean.set(fwd + n * far - a * 0.15, 1 - low * 0.7 * side, -c * far).normalize())
      horn.scale.set(1 + grow * 0.2, 1 + grow * 0.5, 1 + grow * 0.2)
      // 速く動くほど、羽を大きく速く打つ
      const beat = Math.sin(q.time * (16 + q.speed * 26)) * (0.1 + q.speed * 0.3 + Math.min(1, q.hop / 10) * 0.3)
      // 駆ける前に、2対の羽を前後へいっぱいに開き、駆けながら前へ打ち出す
      const [open, cut] = run && kind === 'bug' ? [back, out] : [0, 0]
      wings.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (1.35 - a * 0.35 + open * 0.45 + cut * 0.6), 0.3 + beat - a * 0.2)
        j.scale.setScalar(1 + open * 0.3)
      })
      hind.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (0.62 - a * 0.2 - open * 0.1 - cut * 0.3), 0.25 - beat * 0.7 - a * 0.2)
        j.scale.setScalar(1 + open * 0.3)
      })
    },
  }
}
