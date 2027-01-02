import * as THREE from 'three'
import { makeRng } from '../../sim/math.ts'
import type { Patch } from '../../sim/region.ts'
import { box, mark, pieces, SIDES } from './props.ts'
import { blade, place, prism, rock } from './shapes.ts'

/** 地形の部品 [形, 明るさの段, 置き場所(無ければ、その物の中心)]。原点がその物の中心、床は y=0、長い物は x に沿う */
export type Piece = [THREE.BufferGeometry, number | Float32Array, [number, number]?, Float32Array?]

/** 石灯籠の大きさの倍率と、火の高さ */
export const POST_SCALE = 0.72
export const WICK = 66
/** 置き灯籠の火の高さ */
export const LAMP_WICK = 24

/** 先ほど揺れる葉。明るさは根もとから先へ上げる */
function leaf(g: THREE.BufferGeometry, tone: number, sway: number): Piece {
  const f = g.index ? g.toNonIndexed() : g
  const p = f.getAttribute('position')
  const up = Float32Array.from({ length: p.count }, (_, i) => p.getY(i))
  return [f, up.map((y) => tone + Math.min(0.9, y * 0.05)), undefined, up.map((y) => y * sway)]
}

/** 角ばった大石と、寄りそう小石 */
function stones(r: number, seed: number): Piece[] {
  const rng = makeRng(seed)
  const a = rng() * 6.28
  const out: Piece[] = [[place(rock(r, seed, 1, 0.13), [0, r * 0.22, 0], [0, a, 0], [1.04, 0.86, 0.98]), 1.7]]
  const n = r > 22 ? 2 : 1
  for (let i = 0; i < n; i++) {
    const t = 0.5 + i * 2.2 + rng()
    out.push([place(rock(r * (0.34 - i * 0.08), seed + 5 + i), [Math.cos(t) * r * 0.9, r * 0.1, Math.sin(t) * r * 0.86], [0, t, 0], [1, 0.8, 1]), 1.3])
  }
  return out
}

/** 低い茂み。丸い葉を3段に重ねる。中へ入れる物なので、岩より低く、輪郭をばらつかせる */
function bush(r: number, seed: number): Piece[] {
  const rng = makeRng(seed)
  return [[11, 0.98, 0.2], [8, 0.66, 0.62], [4, 0.34, 1.05]].flatMap(([n, out, tilt], row) => Array.from({ length: n }, (_, i): Piece => {
    const a = (i / n) * 6.283 + row * 0.5 + rng() * 0.3
    const long = r * (0.62 + rng() * 0.16)
    return leaf(place(blade(long, r * 0.42, 2.4, long * 0.1, 0.55, 4), [Math.cos(a) * r * (out - 0.5), 3 + row * 4.5, -Math.sin(a) * r * (out - 0.5)], [0, a, tilt + rng() * 0.16]), 0.75 + row * 0.5 + (i % 3) * 0.4, 0.022)
  }))
}

/** 長い物を、区切りごとに並べる。区切りごとに置き場所を持たせ、影と透かしを合わせる */
const row = (half: number, step: number, make: (x: number, i: number) => Piece[]): Piece[] => {
  const n = Math.max(1, Math.round((half * 2) / step))
  return Array.from({ length: n }, (_, i) => { const x = ((i + 0.5) / n - 0.5) * half * 2; return make(x, i).map(([g, t, , s]): Piece => [g, t, [x, 0], s]) }).flat()
}

/** 道具の形を、データの大きさに合わせる */
const sized = (kind: Parameters<typeof pieces>[0], k: number, dx = 0): Piece[] => pieces(kind).map(([g, t]) => [place(g, [dx * k, 0, 0], [0, 0, 0], [k, k, k]), t])

const EYE = new THREE.Vector3(0, 0.819, 0.574)
/**
 * 岩の表面に沿う線。points は、画面で見た、岩の中心からの横と上。shift だけ右へずらす。
 * カメラの側から岩へ光を当てて、当たった所をつなぐ
 */
