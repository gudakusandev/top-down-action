import * as THREE from 'three'
import type { Figure } from '../figure.ts'
import { type Draft, Trail, type V3, drag, eyes, follow, pale } from './parts.ts'
import { ball, blade, crescent, merge, place } from './shapes.ts'

const lean = new THREE.Vector3()

/** 月。中型。月のような丸い頭と細い体。頭の上に三日月がのぼり、そばに玉が浮かぶ */
export function moonFigure({ k, kind, main, sub, shine }: Draft): Figure {
  const prof = [[0, 2], [9, 2.4], [10, 5], [7.4, 12], [4.8, 20], [4, 25], [0, 26]]
  const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x, y)))
  const size: V3 = [8, 7.8, 8.4]
  k.add(new THREE.LatheGeometry(curve.getPoints(18).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)), 16), k.main, [0, 0, 0])
  const head = k.joint([0.5, 31, 0])
  k.add(place(ball(1, 16, 12), [0, 0, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
  // 首まわりの毛。頭と体のくびれを隠し、雪だるまに見えないようにする
  k.add(merge(Array.from({ length: 8 }, (_, i) => place(ball(3, 8, 6), [Math.cos(i * 0.785) * 4.6, 23.4 + (i % 2) * 0.8, Math.sin(i * 0.785) * 4.6], [0, -i * 0.785, -0.5], [1.5, 0.8, 1]))), k.sub, [0, 0, 0])
  // 三日月は、どちらを向いても月に見えるように、いつもカメラへ向ける(カメラは回らない)。
  // 頭から離して浮かべる。頭の後ろに重ねると、取っ手やかぶり物に見える
  const sky = k.joint([0, 0, 0])
  const moon = k.add(crescent(7.6, 6, 3.6, 2.6).rotateZ(0.45), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
  const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.54, size: 2.4, parent: head })
  // 虫は、蛾の羽をまとう
  const wings = kind !== 'bug' ? [] : [-1, 1].map((d) => {
    const j = k.joint([-2.5, 19, 3 * d])
    k.add(merge([blade(21, 12, 1.6, -3, 0.66), blade(15, 9, 1.6, -2, 0.62).rotateY(-0.8 * d)]), k.sub, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  const orb = k.joint()
  const pearl = k.joint([0, 0, 0], orb)
  const spot = new THREE.Vector3()
  k.add(ball(4, 12, 8), k.skin(pale(sub)), [0, 0, 0], { parent: pearl, cast: false })
  const [trail, nod, slide] = [new Trail(90, 8), follow(head, 1), new Trail(60, 13)]
  let hand = 1
  return {
    radius: 14, height: 40,
    pose({ style, back, out, time }) {
      let [x, y, z, big] = [13, 24 + Math.sin(time * 3.2) * 1.5, 0, 1]
      if (style === 'sweep') {
        const ang = -back * 1.1 + out * 1.4
        x = Math.cos(ang) * (13 + out * 17)
        z = Math.sin(ang) * (13 + out * 17)
        y = 20 - out * 8
      } else if (style === 'throw') {
        x = 13 - back * 7 + out * 10
        big = 1 + back * 0.35 - out * 0.4
      } else {
        // 大技:玉を高く掲げて膨らませる
        x = 13 - back * 10 + out * 8
        y += back * 20 - out * 6
        big = 1 + back * 0.6
      }
      orb.position.set(x, y, z)
      orb.scale.setScalar(big)
    },
    sway(q) {
      const a = trail.step(drag(q), q.dt)
      nod(q)
      look(q)
      const beat = Math.sin(q.time * 2.6)
      wings.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 + beat * 0.08 + q.hop * 0.02 - a * 0.3), -0.4 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6) })
      // 体が傾いても、月は頭の真上に残す。一緒に傾けると、頭に重なってかぶり物に見える
      const level = sky.quaternion.copy(k.root.quaternion).invert()
      // 大技の溜めで玉を掲げる間は、三日月の口を上へ向け、両端の上に玉を浮かせる。
      // 月を太らせて玉を抱かせると、頭と同じ大きさの丸が積み重なって、頭が2つあるように見える
      const full = THREE.MathUtils.smoothstep(orb.position.y, 28, 42)
      moon.rotation.set(-0.96, 0, full * 1.12)
      moon.position.copy(head.position).applyQuaternion(k.root.quaternion).add(lean.set(0, 21 + Math.sin(q.time * 2.1) * 0.8 + full * 2, -8))
      moon.scale.setScalar(1 + full * 0.25)
      spot.set(9.9, 4.8, 0).applyEuler(moon.rotation).multiplyScalar(moon.scale.x).add(moon.position).applyQuaternion(level).sub(orb.position).divideScalar(orb.scale.x)
      // ふだんは、画面で体の横に浮かべる。体の前だと、胸のボタンや鼻に見える。打つ時だけ正面へ出す
      const right = Math.cos(k.root.rotation.y)
      if (Math.abs(right) > 0.25) hand = Math.sign(right)
      pearl.position.set(slide.step(hand, q.dt) * 16, 35, 3).applyQuaternion(level).sub(lean.set(13, 24, 0)).multiplyScalar(1 - Math.max(0, q.swing)).lerp(spot, full)
    },
  }
}
