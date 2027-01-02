import * as THREE from 'three'
import type { Pose } from '../sim/shapes.ts'
import type { Shape } from '../sim/types.ts'
import { ROW } from './materials.ts'

const MAX = 220

/** 内側の点と外側の点の組を並べて作る帯。地面に置く範囲や輪は、すべてこれで描く */
export type Pairs = [ix: number, iz: number, ox: number, oz: number][]

export function arcPairs(cx: number, cz: number, r0: number, r1: number, from: number, to: number, n = 40): Pairs {
  const out: Pairs = []
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n
    const c = Math.cos(a)
    const s = Math.sin(a)
    out.push([cx + c * r0, cz + s * r0, cx + c * r1, cz + s * r1])
  }
  return out
}

/** くの字。a の向きを指す。size: 先から端までの長さ / thick: 太さ */
export function chevron(x: number, z: number, a: number, size: number, thick: number): Pairs {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [-1, 0, 1].map((k) => {
    const f = size * (0.5 - Math.abs(k))
    const [px, pz] = [x + c * f - s * k * size, z + s * f + c * k * size]
    return [px - c * thick, pz - s * thick, px, pz]
  })
}

const TAU = Math.PI * 2
const rad = (deg: number): number => (deg * Math.PI) / 180

/** 技の範囲。計算部分の shapes.ts と同じ寸法で描く。離れた円に分かれる技は、いくつもの部分になる */
export function shapeParts(shape: Shape, p: Pose): Pairs[] {
  const c = Math.cos(p.facing)
  const s = Math.sin(p.facing)
  switch (shape.type) {
    case 'arc':
      return [arcPairs(p.x, p.z, p.radius + shape.inner, p.radius + shape.outer, p.facing - rad(shape.halfAngle), p.facing + rad(shape.halfAngle), shape.halfAngle > 90 ? 48 : 24)]
    case 'line':
    case 'shot': {
      const near = p.radius + (shape.type === 'line' ? shape.inner : 0)
      const far = p.radius + (shape.type === 'line' ? shape.outer : shape.range)
      const w = shape.type === 'line' ? shape.halfWidth : shape.radius
      return [[-w, w].map((k) => [p.x + c * near - s * k, p.z + s * near + c * k, p.x + c * far - s * k, p.z + s * far + c * k])]
    }
    case 'circle': {
      const t = shape.at === 'target'
      return [arcPairs(t ? p.aimX : p.x, t ? p.aimZ : p.z, 0, shape.radius, 0, TAU, 36)]
    }
    case 'bar': {
      // 長い向きの真ん中から、両側へ
      const at = (f: number, w: number): [number, number] => [p.aimX + c * f - s * w, p.aimZ + s * f + c * w]
      return [-1, 1].map((k): Pairs => [-1, 1].map((n) => [...at(n * k * shape.halfWidth, 0), ...at(n * k * shape.halfWidth, k * shape.halfLength)]))
    }
    case 'cluster':
      return shape.spots.map(([f, w]) => arcPairs(p.aimX + c * f - s * w, p.aimZ + s * f + c * w, 0, shape.radius, 0, TAU, 24))
    case 'ring': {
      const half = Math.PI - rad(shape.open)
      // 縮む輪の通り道すべて。満ちるときは、外から中へ
      return [arcPairs(p.aimX, p.aimZ, shape.radius + shape.thick / 2, 0, p.facing - half, p.facing + half, 48)]
    }
    case 'none':
      return []
  }
}

/** いくつもの部分を、1本の帯につなぐ。つなぎ目はつぶして見えなくする */
export function join(parts: Pairs[]): Pairs {
  if (parts.length < 2) return parts[0] ?? []
  const shut = ([x, z]: Pairs[number]): Pairs[number] => [x, z, x, z]
  return parts.flatMap((q) => [shut(q[0]), ...q, shut(q[q.length - 1])])
}
export const shapePairs = (shape: Shape, p: Pose): Pairs => join(shapeParts(shape, p))

/** 外まわりの点を、ひと回り並べる下書き。x と、画面の縦にそろえた z */
const loop = new Float32Array(MAX * 4)

