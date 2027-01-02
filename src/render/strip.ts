import * as THREE from 'three'
import type { Pose } from '../sim/shapes.ts'
import type { Shape } from '../sim/types.ts'

const MAX = 73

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

/** 技の範囲。計算部分の shapes.ts と同じ寸法で描く */
export function shapePairs(shape: Shape, p: Pose): Pairs {
  switch (shape.type) {
    case 'arc': {
      const h = (shape.halfAngle * Math.PI) / 180
      return arcPairs(p.x, p.z, p.radius + shape.inner, p.radius + shape.outer, p.facing - h, p.facing + h, 24)
    }
    case 'line':
    case 'shot': {
      const near = p.radius + (shape.type === 'line' ? shape.inner : 0)
      const far = p.radius + (shape.type === 'line' ? shape.outer : shape.range)
      const w = shape.type === 'line' ? shape.halfWidth : shape.radius
      const c = Math.cos(p.facing)
      const s = Math.sin(p.facing)
      return [-w, w].map((k) => [p.x + c * near - s * k, p.z + s * near + c * k, p.x + c * far - s * k, p.z + s * far + c * k])
    }
    case 'circle': {
      const t = shape.at === 'target'
      return arcPairs(t ? p.aimX : p.x, t ? p.aimZ : p.z, 0, shape.radius, 0, Math.PI * 2, 36)
    }
  }
}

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
      const f = typeof from === 'number' ? from : from(i / (n - 1))
      this.pos[i * 6] = ix + (ox - ix) * f
      this.pos[i * 6 + 2] = iz + (oz - iz) * f
      this.pos[i * 6 + 3] = ix + (ox - ix) * to
      this.pos[i * 6 + 5] = iz + (oz - iz) * to
    }
    this.attr.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, (n - 1) * 6)
  }
}

/** 帯の外周をなぞる1画素の線 */
export class Edge {
  line: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>
  private pos = new Float32Array(MAX * 6)
  private attr: THREE.BufferAttribute
  constructor(material: THREE.LineBasicMaterial, order: number) {
    const g = new THREE.BufferGeometry()
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', this.attr)
    this.line = new THREE.LineLoop(g, material)
    this.line.frustumCulled = false
    this.line.renderOrder = order
  }
  set(pairs: Pairs): void {
    const n = Math.min(MAX, pairs.length)
    for (let i = 0; i < n; i++) {
      const [ix, iz, ox, oz] = pairs[i]
      this.pos[i * 3] = ox
      this.pos[i * 3 + 2] = oz
      const k = (2 * n - 1 - i) * 3
      this.pos[k] = ix
      this.pos[k + 2] = iz
    }
    // 円は外側の1周だけ。中心へ戻る線を引かない
    const [, , fx, fz] = pairs[0]
    const [, , lx, lz] = pairs[n - 1]
    const round = Math.hypot(fx - lx, fz - lz) < 0.01
    this.attr.needsUpdate = true
    this.line.geometry.setDrawRange(0, round ? n : n * 2)
  }
}
