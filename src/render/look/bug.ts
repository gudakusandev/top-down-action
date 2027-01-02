import * as THREE from 'three'
import type { Figure, Pose } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import { type Draft, Trail, UP, type V3, deep, drag, eyes, pale } from './parts.ts'
import { aim, ball, blade, crescent, merge, place, prism, rock } from './shapes.ts'

const lean = new THREE.Vector3()

/** 虫。小型。頭と暗い胴の2つの丸に、横へ開いた明るい羽。羽を立てると獣の耳に見える。尾はサブの色 */
export function bugFigure({ k, kind, main, sub, shine }: Draft): Figure {
  const dark = k.skin(deep(main))
  const chest = k.add(place(ball(1, 14, 10), [3, 9.5, 0], [0, 0, 0], [6.4, 6, 6.6]), k.main, [0, 0, 0])
  const belly = k.add(place(ball(1, 12, 8), [-5, 6.5, 0], [0, 0, 0], [6.5, 4.2, 4.6]), dark, [0, 0, 0])
  const look = eyes(k, shine, { at: [3, 9.5, 0], r: [6.4, 6, 6.6], side: 0.56, size: 2.1 })
  const pair = (long: number, wide: number, mat: THREE.Material, [x, y, z]: V3): THREE.Group[] => [-1, 1].map((d) => {
    const j = k.joint([x, y, z * d])
    k.add(blade(long, wide, 1.6, 1, 0.66), mat, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  // 羽は左右に1枚ずつ、体と同じ大きさにする。この小ささでは、分けた羽や触角は固まりにつぶれる
  // 石は角も明るいので、羽を1段暗くして後ろへ下げ、角だけを目立たせる
  const wings = kind === 'stone' ? pair(16, 10, k.main, [-4.5, 10, 2.5]) : pair(16, 10, k.skin(pale(main)), [-1.5, 10, 2.5])
  // 虫は、もう1対の小さな羽を斜め後ろへ立てる。1段暗くして、正面からでも4枚に見せる
  const hind = kind === 'bug' ? pair(16, 8.5, k.sub, [-4, 8.5, 2]) : []
  // 石は、前へ反った太い角。根もとを暗い石で締めて、明るい羽と混ざらないようにする
  const horn = k.joint()
  if (kind === 'stone') {
    k.add(merge([place(prism(3, 4.3, 7, 5), [0, 3.5, 0], [0, 0.3, 0]), place(prism(0, 3.2, 11, 5), [1.9, 11.4, 0], [0, 0.3, -0.36])]), k.skin(pale(sub)), [0, 0, 0], { parent: horn })
    k.add(rock(4.7, 9).scale(1, 0.5, 1), k.skin(deep(sub)), [0, 0, 0], { parent: horn })
  }
  // 尾の先が武器になる。月は三日月、草は糸巻き、虫は暗い爪
  const tip = kind === 'moon' ? crescent(6.8, 5.5, 3.2, 1.9).rotateX(Math.PI / 2).rotateY(Math.PI).translate(4, 0, 0)
    : kind === 'grass' ? new THREE.CylinderGeometry(3.6, 3.6, 8, 10).rotateZ(Math.PI / 2).translate(2.5, 0, 0) : kind === 'bug' ? blade(11, 6, 5, 2, 0.35).translate(-4, 0, 0) : rock(3.4, 5)
  const tail = k.add(tip, kind === 'stone' ? k.sub : kind === 'bug' ? dark : k.skin(pale(sub)), [-10, 6, 0])
  const leaves = k.joint([0, 0, 0], tail)
  if (kind === 'grass') {
    // 糸巻きに見えるよう、両端に暗い円盤を付ける。巻き目は斜めに1本だけにして、回ると揺れて見えるようにする
    const disc = (x: number): THREE.BufferGeometry => new THREE.CylinderGeometry(6, 6, 2, 12).rotateZ(Math.PI / 2).translate(x, 0, 0)
    k.add(merge([disc(-2.5), disc(7.5), new THREE.TorusGeometry(3.6, 0.6, 5, 14).rotateY(1.1).translate(2.5, 0, 0)]), k.skin(deep(deep(sub))), [0, 0, 0], { parent: tail })
    // 葉は、胴との間から左右へ1枚ずつ。糸巻きの後ろへ付けると、魚の尾に見える
    k.add(merge([-1, 1].map((d) => aim(blade(8, 5, 2.4, 0, 0.4), [-3, 2, 3 * d], [-0.1, 0.5, d]))), k.sub, [0, 0, 0], { parent: leaves })
  }
  const trail = new Trail(200, 12)
  let act!: Pose
  return {
    radius: 7, height: 16, hide: [chest, belly],
    pose(q) {
      act = q
      const { style, back, out, time } = q
      const own = q.kind === 'own'
      // 尾を後ろで溜めて、体の横から前へ振り出す。固有の大技では、横へ引かずに背中の後ろへ高く上げる
      const ang = Math.PI * (style === 'sweep' ? 1 - back * (own ? 0 : 0.25) + out * 1.25 : 1 + back * 0.25 - out * 0.9)
      const far = 10 + back * (own ? 0 : 2) + out * 5
      tail.position.set(Math.cos(ang) * far, 6 + back * (own ? 12 : 5) + Math.sin(time * 9) * 0.5, Math.sin(ang) * far)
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
      // 三日月の背や糸巻きの端を、いつも体の外へ向ける。走る間は、葉を残して糸巻きだけを回す
      const turn = run && kind === 'grass' && back + out > 0.05 ? q.time * 24 : 0
      tail.rotation.set(turn, -Math.atan2(tail.position.z, tail.position.x), 0, 'YXZ')
      leaves.rotation.set(-turn, 0, -a * 0.3)
      const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
      // 角の根もとは、いつも頭の向こう側に置いて、両目の前を空ける。手前を向くほど、前へは倒さず真上へ立てる
      const side = 1 - THREE.MathUtils.clamp((-n - 0.25) / 0.45, 0, 1)
      // 突き上げは、角を前へ突き出して狙い、真上へ跳ね上げる。寝かせ過ぎると、体が前へ傾いた時に床へ刺さって見える
      const [low, high] = style === 'upper' ? [back, Math.min(1, out * 2)] : [0, 0]
      const fwd = (0.85 + low * 0.2 - high * 1.1) * side
      // 手前を向いた時は、画面の奥へ倒す。まっすぐ立てると、見下ろしでは短くつぶれる
      const far = 0.35 * (1 - low * side) + 0.5 * (1 - side)
      const grow = Math.max(low, high)
      const root = 5.2 + grow * 1.6
      horn.position.set(2 + n * root + low * side * 4, 13, -c * root)
      horn.quaternion.setFromUnitVectors(UP, lean.set(fwd + n * far - a * 0.15, 1 - low * 0.7 * side, -c * far).normalize())
      horn.scale.set(1 + grow * 0.2, 1 + grow * 0.5, 1 + grow * 0.2)
      // 速く動くほど、羽を大きく速く打つ
      const beat = Math.sin(q.time * (16 + q.speed * 26)) * (0.1 + q.speed * 0.3 + Math.min(1, q.hop / 10) * 0.3)
      // 溜めの影絵で見分けさせる。種の大技では羽を後ろへたたみ、固有の大技では左右へいっぱいに開く。角で突く時は、角を目立たせるために開かない
      const fold = act.kind === 'big' ? back : 0
      const open = act.kind === 'own' && style !== 'upper' ? back : 0
      // 羽だけの型は、駆けながら前へ打ち出す
      const cut = run && kind === 'bug' ? out : 0
      wings.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (1.35 - a * 0.35 - fold * 1.1 + open * 0.25 + cut * 0.6), 0.3 + beat - a * 0.2 - open * 0.3)
        j.scale.setScalar(1 + open * 0.3)
      })
      hind.forEach((j, i) => {
        const d = i * 2 - 1
        j.rotation.set(0, Math.PI + d * (0.66 - a * 0.2 - fold * 0.4 - open * 0.1 - cut * 0.3), 0.3 - beat * 0.7 - a * 0.2)
        j.scale.setScalar(1 + open * 0.3)
      })
    },
  }
}
