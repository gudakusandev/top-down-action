import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { faceted } from '../../garden.ts'
import { soften } from '../../materials.ts'

type V3 = [number, number, number]
const euler = new THREE.Euler()
const turn = new THREE.Quaternion()

/** 形を置く。向きは y、z、x の順に回す(先に前後へ倒し、あとで左右へ開く) */
export function place(g: THREE.BufferGeometry, at: V3, rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1]): THREE.BufferGeometry {
  turn.setFromEuler(euler.set(...rot, 'YZX'))
  return g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), turn, new THREE.Vector3(...scale)))
}

/** 描く回数を減らすため、同じ材質の形を1つにまとめる */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = list.map((g) => { const f = g.index ? g.toNonIndexed() : g; if (f !== g) g.dispose(); f.deleteAttribute('uv'); return f })
  const out = mergeGeometries(flat)
  for (const g of flat) g.dispose()
  return out
}

export const ball = (r: number, w = 14, h = 10): THREE.BufferGeometry => new THREE.SphereGeometry(r, w, h)

/**
 * 葉、羽、角のもと。根元が原点で、+x へ伸びる。
 * wide: 幅 / thick: 厚み / bend: 先がどれだけ上へ反るか / belly: いちばん幅の広い所(0: 根元 / 1: 先)
 */
export function blade(long: number, wide: number, thick: number, bend = 0, belly = 0.4, n = 8): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 8, n).rotateZ(-Math.PI / 2)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const peak = belly / (1 - belly)
  for (let i = 0; i < p.count; i++) {
    const t = (p.getX(i) + 1) / 2
    const s = Math.hypot(p.getY(i), p.getZ(i)) || 1
    // 根元と先で細くなる幅
    const w = t <= 0 || t >= 1 ? 0 : (t ** peak * (1 - t)) / (belly ** peak * (1 - belly))
    p.setXYZ(i, t * long, (p.getY(i) / s) * thick * 0.5 * Math.sqrt(w) + bend * t * t, (p.getZ(i) / s) * wide * 0.5 * w ** 0.8)
  }
  g.computeVertexNormals()
  return g
}

/** 角ばった石。どこから見ても面の向きがはっきりし、灯りの向きが読める */
export function rock(r: number, seed: number, detail = 0, rough = 0.16): THREE.BufferGeometry {
  const g = detail ? new THREE.IcosahedronGeometry(1, detail) : new THREE.DodecahedronGeometry(1)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const h = Math.sin(Math.round(x * 50) * 12.9 + Math.round(y * 50) * 78.2 + Math.round(z * 50) * 37.7 + seed) * 43758.5
    const k = r * (1 + ((h - Math.floor(h)) * 2 - 1) * rough)
    p.setXYZ(i, x * k, y * k, z * k)
  }
  g.computeVertexNormals()
  return g
}

/** 角ばった柱や円すい */
export const prism = (top: number, bottom: number, h: number, n: number): THREE.BufferGeometry => faceted(new THREE.CylinderGeometry(top, bottom, h, n))

/** 両端が細い三日月。床に寝かせてあり、-x 側が開く */
export function crescent(r: number, thick: number): THREE.BufferGeometry {
  const arc = Math.PI * 1.35
  const g = new THREE.TorusGeometry(r, 1, 6, 14, arc)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    let a = Math.atan2(p.getY(i), p.getX(i))
    if (a < -0.01) a += Math.PI * 2
    const w = thick * Math.sin(Math.PI * Math.min(1, a / arc)) ** 0.7 + 0.15
    const q = Math.hypot(p.getX(i), p.getY(i)) - r
    p.setXYZ(i, Math.cos(a) * (r + q * w), Math.sin(a) * (r + q * w), p.getZ(i) * w)
  }
  g.rotateZ(-arc / 2).rotateX(-Math.PI / 2)
  g.computeVertexNormals()
  return g
}

/** 立てた月の輪。左上が太く、右下は糸のように細い。同じ太さの輪だと、かごの取っ手に見える */
export function halo(r: number, thick: number): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(r, 1, 6, 30)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getY(i), p.getX(i))
    const w = 0.55 + (thick - 0.55) * (0.5 + 0.5 * Math.cos(a - 2.1)) ** 1.5
    // 外の縁は真円のまま、内へだけ太らせる
    const q = Math.hypot(p.getX(i), p.getY(i)) - r
    p.setXYZ(i, Math.cos(a) * (r - w + q * w), Math.sin(a) * (r - w + q * w), p.getZ(i) * w)
  }
  g.computeVertexNormals()
  return g
}

/** 体へ埋まる側の輪郭線を、内へ引っこめて消す。つなぎ目に線が出ると、口や傷に見える */
export function seal(g: THREE.BufferGeometry, inside: (x: number, y: number, z: number) => boolean): THREE.BufferGeometry {
  const p = g.getAttribute('position')
  const n = soften(g).getAttribute('soft') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) if (inside(p.getX(i), p.getY(i), p.getZ(i))) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i))
  return g
}
