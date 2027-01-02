import * as THREE from 'three'
import { makeRng } from '../../../sim/math.ts'
import { PROPS, STONES, tuftSpots } from '../../garden.ts'
import { stack, tint } from './cut.ts'

/** 葉の形。w: いちばん広い所の半分の幅 / ratio: 根元から先までの幅の割合 / rise: 根元から先までの高さ */
interface Leaf { length: number; w: number; ratio: number[]; rise: (t: number) => number }

/** 葉1枚。真ん中の折れ目で2つの平らな面に分かれ、片側だけに月が当たる。fine: false は影に使う、折らない1枚 */
function leaf(x: number, z: number, dir: number, l: Leaf, tone: number, fine: boolean): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const shade: number[] = []
  const index: number[] = []
  const [c, s] = [Math.cos(dir), Math.sin(dir)]
  const N = l.ratio.length - 1
  for (const side of fine ? [-1, 1] : [0]) {
    const from = pos.length / 3
    for (let i = 0; i <= N; i++) {
      const t = i / N
      const [half, far, y] = [l.w * l.ratio[i], l.length * t, l.rise(t)]
      for (const k of fine ? [0, side] : [-1, 1]) pos.push(x + c * far - s * half * k, Math.max(0, y + (k ? -half * 0.35 : half * 0.35)), z + s * far + c * half * k)
      // 上向きを強めにして、影の側も土より暗くしない。暗くすると、葉が金物の刃に見える
      for (let k = 0; k < 2; k++) { nor.push(-s * side * 0.62 - c * 0.12, 0.8, c * side * 0.62 - s * 0.12); shade.push(Math.max(side > 0 ? 0.2 : 0, 0.7 - t * 2.4)) }
      if (i < N) { const a = from + i * 2; index.push(a, a + 1, a + 2); if (l.ratio[i + 1] > 0) index.push(a + 1, a + 3, a + 2) }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
  g.setIndex(index)
  return tint(g, tone, (y) => (y / 40) ** 2 * 1.6)
}

/** 広い葉が四方へ開く、低い株。葉は5枚だけにして、1枚ずつの形が読める大きさにする */
function broad(x: number, z: number, size: number, high: number, turn: number, tone: number, fine: boolean): THREE.BufferGeometry[] {
  return Array.from({ length: 5 }, (_, i) =>
    leaf(x, z, turn + (i / 5) * Math.PI * 2, { length: size * (i % 2 ? 1 : 0.86), w: size * 0.32, ratio: [0.12, 0.66, 0.96, 1, 0.84, 0.5, 0], rise: (t) => high * Math.sin(Math.PI * (0.1 + 0.62 * t)) }, tone, fine))
}

/** 細い葉が立つ株 */
function slim(x: number, z: number, h: number, rng: () => number, tone: number, fine: boolean): THREE.BufferGeometry[] {
  const turn = rng() * 6
  return Array.from({ length: 8 }, (_, i) => {
    const a = turn + ((i + rng() * 0.6) / 8) * Math.PI * 2
    const tall = h * (0.55 + rng() * 0.45)
    return leaf(x + Math.cos(a) * 3, z + Math.sin(a) * 3, a, { length: tall * (0.5 + rng() * 0.35), w: 2.6 + h * 0.012, ratio: [0.7, 1, 0.9, 0.6, 0], rise: (t) => tall * (1.9 * t - 1.15 * t * t) }, tone, fine)
  })
}

/** 割った石。上の平らな面に月が当たる */
function rock(x: number, z: number, r: number, h: number, rng: () => number, tone: number): THREE.BufferGeometry {
  const wide = Array.from({ length: 6 }, () => 0.8 + rng() * 0.35)
  return tint(stack([[r, 0], [r, h * 0.45], [r * 0.66, h], [0, h]], 6, rng() * 6, (i) => wide[i]).translate(x, 0, z), tone)
}

/** 草と石。群れに寄せ、群れの間は土のまま空ける。fine: false は影に使う粗い形 */
export function plants(R: number, fine: boolean): THREE.BufferGeometry[] {
  const rng = makeRng(3)
  const out: THREE.BufferGeometry[] = []
  const taken: [number, number, number][] = []
  for (const [x, z, room] of tuftSpots(R)) {
    const away = Math.hypot(x, z) - R - 9
    if (Math.sin(x / 41 + 0.6) + Math.sin(z / 37 + x / 90) < -0.35) continue
    // 道具のすぐ後ろに草があると、道具の輪郭が読めなくなる
    if (PROPS.some((q) => q.kind !== 'engawa' && Math.abs(q.x - x) < 48 && q.z > z && q.z - z < 120)) continue
    if (STONES.some((q) => Math.hypot(q.x - x, q.z - z) < q.rz + 8)) continue
    const kind = rng()
    const size = Math.min(18 + rng() * 10, Math.max(7, away))
    // 重なった株は1つの塊に見えるので、間を空ける
    if (taken.some(([a, b, r]) => Math.hypot(a - x, b - z) < (r + size) * 0.72)) continue
    taken.push([x, z, size])
    const tone = away > 110 ? 3 : 4
    const low = kind < 0.66 || room < 24
    // 小さい株は、葉が細かくつぶれて汚れに見える。縁ぎわの細い葉は、戦場の輪郭を隠す。どちらも石にする
    if (kind < 0.24 || room < 9 || (low ? size < 17 : away < 26)) out.push(rock(x, z, size * 0.55, Math.min(size * 0.5, room + 2), rng, tone))
    else if (low) out.push(...broad(x, z, size, Math.min(size * 0.75, room), rng() * 6, tone, fine))
    else out.push(...slim(x, z, Math.min(26 + rng() * 26, room), rng, tone, fine))
  }
  return out
}
