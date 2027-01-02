import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { faceted } from '../garden.ts'

type V3 = [number, number, number]
const euler = new THREE.Euler()
const turn = new THREE.Quaternion()

/** 形を置く。向きは y、z、x の順に回す(先に前後へ倒し、あとで左右へ開く) */
export function place(g: THREE.BufferGeometry, at: V3, rot: V3 = [0, 0, 0], scale: V3 = [1, 1, 1]): THREE.BufferGeometry {
  turn.setFromEuler(euler.set(...rot, 'YZX'))
  return g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), turn, new THREE.Vector3(...scale)))
}

/** +x へ伸びる形を、dir の向きへ伸ばして置く */
export const aim = (g: THREE.BufferGeometry, at: V3, [x, y, z]: V3): THREE.BufferGeometry =>
  place(g, at, [0, Math.atan2(-z, x), Math.atan2(y, Math.hypot(x, z))])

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

/**
 * 三日月。半径 outer の円から、+x へ shift ずらした半径 inner の円を切り抜いた形。口は +x、面は +z を向く。
 * 太い腹と細い先の差をはっきり付ける。同じ太さの輪だと、取っ手や耳当てに見える。
 * shift が outer − inner 以下なら、切り抜く円が内に収まり、片側の太い、閉じた輪になる
 */
export function crescent(outer: number, inner: number, shift: number, thick: number): THREE.BufferGeometry {
  const tip = Math.acos(THREE.MathUtils.clamp((outer * outer - inner * inner + shift * shift) / (2 * shift * outer), -1, 1))
  const g = new THREE.TorusGeometry(1, 0.5, 6, 16)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  const uv = g.getAttribute('uv')
  for (let i = 0; i < p.count; i++) {
    const a = tip + uv.getX(i) * 2 * (Math.PI - tip)
    const b = uv.getY(i) * Math.PI * 2
    const near = shift * Math.cos(a) + Math.sqrt(Math.max(0, inner * inner - (shift * Math.sin(a)) ** 2))
    const half = Math.max(0, outer - near) / 2
    const r = near + half + half * Math.cos(b)
    p.setXYZ(i, Math.cos(a) * r, Math.sin(a) * r, Math.sin(b) * Math.min(thick, half))
  }
  g.computeVertexNormals()
  return g
}
