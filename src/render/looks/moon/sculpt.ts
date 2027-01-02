import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * 粘土をこねる道具。形を「表面までの距離」の式で書き、そこから面を起こす。
 * 球の寄せ集めにせず式で書くのは、つなぎ目がなめらかに溶けて、ひとかたまりの粘土に見えるため。
 */
export type Clod = (x: number, y: number, z: number) => number
export type V3 = [number, number, number]

const mix = (a: number, b: number, t: number): number => a + (b - a) * t
const clamp01 = (t: number): number => Math.min(1, Math.max(0, t))

export const egg = ([cx, cy, cz]: V3, [rx, ry, rz]: V3): Clod => (x, y, z) => {
  const [a, b, c] = [(x - cx) / rx, (y - cy) / ry, (z - cz) / rz]
  const k = Math.hypot(a, b, c)
  return k < 1e-4 ? -Math.min(rx, ry, rz) : (k * (k - 1)) / Math.hypot(a / rx, b / ry, c / rz)
}
/** 点を順につないだ、先で太さの変わる棒。角や取っ手に使う */
export const rope = (pts: V3[], r0: number, r1: number): Clod => {
  const n = pts.length - 1
  return (x, y, z) => {
    let best = 1e9
    for (let i = 0; i < n; i++) {
      const [a, b] = [pts[i], pts[i + 1]]
      const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const t = clamp01(((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz))
      best = Math.min(best, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) - mix(r0, r1, (i + t) / n))
    }
    return best
  }
}
export const block = ([cx, cy, cz]: V3, [hx, hy, hz]: V3, round: number): Clod => (x, y, z) => {
  const [a, b, c] = [Math.abs(x - cx) - hx + round, Math.abs(y - cy) - hy + round, Math.abs(z - cz) - hz + round]
  return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - round
}
/** 縦に立つ柱。下と上で太さが違ってよい。sides が 0 なら丸、3以上なら角柱 */
export const pillar = (y0: number, y1: number, r0: number, r1: number, round: number, sides = 0, turn = 0): Clod => (x, y, z) => {
  let r = Math.hypot(x, z)
  if (sides) {
    const step = (Math.PI * 2) / sides
    const a = Math.atan2(z, x) - turn
    r *= Math.cos(a - Math.round(a / step) * step)
  }
  const side = (r - mix(r0, r1, clamp01((y - y0) / (y1 - y0)))) * ((y1 - y0) / Math.hypot(y1 - y0, r1 - r0)) + round
  const cap = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + round
  return Math.hypot(Math.max(side, 0), Math.max(cap, 0)) + Math.min(Math.max(side, cap), 0) - round
}
/** 寝かせた輪 */
export const hoop = (R: number, r: number): Clod => (x, y, z) => Math.hypot(Math.hypot(x, z) - R, y) - r

