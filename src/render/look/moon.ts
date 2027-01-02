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

/** 飾りが読む、いまの様子。a: 後ろへなびく強さ / tall, own: 0〜1。光の柱と、固有の大技で、玉を掲げた分 / shot: 0〜1。固有の大技を放った分 / spot: 掲げた玉の場所。固有の大技では、飾りが決め直す */
interface Mood { q: Sway; a: number; tall: number; own: number; shot: number; spot: THREE.Vector3 }
type Charm = (m: Mood) => void
/** 飾りが使う部品。sky: 体が回っても傾いても、画面に対して回らない入れ物 */
interface Parts { k: Kit; head: THREE.Object3D; sky: THREE.Object3D; moon: THREE.Object3D; orb: THREE.Object3D; pearl: THREE.Object3D; main: string[]; sub: string[] }

/** 玉と三日月の置き方。飾りと重ならないようにする */
interface Gem {
  /** 玉を、画面の上へ上げる分 */
  rise: number
  /** 頭の真ん中から玉までの、いちばん近い距離。うなだれても、玉が目に重ならないようにする */
  gap: number
  /** 三日月を、画面の上へ上げる分 */
  lift: number
  /** 大技を放つ時に、玉を大きいまま地面へ落とす強さ */
  heavy: number
}
const PLAIN: Gem = { rise: 0, gap: 0, lift: 0, heavy: 0 }
const GEMS: Partial<Record<Species, Partial<Gem>>> = {
  stone: { rise: -13, gap: 17, lift: 4, heavy: 0.6 },
  grass: { rise: 4, gap: 15 },
  moon: { gap: 20, lift: 9 },
}