export class Strip {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private pos = new Float32Array(MAX * 6)
  private attr: THREE.BufferAttribute
  constructor(material: THREE.MeshBasicMaterial, order: number) {
    const g = new THREE.BufferGeometry()
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', this.attr)
    const index: number[] = []
    for (let i = 0; i < MAX - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    g.setIndex(index)
    this.mesh = new THREE.Mesh(g, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = order
  }
  /** from〜to は、内側(0)から外側(1)のどこまで塗るか。from は、帯の始まり(0)から終わり(1)の場所ごとに変えられる */
  set(pairs: Pairs, from: number | ((k: number) => number) = 0, to = 1): void {
    const n = Math.min(MAX, pairs.length)
    for (let i = 0; i < n; i++) {
      const [ix, iz, ox, oz] = pairs[i]
      const f = typeof from === 'number' ? from : from(i / Math.max(1, n - 1))
      this.pos[i * 6] = ix + (ox - ix) * f
      this.pos[i * 6 + 2] = iz + (oz - iz) * f
      this.pos[i * 6 + 3] = ix + (ox - ix) * to
      this.pos[i * 6 + 5] = iz + (oz - iz) * to
    }
    this.end(n)
  }
  /** 範囲の外側に沿う縁。どの向きでも、画面で px 画素の太さにする */
  rim(parts: Pairs[], px: number): void {
    let n = 0
    for (const q of parts) {
      const last = q.length - 1
      // 円は外側の1周だけ
      const round = Math.hypot(q[0][2] - q[last][2], q[0][3] - q[last][3]) < 0.01
      let m = 0
      for (let i = round ? 1 : 0; i <= last; i++, m++) { loop[m * 2] = q[i][2]; loop[m * 2 + 1] = q[i][3] / ROW }
      for (let i = last; i >= 0 && !round; i--, m++) { loop[m * 2] = q[i][0]; loop[m * 2 + 1] = q[i][1] / ROW }
      let turn = 0
      for (let i = 0, j = m - 1; i < m; j = i++) turn += loop[j * 2] * loop[i * 2 + 1] - loop[j * 2 + 1] * loop[i * 2]
      for (let i = 0; i <= m; i++) {
        const o = (i % m) * 2, a = ((i + m - 1) % m) * 2, b = ((i + 1) % m) * 2
        const x = loop[o], z = loop[o + 1]
        const ax = x - loop[a], az = z - loop[a + 1], bx = loop[b] - x, bz = loop[b + 1] - z
        const d = Math.hypot(ax, az) || 1, e = Math.hypot(bx, bz) || 1
        // 両どなりの辺の外向きを足す。角では、太さが変わらないように伸ばす
        const nx = az / d + bz / e, nz = -ax / d - bx / e
        const k = (Math.sign(turn) * px * 2) / Math.max(1, nx * nx + nz * nz)
        // 部分と部分のつなぎ目は、つぶして見えなくする
        if (i === 0) n = this.put(n, x, z, x, z)
        n = this.put(n, x, z, x + nx * k, z + nz * k)
        if (i === m) n = this.put(n, x, z, x, z)
      }
    }
    this.end(n)
  }
  private put(n: number, ix: number, iz: number, ox: number, oz: number): number {
    if (n >= MAX) return n
    const i = n * 6
    this.pos[i] = ix
    this.pos[i + 2] = iz * ROW
    this.pos[i + 3] = ox
    this.pos[i + 5] = oz * ROW
    return n + 1
  }
  private end(n: number): void {
    this.attr.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6)
  }
}

/** 帯の外周をなぞる1画素の線 */
export class Edge {
  line: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>
  private pos = new Float32Array(MAX * 12)
  private attr: THREE.BufferAttribute
  constructor(material: THREE.LineBasicMaterial, order: number) {
    const g = new THREE.BufferGeometry()
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', this.attr)
    this.line = new THREE.LineSegments(g, material)
    this.line.frustumCulled = false
    this.line.renderOrder = order
  }
  set(parts: Pairs[]): void {
    let n = 0
    const put = (ax: number, az: number, bx: number, bz: number): void => {
      if (n + 6 > this.pos.length) return
      this.pos.set([ax, 0, az, bx, 0, bz], n)
      n += 6
    }
    for (const pairs of parts) {
      const last = pairs[pairs.length - 1]
      const first = pairs[0]
      // 円は外側の1周だけ。中心へ戻る線を引かない
      const round = Math.hypot(first[2] - last[2], first[3] - last[3]) < 0.01
      for (let i = 1; i < pairs.length; i++) {
        const [a, b] = [pairs[i - 1], pairs[i]]
        put(a[2], a[3], b[2], b[3])
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01) put(a[0], a[1], b[0], b[1])
      }
      if (!round) for (const e of [first, last]) put(...e)
    }
    this.attr.needsUpdate = true
    this.line.geometry.setDrawRange(0, n / 3)
  }
}