/** なめらかに溶かし合わせる。k が大きいほど、つなぎ目が太い */
export const join = (k: number, ...all: Clod[]): Clod => (x, y, z) => {
  let d = all[0](x, y, z)
  for (let i = 1; i < all.length; i++) {
    const e = all[i](x, y, z)
    const h = Math.max(k - Math.abs(d - e), 0) / k
    d = Math.min(d, e) - (h * h * k) / 4
  }
  return d
}
/** 共通の部分だけ残す。岩の面を切り出すのに使う */
export const carve = (k: number, a: Clod, ...all: Clod[]): Clod => {
  const u = join(k, (x, y, z) => -a(x, y, z), ...all.map((c): Clod => (x, y, z) => -c(x, y, z)))
  return (x, y, z) => -u(x, y, z)
}
export const plane = ([nx, ny, nz]: V3, h: number): Clod => { const l = Math.hypot(nx, ny, nz); return (x, y, z) => (x * nx + y * ny + z * nz) / l - h }
export const hollow = (c: Clod): Clod => (x, y, z) => -c(x, y, z)
/** 左右で同じ形 */
export const twin = (c: Clod): Clod => (x, y, z) => c(x, y, Math.abs(z))
/** 置く場所と向きを変える */
export const put = (c: Clod, at: V3, rot: V3 = [0, 0, 0]): Clod => {
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(...at).invert().elements
  return (x, y, z) => c(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
}
/** 下の形にかぶさる、厚さ thick の層。area の中だけに残す。苔に使う */
export const coat = (c: Clod, thick: number, area: Clod): Clod => carve(thick * 1.6, (x, y, z) => c(x, y, z) - thick, area)
/** 指で押したような、ゆるいでこぼこ */
export const pressed = (c: Clod, depth: number, wave: number): Clod => (x, y, z) =>
  c(x, y, z) + depth * Math.sin(x / wave + 1.3) * Math.sin(y / wave + z / wave / 2) * Math.sin(z / wave - 0.7)

/**
 * 距離の式から面を起こす。cell は目の細かさ。
 * shade には、くぼみの深さ(0〜1)を入れる。near は、くぼみを調べるときに一緒に見る、まわりの形。
 */
export function mold(c: Clod, [x0, y0, z0]: V3, [x1, y1, z1]: V3, cell: number, near: Clod = c, reach = cell * 2.4): THREE.BufferGeometry {
  const [nx, ny, nz] = [x1 - x0, y1 - y0, z1 - z0].map((l) => Math.ceil(l / cell) + 2)
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k)
  const val = new Float32Array(nx * ny * nz)
  const [ox, oy, oz] = [x0 - cell / 2, y0 - cell / 2, z0 - cell / 2]
  // 面から遠いかたまりは、真ん中の1点だけ調べて済ませる。起動を待たせないため
  const B = 4
  const far = cell * B * 1.4
  for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
    const mid = c(ox + (i0 + 1.5) * cell, oy + (j0 + 1.5) * cell, oz + (k0 + 1.5) * cell)
    const skip = Math.abs(mid) > far
    for (let k = k0; k < Math.min(nz, k0 + B); k++) for (let j = j0; j < Math.min(ny, j0 + B); j++) for (let i = i0; i < Math.min(nx, i0 + B); i++) {
      val[at(i, j, k)] = skip ? mid : c(ox + i * cell, oy + j * cell, oz + k * cell)
    }
  }
  const id = new Int32Array(nx * ny * nz).fill(-1)
  const pos: number[] = []
  const nor: number[] = []
  const shade: number[] = []
  const e = cell * 0.2
  const g: V3 = [0, 0, 0]
  // 面の向き。正四面体の4つの角だけを調べる
  const slope = (x: number, y: number, z: number): void => {
    const [p, q, r, s] = [c(x + e, y - e, z - e), c(x - e, y - e, z + e), c(x - e, y + e, z - e), c(x + e, y + e, z + e)]
    g[0] = p - q - r + s; g[1] = r + s - p - q; g[2] = q + s - p - r
    const l = Math.hypot(...g) || 1
    for (let i = 0; i < 3; i++) g[i] /= l
  }
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let n = 0
    let [sx, sy, sz] = [0, 0, 0]
    for (let q = 0; q < 8; q++) for (let axis = 0; axis < 3; axis++) {
      if (q & (1 << axis)) continue
      const o = q | (1 << axis)
      const a = val[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]
      const b = val[at(i + (o & 1), j + ((o >> 1) & 1), k + (o >> 2))]
      if (a < 0 === b < 0) continue
      const t = a / (a - b)
      sx += (q & 1) + (axis === 0 ? t : 0); sy += ((q >> 1) & 1) + (axis === 1 ? t : 0); sz += (q >> 2) + (axis === 2 ? t : 0)
      n++
    }
    if (!n) continue
    let [x, y, z] = [ox + (i + sx / n) * cell, oy + (j + sy / n) * cell, oz + (k + sz / n) * cell]
    slope(x, y, z)
    const d = c(x, y, z)
    x -= g[0] * d; y -= g[1] * d; z -= g[2] * d
    slope(x, y, z)
    id[at(i, j, k)] = pos.length / 3
    pos.push(x, y, z)
    nor.push(...g)
    let dark = 0
    for (const h of [reach * 0.5, reach]) dark += clamp01(1 - near(x + g[0] * h, y + g[1] * h, z + g[2] * h) / h) * 0.5
    shade.push(dark)
  }
  const index: number[] = []
  const quad = (a: number, b: number, d: number, e2: number, flip: boolean): void => { if (flip) index.push(a, d, b, b, d, e2); else index.push(a, b, d, b, e2, d) }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = val[at(i, j, k)] < 0
    if (a !== val[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j - 1, k)], id[at(i, j, k)], !a)
    if (a !== val[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k - 1)], id[at(i, j, k)], !a)
    if (a !== val[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i - 1, j, k)], id[at(i, j, k)], !a)
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
  out.setIndex(index)
  return out
}

/**
 * 平らな所の目を間引く。細かい目で起こしてから間引くと、角や細い取っ手を残したまま軽くなる。
 * 隣の点へ寄せても、面の位置・向き・くぼみの暗さが変わらない点だけを消す。
 * bend は、向きの違いをどこまで許すか(1に近いほど厳しい)。0 なら、面の位置だけを見る(影に使う形)。
 */
