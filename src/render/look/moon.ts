import * as THREE from 'three'
import type { Figure, Kit, Sway } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import type { Species } from './look.ts'
import { type Draft, Trail, type V3, deep, drag, eyes, follow, pale } from './parts.ts'
import { ball, blade, crescent, merge, place, prism, rock } from './shapes.ts'

const lean = new THREE.Vector3()
const [RIGHT, AHEAD] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)]
/** 立てた形を、この角度だけ後ろへ倒すと、カメラの正面を向く */
const FACE = 0.96
/** v を、画面の上へ up、カメラの側へ near だけ動かす */
const onScreen = (v: THREE.Vector3, up: number, near: number): THREE.Vector3 =>
  v.add(lean.set(0, up * Math.cos(FACE) + near * Math.sin(FACE), near * Math.cos(FACE) - up * Math.sin(FACE)))

/** 飾りが読む、いまの様子。a: 後ろへなびく強さ / full: 0〜1。大技で玉を掲げた分 / out: 0〜1。大技を放った分 */
interface Mood { q: Sway; a: number; full: number; out: number }
type Charm = (m: Mood) => void

/** 玉と三日月の置き方。飾りと重ならず、大技の構えが型ごとに変わるようにする */
interface Gem {
  /** 玉を、画面の上へ上げる分 */
  rise: number
  /** 頭の真ん中から玉までの、いちばん近い距離。うなだれても、玉が目に重ならないようにする */
  gap: number
  /** 三日月を、画面の上へ上げる分 */
  lift: number
  /** 大技で掲げた時の、三日月から玉までの距離と、玉のふくらみ、三日月のふくらみ */
  seat: number
  swell: number
  wax: number
  /** 大技を放つ時に、玉を大きいまま地面へ落とす強さ */
  heavy: number
}
const PLAIN: Gem = { rise: 0, gap: 0, lift: 0, seat: 9.9, swell: 0, wax: 0.25, heavy: 0 }
const GEMS: Partial<Record<Species, Partial<Gem>>> = {
  stone: { rise: -7, gap: 16, seat: 13.5, swell: 0.4, heavy: 0.6 },
  grass: { rise: 4, gap: 15 },
  // 三日月は、輪の中へ入って小さくなり、満ちた月(玉)と入れかわる
  moon: { gap: 15, lift: 13, seat: 0, swell: 0.5, wax: -0.9 },
}

