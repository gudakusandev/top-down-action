import * as THREE from 'three'
import type { Figure, Kit, Pose, Sway } from '../figure.ts'
import { lerp } from '../../sim/math.ts'
import type { Species } from './look.ts'
import { type Draft, Trail, UP, type V3, deep, drag, eyes, follow, pale, stride } from './parts.ts'
import { ball, blade, merge, place, prism, rock } from './shapes.ts'

const { smoothstep } = THREE.MathUtils
const lean = new THREE.Vector3()

/** サブの種の飾り。fist: 手の形。省けば岩のこぶし / hold: 手を置く所。null なら、どの型も同じ置き方 / sway: 飾りをゆらす。late は遅れてなびく強さ */
interface Trim {
  fist?: (d: number) => THREE.BufferGeometry
  hold?: (q: Pose, d: number) => V3 | null
  sway: (q: Sway, p: Pose, late: number) => void
}
type Make = (k: Kit, head: THREE.Object3D, d: Draft) => Trim

/** 角。いつも画面の上の側へ傾ける。見下ろしでは、まっすぐ立てると短くつぶれて、頭の白い当て布に見える */
const horn: Make = (k, head, { sub }) => {
  const j = k.joint([0, 0, 0], head)
  k.add(merge([place(prism(3.2, 5, 9, 5), [0, 5, 0], [0, 0.3, 0]), place(prism(0, 3.5, 10, 5), [-1.9, 13.2, 0], [0, 0.3, 0.42])]), k.skin(pale(sub)), [0, 0, 0], { parent: j })
  k.add(rock(5.8, 9).scale(1, 0.45, 1).translate(0, 1.5, 0), k.sub, [0, 0, 0], { parent: j })
  return {
    sway() {
      const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
      // 根もとは、いつも頭の向こう側に置く。手前だと、奥を向いた時に両目の間をふさいで、くちばしに見える
      j.position.set(-4.5 * c * c + n * 7.5, 7.5, -c * (4.5 * n + 7.5))
      j.quaternion.setFromUnitVectors(UP, lean.set(-0.5 + n * 0.8, 1, -c * 0.8).normalize())
    },
  }
}

const SCREEN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (35 * Math.PI) / 180)
/** 頭に付き、いつもカメラへ正面を向ける入れ物。x が画面の右、z が画面の下、y がカメラの側 */
function facing(k: Kit, head: THREE.Object3D): { j: THREE.Group; turn: (at: V3) => void } {
  const j = k.joint()
  const undo = new THREE.Quaternion()
  return {
    j,
    turn(at) {
      undo.copy(k.root.quaternion).invert()
      j.quaternion.copy(undo).multiply(SCREEN)
      j.position.copy(head.position).add(lean.set(...at).applyQuaternion(j.quaternion))
    },
  }
}