export function thin(g: THREE.BufferGeometry, off: number, bend: number): THREE.BufferGeometry {
  const [pos, nor, shade] = ['position', 'normal', 'shade'].map((k) => g.getAttribute(k).array)
  const index = [...g.index!.array]
  const of: number[][] = Array.from({ length: shade.length }, () => [])
  index.forEach((v, i) => of[v].push(Math.floor(i / 3)))
  const around = (v: number): Set<number> => new Set(of[v].flatMap((t) => index.slice(t * 3, t * 3 + 3)).filter((u) => u !== v))
  const cross = (a: number, b: number, c: number): THREE.Vector3 => {
    const [p, q, r] = [a, b, c].map((i) => new THREE.Vector3().fromArray(pos, i * 3))
    return q.sub(p).cross(r.sub(p))
  }
  /** v を u へ寄せてよいか */
  const fits = (v: number, u: number, near: Set<number>): boolean => {
    if (bend && (Math.abs(shade[v] - shade[u]) > 0.12 || nor[v * 3] * nor[u * 3] + nor[v * 3 + 1] * nor[u * 3 + 1] + nor[v * 3 + 2] * nor[u * 3 + 2] < bend)) return false
    if ([...around(u)].filter((w) => near.has(w)).length !== 2) return false
    return of[v].every((t) => {
      const old = index.slice(t * 3, t * 3 + 3)
      if (old.includes(u)) return true
      const [a, b, c] = old.map((w) => (w === v ? u : w))
      const n = cross(a, b, c)
      const l = n.length()
      if (l < 0.05) return false
      n.divideScalar(l)
      const gap = [0, 1, 2].reduce((d, i) => d + n.getComponent(i) * (pos[v * 3 + i] - pos[a * 3 + i]), 0)
      return Math.abs(gap) < off && n.dot(cross(old[0], old[1], old[2]).normalize()) > 0.85
    })
  }
  for (let pass = 0; pass < 4; pass++) {
    const still = new Set<number>()
    for (let v = 0; v < of.length; v++) {
      if (!of[v].length || still.has(v)) continue
      const near = around(v)
      const u = [...near].find((w) => fits(v, w, near))
      if (u === undefined) continue
      for (const t of of[v]) {
        const gone = index.slice(t * 3, t * 3 + 3).includes(u)
        for (let i = t * 3; i < t * 3 + 3; i++) {
          if (gone) { if (index[i] !== v) of[index[i]] = of[index[i]].filter((q) => q !== t); index[i] = -1 }
          else if (index[i] === v) { index[i] = u; of[u].push(t) }
        }
      }
      of[v] = []
      for (const w of near) still.add(w)
    }
  }
  const id = new Map<number, number>()
  const packed = index.filter((v) => v >= 0).map((v) => { if (!id.has(v)) id.set(v, id.size); return id.get(v)! })
  const pick = (from: ArrayLike<number>, size: number): THREE.Float32BufferAttribute => new THREE.Float32BufferAttribute([...id.keys()].flatMap((v) => Array.from({ length: size }, (_, i) => from[v * size + i])), size)
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', pick(pos, 3))
  out.setAttribute('normal', pick(nor, 3))
  out.setAttribute('shade', pick(shade, 1))
  out.setIndex(packed)
  return out
}

/** 厚みのある葉や羽。根元が原点で、-x へのびる。rise は、根元から先までの高さの変わり方。真ん中に筋を1本入れる。N, M は縦と横の分け方 */
export function petal(length: number, width: (t: number) => number, thick: number, rise: (t: number) => number, N = 8, M = 8): THREE.BufferGeometry {
  const pos: number[] = []
  const shade: number[] = []
  const index: number[] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N
    const w = Math.max(0.05, width(t))
    for (let j = 0; j < M; j++) {
      const a = (j / M) * Math.PI * 2 + Math.PI / 2
      const ridge = j === 0 && i < N
      pos.push(-t * length, rise(t) + Math.sin(a) * Math.min(thick, w) * (ridge ? 0.45 : 1), Math.cos(a) * w)
      shade.push(ridge ? 0.9 : 0)
      if (i < N) { const [p, q] = [i * M + j, i * M + ((j + 1) % M)]; index.push(p, q, p + M, q, q + M, p + M) }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

/** 1回で描けるように、形をまとめる */
export const lump = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => { const g = mergeGeometries(list); for (const o of list) o.dispose(); return g }