/** 虫は、蛾の羽をまとう */
function wings(k: Kit): Charm {
  const both = [-1, 1].map((d) => {
    const j = k.joint([-2.5, 19, 3 * d])
    k.add(merge([blade(21, 12, 1.6, -3, 0.66), blade(15, 9, 1.6, -2, 0.62).rotateY(-0.8 * d)]), k.sub, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  return ({ q, a }) => {
    const beat = Math.sin(q.time * 2.6)
    both.forEach((j, i) => { const d = i * 2 - 1; j.rotation.set(0, Math.PI + d * (1.25 + beat * 0.08 + q.hop * 0.02 - a * 0.3), -0.4 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6) })
  }
}

/** 草は、根もとから尖った葉が左右に2枚ずつ開く。大技の溜めでは、葉を閉じて体を囲い、放つと開ききる */
function leaves(k: Kit, sky: THREE.Object3D, sub: string[]): Charm {
  const dark = k.skin(deep(sub))
  // 葉は、いつも画面の左右へ開く。体の向きで開くと、手前に来た葉が、足や舌に見える
  const all = [-1, 1].flatMap((d) => [true, false].map((tall) => {
    const j = k.joint([0, 0, 0], sky)
    k.add(blade(tall ? 23 : 15, tall ? 12 : 10, 2, -3, 0.42), tall ? k.sub : dark, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return { j, d, tall }
  }))
  return ({ q, a, full, out }) => {
    all.forEach(({ j, d, tall }, i) => {
      // 閉じる時は、体の手前へ回りこむ
      const way = tall ? -0.15 + full * 1.15 : 0.3 + full * 0.2
      const r = 5 + full * 4
      j.position.set(Math.cos(way) * r * d, 2.5, Math.sin(way) * r)
      j.scale.setScalar(1 + full * 0.15)
      const up = (tall ? 0.95 : 0.5) + full * (tall ? 0.55 : 0.7) - out * 0.15 - a * 0.1
      j.rotation.set(0, d > 0 ? -way : Math.PI + way, up + Math.sin(q.time * 2.1 + i * 1.7) * 0.06)
    })
  }
}

/** 石は、頭の横から太い角が2本、外へ出て上へ曲がる。まっすぐ上へ生やすと、獣の耳や帽子に見える */
function horns(k: Kit, head: THREE.Object3D, sky: THREE.Object3D, sub: string[]): Charm {
  const pair = k.joint([0, 0, 0], sky)
  const [bright, band] = [k.skin(pale(sub)), k.sub]
  for (const d of [-1, 1]) {
    k.add(merge([
      place(prism(3.9, 4.5, 8, 6), [9 * d, 5.4, 0], [0, 0.3, -1.1 * d]),
      place(prism(2.7, 3.9, 7, 6), [14 * d, 9.6, 0], [0, 0.3, -0.5 * d]),
      place(prism(0, 2.8, 9, 6), [15.2 * d, 16.4, 0], [0, 0.3, 0.12 * d]),
    ]), bright, [0, 0, 0], { parent: pair })
    k.add(place(rock(5, 9 + d).scale(1, 0.5, 1), [6.5 * d, 4.4, 0], [0, 0, -1.1 * d]), band, [0, 0, 0], { parent: pair })
  }
  return () => {
    pair.rotation.x = -FACE
    onScreen(pair.position.copy(head.position).applyQuaternion(k.root.quaternion), 0, -2)
  }
}

/** 月は、満ちた月の輪を背負う。大技の溜めでは、輪が頭の上へのぼり、玉が中で満ちる。放つ時は輪を前へ出し、光線を通す */
function halo(k: Kit, head: THREE.Object3D, sky: THREE.Object3D, orb: THREE.Object3D, main: string[]): Charm {
  const ring = k.add(merge([new THREE.TorusGeometry(16, 1.6, 6, 36), crescent(17.6, 15.2, 2.6, 1.8)]), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
  const [front, way, flat, lens] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Quaternion()]
  return ({ q, full, out }) => {
    // 頭のまわりに、すき間をあけて回す。頭に触れると、同じ色なので1つの固まりに見える。
    // 体より奥に置き、前かがみで歩いても、輪が顔や胸を横切らないようにする
    onScreen(ring.position.copy(head.position).applyQuaternion(k.root.quaternion), lerp(3, 31.7, full) + Math.sin(q.time * 1.7) * 0.5, lerp(-20, 0, full))
    ring.position.lerp(front.copy(orb.position).applyQuaternion(k.root.quaternion), out)
    // 前から戻る途中は、体の向こうを通す。手前だと、輪が顔を横切る
    onScreen(ring.position, 0, -80 * out * (1 - out))
    // 輪の面は、いつもカメラへ向ける。放つ時だけ、半分は技の向きへ向ける
    const yaw = k.root.rotation.y
    way.set(Math.cos(yaw) * 1.3, Math.sin(FACE), Math.cos(FACE) - Math.sin(yaw) * 1.3).normalize()
    ring.quaternion.copy(flat.setFromAxisAngle(RIGHT, -FACE)).slerp(lens.setFromUnitVectors(AHEAD, way), out)
    ring.rotateZ(0.6 + full)
    ring.scale.setScalar(1 - out * 0.25)
  }
}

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
  const orb = k.joint()
  const pearl = k.joint([0, 0, 0], orb)
  const spot = new THREE.Vector3()
  const charm: Charm | null = kind === 'bug' ? wings(k) : kind === 'grass' ? leaves(k, sky, sub) : kind === 'stone' ? horns(k, head, sky, sub) : kind === 'moon' ? halo(k, head, sky, orb, main) : null
  const gem = { ...PLAIN, ...(kind ? GEMS[kind] : {}) }
  k.add(kind === 'stone' ? rock(5.1, 4) : ball(4, 12, 8), k.skin(pale(sub)), [0, 0, 0], { parent: pearl, cast: false })
  const [trail, nod, slide] = [new Trail(90, 8), follow(head, 1), new Trail(60, 13)]
  let [hand, fired] = [1, 0]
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
        big = 1 + back * 0.6 + out * gem.heavy
        y -= out * gem.heavy * 10
      }
      fired = style === 'cast' ? out : 0
      orb.position.set(x, y, z)
      orb.scale.setScalar(big)
    },
    sway(q) {
      const a = trail.step(drag(q), q.dt)
      nod(q)
      look(q)
      // 体が傾いても、月は頭の真上に残す。一緒に傾けると、頭に重なってかぶり物に見える
      const level = sky.quaternion.copy(k.root.quaternion).invert()
      // 大技の溜めで玉を掲げる間は、三日月の口を上へ向け、両端の上に玉を浮かせる。
      // 月を太らせて玉を抱かせると、頭と同じ大きさの丸が積み重なって、頭が2つあるように見える
      const full = THREE.MathUtils.smoothstep(orb.position.y, 28, 42)
      moon.rotation.set(-0.96, 0, full * 1.12)
      moon.position.copy(head.position).applyQuaternion(k.root.quaternion).add(lean.set(0, 21 + Math.sin(q.time * 2.1) * 0.8 + full * 2, -8))
      // 上げた三日月は、輪と同じ奥行きに置く。奥行きが違うと、体が伸び縮みした時に、ずれて輪に触れる
      onScreen(moon.position, gem.lift, gem.lift * -2.5 * (1 - full))
      moon.scale.setScalar(1 + full * gem.wax)
      pearl.scale.setScalar(1 + full * gem.swell)
      spot.set(gem.seat, gem.seat * 4.8 / 9.9, 0).applyEuler(moon.rotation).multiplyScalar(moon.scale.x).add(moon.position).applyQuaternion(level).sub(orb.position).divideScalar(orb.scale.x)
      // ふだんは、画面で体の横に浮かべる。体の前だと、胸のボタンや鼻に見える。打つ時だけ正面へ出す
      const right = Math.cos(k.root.rotation.y)
      if (Math.abs(right) > 0.25) hand = Math.sign(right)
      const side = slide.step(hand, q.dt)
      charm?.({ q, a, full, out: fired })
      const face = lean.copy(head.position).applyQuaternion(k.root.quaternion).x * side
      onScreen(pearl.position.set(side * Math.max(16, face + gem.gap), 35, 3), gem.rise, 0).applyQuaternion(level).sub(lean.set(13, 24, 0)).multiplyScalar(1 - Math.max(0, q.swing)).lerp(spot, full)
    },
  }
}