/** 葉の冠。頭の向こうに、大きな葉が扇に茂る。大技では、いったん閉じてから高く伸び、放つと開ききる */
const crown: Make = (k, head, { sub }) => {
  const { j, turn } = facing(k, head)
  const [light, dark] = [k.skin(pale(sub)), k.skin(deep(sub))]
  // 明るい葉の間と根もとに暗い葉をのぞかせる。1つの明るさだと、頭とつながって固まりに見える
  const leaf = (long: number, wide: number, mat: THREE.Material, from: number, y: number): THREE.Group => {
    const g = k.joint([0, y, 0], j)
    k.add(blade(long, wide, 4, 2, 0.34).translate(from, 0, 0), mat, [0, 0, 0], { parent: g })
    return g
  }
  const fan = [-2, -1, 0, 1, 2].map((at) => ({ at, g: leaf(19 - Math.abs(at) * 1.5, 9.5, light, 7, -2) }))
    .concat([-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((at) => ({ at, g: leaf(19, 11, dark, 0, -6) })))
  return {
    // 両手を低く広げて踏んばり、葉を伸ばす
    hold: ({ style, back, out }, d) => style === 'cast' ? [8 + back * 2 + out * 12, 8 + back * 3, d * (12.5 + back * 5)] : null,
    sway(q, { back, out, style }, late) {
      const big = style === 'cast' ? back : 0
      const flat = style === 'cast' ? out : 0
      const c = Math.cos(k.root.rotation.y)
      turn([-c * 2, -2, -1])
      const open = 0.5 - big * 0.22 + flat * 0.16 - q.stretch * 0.2
      fan.forEach(({ g, at }, i) => {
        const way = c * (0.4 + late * 0.2 - q.swing * 0.35) - at * open + Math.sin(q.time * 2.1 + i) * 0.04
        g.rotation.y = Math.PI / 2 + way
        // 横へ倒れた葉は短くする。幅が広いと、隣の相手に重なる
        g.scale.x = 1 + big * 0.5 - flat * 0.12 - 0.2 * Math.sin(way) ** 2
      })
    },
  }
}

/** 薄い羽が左右に2枚ずつ。頭の向こうで、いつもカメラへ面を向ける。横を向くと背中へ畳み、大技ではどの向きでも大きく開ききり、放つと畳んで飛びこむ */
const wings: Make = (k, head, { sub }) => {
  const { j, turn } = facing(k, head)
  const thin = k.skin(pale(sub))
  // at: 画面の真上から左右へ開く角度。真上に近いと、獣の耳に見える
  const all = [-1, 1].flatMap((d) => [{ d, at: 0.85, long: 23.5, wide: 14, mat: thin }, { d, at: 1.8, long: 17, wide: 11, mat: k.sub }]).map(({ d, at, long, wide, mat }) => {
    const g = k.joint([0, d - at * 2, 0], j)
    k.add(blade(long, wide, 1.6, 0, 0.62), mat, [0, 0, 0], { parent: g })
    return { g, d, at }
  })
  return {
    fist: (d) => rock(5, 3 + d).translate(0, -2, d),
    hold({ style, back, out }, d) {
      // 投げる手は頭の真上へ、高く上げる。低いと羽か目に重なる
      if (style === 'throw' && d < 0) return [8 - back * 6 + out * 16, 8 + back * 42, -12.5 + back * 11]
      // 羽が主役の大技では、両手を後ろへ引く
      return style === 'cast' || style === 'slam' ? [8 - back * 12 - out * 10, 8 + back * 4, d * (12.5 + back * 2)] : null
    },
    sway(q, { back, out }, late) {
      // 通常技の溜めは縮み、大技の溜めは伸び上がる。同じ投げる構えでも、伸び上がれば大技
      const rise = smoothstep(q.stretch - q.swing * 0.15, 0.05, 0.3) * back
      const [c, n] = [Math.cos(k.root.rotation.y), Math.sin(k.root.rotation.y)]
      // 横向きの度合い。少し横を向けば畳みきり、片方の羽だけが真上に残る向きを短くする
      const side = Math.sign(c) * smoothstep(Math.abs(c), 0.1, 0.6) * (1 - rise)
      // 畳んだ羽は、背中の葉の手前に出す。開いた羽は、手前を向いた時だけ葉の手前に出す。奥を向いた時は、目にかからないように頭の向こうへ置く
      turn([-c * 2, lerp(Math.max(0, -n) * 6, 10, Math.abs(side)) - 2, 2])
      const beat = Math.sin(q.time * (5 + q.speed * 14 + rise * 20)) * (0.05 + q.speed * 0.1)
      for (const { g, d, at } of all) {
        g.rotation.y = Math.PI / 2 + side * (at * 0.85 + late * 0.15 + out * 0.2) - d * (lerp(at, 0.15, Math.abs(side)) + beat)
        g.scale.setScalar(1 + rise * 0.35)
      }
    },
  }
}

/** 月の色の花びらの輪。頭の向こうに、月がのぼるように立ち、いつもカメラへ向く。大技では、つぼんでから高く大きく開き、放つと花を渡してしぼむ */
const flower: Make = (k, head, { sub }) => {
  const { j, turn } = facing(k, head)
  const bloom = k.joint([0, 0, 0], j)
  const petals = Array.from({ length: 7 }, (_, i) => (i * Math.PI * 2) / 7)
  k.add(merge(petals.map((a) => place(ball(1, 8, 6), [Math.cos(a) * 6.4, 0, Math.sin(a) * 6.4], [0, -a, 0], [3.6, 2, 3.1]))), k.skin(pale(sub)), [0, 0, 0], { parent: bloom })
  k.add(ball(3.9, 10, 6), k.skin(deep(deep(sub))), [0, -0.4, 0], { parent: bloom })
  return {
    fist: (d) => ball(5.4, 10, 8).translate(0, -2, 1.5 * d),
    // 両手を前でそろえて、花を捧げる
    hold: ({ style, back, out }, d) => style === 'cast' ? [8 + back * 6 + out * 16, 8 + back * 2, d * (12.5 - back * 5 - out * 3)] : null,
    sway(q, { back, out, style }, late) {
      const big = style === 'cast' ? back : 0
      const flat = style === 'cast' ? out : 0
      const c = Math.cos(k.root.rotation.y)
      turn([-c * 2, -2, 0])
      const long = 16 + big * 8 - flat * 5
      const a = -c * (0.3 + late * 0.2 - q.swing * 0.35) + Math.sin(q.time * 1.8) * 0.06
      bloom.position.set(Math.sin(a) * long, 0, -Math.cos(a) * long)
      bloom.rotation.y = -a
      bloom.scale.setScalar((1 + big * 0.55 - flat * 0.45) * (1 + Math.min(0, q.stretch) * 1.2))
    },
  }
}

const TRIM: Record<Species, Make> = { stone: horn, grass: crown, bug: wings, moon: flower }
const REST: Pose = { style: 'rest', kind: 'normal', back: 0, out: 0, time: 0, yaw: 0, level: (_, y) => y }

/** 草。中型。明るい丸い頭と、暗い葉の胴。頭の後ろに葉が3枚。両手はサブの色 */
export function grassFigure(draft: Draft): Figure {
  const { k, kind, main, shine } = draft
  const dark = k.skin(deep(main))
  k.add(place(ball(11.5, 16, 12), [-1.5, 8, 0], [0, 0, 0], [1, 0.85, 1.05]), dark, [0, 0, 0])
  const head = k.joint([2, 16, 0])
  const size: V3 = [10.6, 10, 11.2]
  k.add(place(ball(1, 18, 14), [0, 2, 0], [0, 0, 0], size), k.main, [0, 0, 0], { parent: head })
  const trim = kind && TRIM[kind](k, head, draft)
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
    return { j, fist: k.add(trim?.fist?.(d) ?? rock(6, 3 + d).translate(0, -2, 1.5 * d), k.sub, [0, 0, 0], { parent: j }) }
  })
  const [trail, nod] = [new Trail(), follow(head, 1)]
  /** 両手を画面の左右へ開く向き。溜めの途中では入れ替えない */
  let side = 1
  let last = REST
  return {
    radius: 14, height: 27,
    pose(q) {
      last = q
      const { style, back, out, time, yaw, level } = q
      hands.forEach(({ j }, i) => {
        const d = i === 0 ? -1 : 1
        let [x, y, z] = [8, 8 + Math.sin(time * 3.2 + i) * 0.6, 12.5 * d]
        const held = trim?.hold?.(q, d)
        const raise = style === 'slam' || style === 'cast'
        if (style === 'sweep' && i === 0) {
          const ang = lerp(0, -1.9, back) + lerp(0, 1.5, out) - 0.9 * (1 - out)
          const reach = 15 + out * 15
          x = Math.cos(ang) * reach
          z = Math.sin(ang) * reach
        } else if (held) {
          ;[x, y, z] = held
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
      trim?.sway(q, last, a)
      hands.forEach(({ fist }, i) => { fist.position.x = stride(q, 1) * (i * 2 - 1) * 5 })
      leaves.forEach((j, i) => { const d = i - 1; j.rotation.set(0, Math.PI + d * (0.72 - a * 0.2), (d ? 0.3 : 0.42) - a * 0.5 + Math.sin(q.time * 2.3 + i) * 0.07) })
    },
  }
}
