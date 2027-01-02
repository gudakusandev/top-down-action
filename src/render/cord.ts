import * as THREE from 'three'
import { overlay } from './materials.ts'

export type P3 = [x: number, y: number, z: number]

const LONG = 64
/** 空中も通れる帯。糸、つる、走り抜けた跡に使う。太さは画面の画素で決まり、体の前と後ろを正しく通る */
export class Ribbon {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private pos = new Float32Array(LONG * 6)
  private attr: THREE.BufferAttribute
  private sin: number
  private cos: number
  /** sin, cos: 見下ろす角度 */
  constructor(sin: number, cos: number) {
    this.sin = sin
    this.cos = cos
    const g = new THREE.BufferGeometry()
    this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', this.attr)
    const index: number[] = []
    for (let i = 0; i < LONG - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    g.setIndex(index)
    this.mesh = new THREE.Mesh(g, overlay('#000'))
    this.mesh.frustumCulled = false
  }
  /** width: 帯の始まり(0)から終わり(1)の場所ごとの太さ。more は、全体に足す太さ */
  set(pts: P3[], width: (k: number) => number, more = 0): void {
    const n = Math.min(LONG, pts.length)
    for (let i = 0; i < n; i++) {
      const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(n - 1, i + 1)]]
      // 画面の上での進む向きに、直角な向きへ広げる
      const dx = b[0] - a[0]
      const dy = (b[1] - a[1]) * this.cos - (b[2] - a[2]) * this.sin
      const len = Math.hypot(dx, dy) || 1
      const w = (width(i / Math.max(1, n - 1)) + more) / 2
      const [nx, ny] = [(-dy / len) * w, (dx / len) * w]
      const [x, y, z] = pts[i]
      this.pos.set([x + nx, y + ny * this.cos, z - ny * this.sin, x - nx, y - ny * this.cos, z + ny * this.sin], i * 6)
    }
    this.attr.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6)
  }
}

const MANY = 120
/** 1本は、暗い縁の三角1枚と、明るい側と暗い側の三角 */
const VERTS = 9
/** 地面から突き出る、とげや芽。すべてを1つの形にまとめて描く。板のまま、いつもカメラへ向ける */
export class Spikes {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  private pos = new Float32Array(MANY * VERTS * 3)
  private col = new Float32Array(MANY * VERTS * 3)
  private n = 0
  constructor() {
    const g = new THREE.BufferGeometry()
    for (const [k, a] of [['position', this.pos], ['color', this.col]] as const) g.setAttribute(k, new THREE.BufferAttribute(a, 3).setUsage(THREE.DynamicDrawUsage))
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }))
    this.mesh.frustumCulled = false
  }
  clear(): void { this.n = 0 }
  /** lean: 先の横へのずれ / tones: 縁、明るい側、暗い側 */
  add(x: number, z: number, high: number, wide: number, lean: number, tones: [THREE.Color, THREE.Color, THREE.Color]): void {
    if (this.n >= MANY) return
    const at = this.n++ * VERTS * 3
    const tip: P3 = [x + lean, high, z]
    this.pos.set([
      x - wide - 1.3, 0, z - 0.4, x + wide + 1.3, 0, z - 0.4, tip[0], high + 3, z - 0.4,
      x - wide, 0, z, x + wide * 0.1, 0, z, ...tip,
      x + wide * 0.1, 0, z, x + wide, 0, z, ...tip,
    ], at)
    tones.forEach((c, i) => { for (let k = 0; k < 3; k++) this.col.set([c.r, c.g, c.b], at + (i * 3 + k) * 3) })
  }
  flush(): void {
    const { geometry: g } = this.mesh
    g.setDrawRange(0, this.n * VERTS)
    this.mesh.visible = this.n > 0
    if (this.n) for (const k of ['position', 'color']) g.attributes[k].needsUpdate = true
  }
}