function crack(on: THREE.BufferGeometry, points: [number, number][], shift: number, wide: number): THREE.BufferGeometry {
  const mesh = new THREE.Mesh(on, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  const ray = new THREE.Raycaster()
  const at: THREE.Vector3[] = []
  for (let i = 1; i < points.length; i++) {
    for (let k = i === 1 ? 0 : 1; k <= 4; k++) {
      const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * (k / 4) + shift
      const y = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * (k / 4)
      ray.set(new THREE.Vector3(x, y * 0.574, -y * 0.819).addScaledVector(EYE, 200), EYE.clone().negate())
      const [hit] = ray.intersectObject(mesh)
      if (hit) at.push(hit.point.addScaledVector(EYE, shift ? 0.7 : 1))
    }
  }
  const pos = at.slice(1).flatMap((q, i) => {
    const o = at[i]
    // 先へ行くほど細くする
    const [w0, w1] = [i, i + 1].map((n) => (wide / 2) * Math.min(1, 1.25 - (n / at.length) * 0.8))
    return [o.x - w0, o.y, o.z, o.x + w0, o.y, o.z, q.x - w1, q.y, q.z, o.x + w0, o.y, o.z, q.x + w1, q.y, q.z, q.x - w1, q.y, q.z]
  })
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 影を落とす部品か。細い葉の影は、地面をうるさくするだけなので除く */
export const casts = (p: Patch, piece: Piece): boolean => p.look !== 'bamboo' || !piece[3]

/** 地形1つぶんの部品 */
export function landPieces(p: Patch, seed: number): Piece[] {
  const half = p.half ?? 0
  const rng = makeRng(seed)
  const jit = (k: number): number => (rng() - 0.5) * k
  switch (p.look) {
    case 'pot': return sized('pot', p.r / 38)
    case 'geta': return sized('geta', (half + p.r) / 45)
    case 'broom': return sized('broom', ((half + p.r) * 2) / 345, -32.5)
    case 'wall': // 積んだ敷き石
      return row(half + p.r * 0.5, 27, (x) => [
        [place(box(26, 15, 27), [x, 7.5, jit(2)], [0, jit(0.08), 0]), 1.1 + jit(0.5)],
        [place(box(24, 12, 25), [x + jit(3), 21, jit(3)], [jit(0.06), jit(0.14), jit(0.06)]), 1.7 + jit(0.5)],
      ])
    case 'bamboo': {
      const lean = jit(0.1)
      return [
        ...[0, 1, 2, 3].map((i): Piece => [place(prism(5.6 - i * 0.3, 6.4 - i * 0.3, 23, 8), [lean * i * 23, 12 + i * 24, 0], [0, 0, -lean]), 1.5]),
        ...[1, 2, 3].map((i): Piece => [place(prism(6.6 - i * 0.3, 6.6 - i * 0.3, 2, 8), [lean * i * 23 - lean * 12, i * 24, 0]), 2.9]),
        [place(prism(4.7, 4.7, 0.6, 8), [lean * 84, 95.5, 0]), -0.6],
        ...[0, 1, 2, 3, 4].map((i): Piece => leaf(place(blade(20 + jit(8), 6, 1.5, -7, 0.4, 4), [lean * (58 + i * 7), 60 + i * 7, 0], [0, i * 2.4 + jit(0.6), 0.5]), 0.3, 0.03)),
      ]
    }
    case 'fence':
      return [
        ...row(half + p.r * 0.7, 9, (x, i) => [[place(prism(3.4, 3.8, 33 + (i % 2) * 3, 6), [x, 17, 0]), 1.3 + (i % 3) * 0.25], [place(prism(3.4, 3.4, 0.6, 6), [x, 34 + (i % 2) * 1.5, 0]), 2.9]]),
        ...[11, 26].flatMap((y) => row(half + p.r * 0.7, 30, (x) => [[place(prism(2.6, 2.6, 31, 6), [x, y, 4.4], [0, 0, Math.PI / 2]), 2.1]])),
      ]
    case 'weak': // 傾いて、竹が何本も抜けた垣根。ほかの垣根より明るく、縄がほどけている
      return [
        ...row(half + p.r * 0.5, 11, (x, i) => i % 3 === 2
          ? [[place(prism(3.2, 3.8, 11, 6), [x, 5.5, 0], [0, 0, 0.2]), 2.2]]
          : [[place(prism(3.4, 3.8, 30, 6), [x, 14, 2 + jit(4)], [0.3 + jit(0.3), 0, jit(0.5)]), 2 + jit(0.5)]]),
        [place(prism(2.4, 2.4, half * 1.5, 6), [4, 15, 6], [0, 0.06, Math.PI / 2 - 0.16]), 2.7],
        ...[-0.5, 0.15, 0.7].map((t): Piece => [place(new THREE.TorusGeometry(4.6, 1.3, 5, 9), [half * t, 16 - t * 5, 4], [0, Math.PI / 2, 0]), 3.3]),
      ]
    case 'cracked': { // ひびの入った大岩。ひびは暗く、片側の縁だけが光る
      const { r } = p
      const big = place(rock(r * 1.02, 47, 1, 0.1), [0, r * 0.34, 0], [0, 0.5, 0], [1, 1.02, 0.95])
      const lines: [number, number][][] = [
        [[-4, 40], [5, 27], [-5, 17], [6, 5], [-2, -6], [5, -17], [1, -30]],
        [[-5, 17], [-17, 12], [-24, 1]], [[6, 5], [18, 1], [27, -11]], [[-2, -6], [-13, -14]],
      ]
      return [
        [big, 2],
        ...lines.flatMap((l): Piece[] => [[crack(big, l, 1.9, 1.7), 4.2], [crack(big, l, 0, 2.4), -4]]),
        ...[0.5, 1.9, 2.6, 4].map((a, i): Piece => [place(rock(5 + (i % 2) * 2, 60 + i), [Math.cos(a) * r * 1.06, 2.5, Math.sin(a) * r * 1.02]), 2]),
      ]
    }
    case 'pillar': // 縁側の柱。上は切り口だけを見せる
      return [
        [place(prism(p.r * 0.96, p.r * 1.12, 8, 9), [0, 4, 0]), 1.2],
        [place(box(20, 78, 20), [0, 46, 0]), 0.9], [place(box(20, 2, 20), [0, 86, 0]), 2.6],
        ...[-5, 4].map((x): Piece => [place(box(1.4, 76, 0.8), [x, 46, 10.3]), -0.2]),
      ]
    case 'step': // 沓脱石
      return [[place(box((half + p.r) * 2 - 8, 17, p.r * 2), [0, 8.5, 0]), 1.3], [place(box((half + p.r) * 2 - 14, 4, p.r * 2 - 6), [0, 19, 0]), 2.1]]
    default: return p.kind === 'bush' ? bush(p.r, seed) : stones(p.r, seed)
  }
}

/** 石灯籠。窓の紙は別に返す */
export const lanternPieces = (): Piece[] => pieces('lantern').map(([g, t]) => [place(g, [0, 0, 0], [0, 0, 0], [POST_SCALE, POST_SCALE, POST_SCALE]), t])
export const lanternPanes = (): THREE.BufferGeometry[] => SIDES.map((i) => {
  const a = ((i + 0.5) * Math.PI) / 3
  return place(new THREE.PlaneGeometry(22, 40).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * 21, 93, Math.sin(a) * 21), [0, 0, 0], [0, 0, 0], [POST_SCALE, POST_SCALE, POST_SCALE])
})

/** 床下に置かれた、小さな置き灯籠 */
export const lampPieces = (): Piece[] => [
  [place(box(27, 5, 27), [0, 2.5, 0]), 1.6],
  ...[-1, 1].flatMap((x) => [-1, 1].map((z): Piece => [place(box(3.4, 30, 3.4), [x * 9.6, 20, z * 9.6]), 0.5])),
  [place(box(25, 3, 25), [0, 36, 0]), 2.4], [place(prism(6, 20, 9, 4), [0, 42, 0], [0, Math.PI / 4, 0]), 1.3],
  [place(new THREE.TorusGeometry(5.5, 1.2, 5, 10), [0, 50, 0]), 2.2],
]
export const lampPanes = (): THREE.BufferGeometry[] => [0, 1, 2, 3].map((i) => place(new THREE.PlaneGeometry(17, 27), [Math.sin((i * Math.PI) / 2) * 9, 20.5, Math.cos((i * Math.PI) / 2) * 9], [0, (i * Math.PI) / 2, 0]))

/** つるを掛ける杭。水ぎわに立つ */
export const stakePieces = (): Piece[] => [
  [place(prism(4, 4.8, 24, 7), [0, 12, 0]), 2.8], [place(prism(4.1, 4.1, 0.6, 7), [0, 24.3, 0]), 3],
  ...[7, 12, 17].map((y): Piece => [place(new THREE.TorusGeometry(5, 1.5, 5, 9), [0, y, 0], [Math.PI / 2 + 0.25, 0, 0]), 4]),
  leaf(place(blade(13, 7, 1.5, 3, 0.5, 4), [3, 14, 3], [0, -0.7, 0.3]), 1.4, 0.03),
]

/** 形に、明るさの段、ゆれ、置き場所を持たせて、場に置く */
export function settle(list: Piece[], x: number, z: number, turn = 0): THREE.BufferGeometry[] {
  const c = Math.cos(turn)
  const s = Math.sin(turn)
  const set = new THREE.Matrix4().makeRotationY(-turn).setPosition(x, 0, z)
  return list.map(([g, tone, at = [0, 0], sway]) => {
    const f = mark(g, tone, sway).applyMatrix4(set)
    const n = f.getAttribute('position').count
    const root = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) root.set([x + at[0] * c - at[1] * s, z + at[0] * s + at[1] * c], i * 2)
    f.setAttribute('root', new THREE.BufferAttribute(root, 2))
    return f
  })
}