/** 虫は、蛾の羽をまとう。流れ星の溜めでは、羽を高く広げて玉を後ろへ引き、飛ぶ間は羽をたたんで三日月と玉を尾のように引く */
function wings({ k, moon }: Parts): Charm {
  const both = [-1, 1].map((d) => {
    const j = k.joint([-2.5, 19, 3 * d])
    k.add(merge([blade(21, 12, 1.6, -3, 0.66), blade(15, 9, 1.6, -2, 0.62).rotateY(-0.8 * d)]), k.sub, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return j
  })
  return ({ q, a, own, spot }) => {
    const beat = Math.sin(q.time * 2.6)
    const fly = own * Math.min(1, q.hop / 12)
    const open = own - fly
    const yaw = k.root.rotation.y
    const bx = -Math.cos(yaw)
    const bz = Math.sin(yaw)
    // 横を向いた時は後ろへ高く、手前や奥を向いた時は真横へ広げる。真横の時に高く上げると、獣の耳に見える
    const high = bx * bx
    both.forEach((j, i) => {
      const d = i * 2 - 1
      j.rotation.set(0, Math.PI + d * (1.25 + beat * 0.08 + q.hop * 0.02 - a * 0.3 - open * 0.5 * high), -0.4 + beat * 0.07 + a * 0.5 + Math.min(1, q.hop / 20) * 0.6 + open * lerp(0.35, 0.9, high))
      j.scale.setScalar(1 + open * 0.3)
    })
    if (own <= 0) return
    spot.set(bx * lerp(29, 32, fly), lerp(10, 34, fly), bz * lerp(29, 32, fly))
    moon.position.lerp(lean.set(bx * 17, 40, bz * 17), fly)
  }
}

/** 草は、根もとから尖った葉が左右に2枚ずつ開く。光の柱の溜めでは、葉を閉じて体を囲う。月の輪の溜めでは、三日月が大きな輪になって体を囲い、切れ目に玉が入る */
function leaves({ k, sky, moon, main, sub }: Parts): Charm {
  const dark = k.skin(deep(sub))
  // 葉は、いつも画面の左右へ開く。体の向きで開くと、手前に来た葉が、足や舌に見える
  const all = [-1, 1].flatMap((d) => [true, false].map((tall) => {
    const j = k.joint([0, 0, 0], sky)
    k.add(blade(tall ? 23 : 15, tall ? 12 : 10, 2, -3, 0.42), tall ? k.sub : dark, [0, 0, 0], { parent: j })
    j.rotation.order = 'YZX'
    return { j, d, high: tall }
  }))
  const hoop = k.add(crescent(22, 19.6, 4, 2), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
  return ({ q, a, tall, own, shot, spot }) => {
    all.forEach(({ j, d, high }, i) => {
      // 閉じる時は、体の手前へ回りこむ
      const way = high ? -0.15 + tall * 1.15 : 0.3 + tall * 0.2
      const r = 5 + tall * 4
      j.position.set(Math.cos(way) * r * d, 2.5, Math.sin(way) * r)
      j.scale.setScalar(1 + tall * 0.15)
      const up = (high ? 0.95 : 0.5) + tall * (high ? 0.55 : 0.7) - (own + shot) * 0.3 - a * 0.1
      j.rotation.set(0, d > 0 ? -way : Math.PI + way, up + Math.sin(q.time * 2.1 + i * 1.7) * 0.06)
    })
    hoop.visible = own > 0
    moon.visible = !hoop.visible
    if (moon.visible) return
    hoop.position.copy(moon.position).lerp(lean.set(0, 20, -6), own)
    hoop.rotation.set(-FACE, 0, lerp(0.45, Math.PI / 2, own))
    hoop.scale.setScalar(lerp(0.35, 1, own))
    onScreen(spot.copy(hoop.position), 25, 2)
  }
}

/** 角の通り道。頭の真ん中から見た、画面の右と上。頭の上から外へ出て下がり、先は内へ巻きこむ。外へはねた先は、とげや耳の毛に見える */
const CURL = [[3, 7], [8.5, 11], [15, 10.5], [19.5, 5.5], [19, -1], [14.5, -4.5], [10.5, -2], [12, 2]]
/** 石は、頭の上から太い角が2本、羊のように外へ巻いて下がる。先を上へ向けると、獣の耳や冠に見える。石の雨の溜めでは、地面から石が浮き上がり、頭の上に並ぶ */
function horns({ k, head, sky, moon, pearl, sub }: Parts): Charm {
  const pair = k.joint([0, 0, 0], sky)
  const [dark, hole] = [k.skin(deep(deep(sub))), k.skin([sub[0], sub[0], sub[0], sub[0], sub[1]])]
  for (const d of [-1, 1]) {
    const last = CURL.length - 1
    const thick = (i: number): number => 3.9 - (3 * i) / last
    const part = (i: number, grow: number, h: number, at: number): THREE.BufferGeometry => {
      const [[u, v], [x, y]] = [CURL[i], CURL[i + 1]]
      return place(prism(thick(i + 1) + grow, thick(i) + grow, h || Math.hypot(x - u, y - v) + 1, 6), [lerp(u, x, at) * d, lerp(v, y, at), i * 0.5], [0, 0.3, Math.atan2((u - x) * d, y - v)])
    }
    k.add(merge(CURL.slice(1).map((_, i) => part(i, 0, 0, 0.5))), k.sub, [0, 0, 0], { parent: pair })
    // 節。明るい輪で区切り、毛や耳ではなく、硬い角に見せる
    k.add(merge([0, 1, 2, 3, 4].map((i) => part(i, 0.4, 1.1, 0.9))), dark, [0, 0, 0], { parent: pair })
    // 巻きのすき間は、いちばん暗くする。体の向こうが透けると、味方・敵の色の線が入って、うずに見えない
    k.add(place(rock(6, 3).scale(1, 1, 0.2), [13.5 * d, 2.5, -4]), hole, [0, 0, 0], { parent: pair, line: false })
  }
  const rocks = [-1, 1].map((d) => ({ d, m: k.add(rock(6.5, 11 + d), k.skin(pale(sub)), [0, 0, 0], { parent: sky, cast: false }) }))
  return ({ own, spot }) => {
    pair.rotation.x = -FACE
    onScreen(pair.position.copy(head.position).applyQuaternion(k.root.quaternion), 0, -2)
    for (const { d, m } of rocks) {
      m.visible = own > 0
      if (!m.visible) continue
      m.position.set(d * 25, lerp(0, 58, own), -8)
      m.scale.setScalar(own)
    }
    // 三日月は、大きな岩に隠れる
    moon.scale.multiplyScalar(1 - own * 0.9)
    if (own > 0) { spot.set(0, 62, -8); pearl.scale.setScalar(1 + own * 0.8) }
  }
}

/** 月は、満ちた月の輪を背負う。望月の溜めでは、輪が頭の上へのぼり、玉が中で満ちる。放つ時は輪を前へ出し、光線を通す */
function halo({ k, head, sky, moon, orb, pearl, main }: Parts): Charm {
  const ring = k.joint([0, 0, 0], sky)
  // 輪は体より1段暗くし、上の側だけを明るい月にする。1つの明るさだと、肩に触れる所で体とつながり、取っ手に見える
  k.add(new THREE.TorusGeometry(14.5, 1.3, 6, 36), k.skin(deep(main)), [0, 0, 0], { parent: ring, line: false, cast: false })
  k.add(crescent(16.4, 15, 2.2, 2).rotateZ(-1.7), k.skin(pale(main)), [0, 0, 0], { parent: ring, line: false, cast: false })
  const [front, way, flat, lens] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Quaternion()]
  return ({ q, own, shot, spot }) => {
    // 頭のまわりに、すき間をあけて回す。頭に触れると、同じ色なので1つの固まりに見える。
    // 体より奥に置き、前かがみで歩いても、輪が顔や胸を横切らないようにする
    onScreen(ring.position.copy(head.position).applyQuaternion(k.root.quaternion), lerp(2, 31.7, own) + Math.sin(q.time * 1.7) * 0.5, lerp(-20, 0, own))
    // 三日月は輪の中へ入って小さくなり、満ちた月(玉)と入れかわる
    moon.scale.multiplyScalar(0.75 - own * 0.65)
    if (own > 0) { spot.copy(ring.position); pearl.scale.setScalar(1 + own * 0.3) }
    ring.position.lerp(front.copy(orb.position).applyQuaternion(k.root.quaternion), shot)
    // 前から戻る途中は、体の向こうを通す。手前だと、輪が顔を横切る
    onScreen(ring.position, 0, -80 * shot * (1 - shot))
    // 輪の面は、いつもカメラへ向ける。放つ時だけ、半分は技の向きへ向ける
    const yaw = k.root.rotation.y
    way.set(Math.cos(yaw) * 1.3, Math.sin(FACE), Math.cos(FACE) - Math.sin(yaw) * 1.3).normalize()
    ring.quaternion.copy(flat.setFromAxisAngle(RIGHT, -FACE)).slerp(lens.setFromUnitVectors(AHEAD, way), shot)
    ring.rotateZ(0.6 + own)
    ring.scale.setScalar(1 - shot * 0.25)
  }
}

const CHARMS: Record<Species, (p: Parts) => Charm> = { stone: horns, grass: leaves, bug: wings, moon: halo }

/** 月。中型。月のような丸い頭と細い体。頭の上に三日月がのぼり、そばに玉が浮かぶ */
export function moonFigure({ k, kind, main, sub, shine }: Draft): Figure {
  const prof = [[0, 2], [9, 2.4], [10, 5], [7.4, 12], [4.8, 20], [4, 25], [0, 26]]
  const curve = new THREE.SplineCurve(prof.map(([x, y]) => new THREE.Vector2(x, y)))
  const size: V3 = [8, 7.8, 8.4]
  k.add(new THREE.LatheGeometry(curve.getPoints(18).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)), 16), k.main, [0, 0, 0])
  const head = k.joint([0.5, 31, 0])
  k.add(place(ball(1, 16, 12), [0, 0, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
  // くちばし。顔より暗い色で、頭の丸から必ずはみ出させる。見えないと、近い方の目が鼻に見えて、鳥に見えない
  const beak = k.add(blade(10, 6, 5, -2, 0.3).translate(-1, -1, 0), k.skin(deep(deep(main))), [0, 0, 0], { parent: head })
  // 首まわりの毛。頭と体のくびれを隠し、雪だるまに見えないようにする。胸の側だけ長く垂らし、前と後ろを見分けさせる
  k.add(merge(Array.from({ length: 8 }, (_, i) => {
    const front = Math.max(0, Math.cos(i * 0.785))
    return place(ball(3, 8, 6), [Math.cos(i * 0.785) * (4.6 + front), 23.4 + (i % 2) * 0.8 - front * 3, Math.sin(i * 0.785) * 4.6], [0, -i * 0.785, -0.5 - front * 0.7], [1.5 + front * 0.6, 0.8, 1])
  })), k.sub, [0, 0, 0])
  // 三日月は、どちらを向いても月に見えるように、いつもカメラへ向ける(カメラは回らない)。
  // 頭から離して浮かべる。頭の後ろに重ねると、取っ手やかぶり物に見える
  const sky = k.joint([0, 0, 0])
  const moon = k.add(crescent(7.6, 6, 3.6, 2.6).rotateZ(0.45), k.skin(pale(main)), [0, 0, 0], { parent: sky, line: false, cast: false })
  const look = eyes(k, shine, { at: [0, 0, 0], r: size, side: 0.54, size: 2.4, beak, parent: head })
  const orb = k.joint()
  const pearl = k.joint([0, 0, 0], orb)
  const spot = new THREE.Vector3()
  const charm = kind && CHARMS[kind]({ k, head, sky, moon, orb, pearl, main, sub })
  const gem = { ...PLAIN, ...(kind ? GEMS[kind] : {}) }
  k.add(kind === 'stone' ? rock(5.1, 4) : ball(4, 12, 8), k.skin(pale(sub)), [0, 0, 0], { parent: pearl, cast: false })
  const [trail, nod, slide] = [new Trail(90, 8), follow(head, 1), new Trail(60, 13)]
  let [hand, mine, shot] = [1, false, 0]
  return {
    radius: 14, height: 40,
    pose({ style, kind: weight, back, out, time }) {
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
      mine = weight === 'own'
      shot = mine ? out : 0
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
      moon.scale.setScalar(1 + full * 0.25)
      pearl.scale.setScalar(1)
      spot.set(9.9, 4.8, 0).applyEuler(moon.rotation).multiplyScalar(moon.scale.x).add(moon.position)
      const own = mine ? full : 0
      charm?.({ q, a, tall: full - own, own, shot, spot })
      spot.applyQuaternion(level).sub(orb.position).divideScalar(orb.scale.x)
      // ふだんは、画面で体の横に浮かべる。体の前だと、胸のボタンや鼻に見える。打つ時だけ正面へ出す
      const right = Math.cos(k.root.rotation.y)
      if (Math.abs(right) > 0.25) hand = Math.sign(right)
      const side = slide.step(hand, q.dt)
      const face = lean.copy(head.position).applyQuaternion(k.root.quaternion).x * side
      onScreen(pearl.position.set(side * Math.max(16, face + gem.gap), 35, 3), gem.rise, 0).applyQuaternion(level).sub(lean.set(13, 24, 0)).multiplyScalar(1 - Math.max(0, q.swing)).lerp(spot, full)
    },
  }
}
