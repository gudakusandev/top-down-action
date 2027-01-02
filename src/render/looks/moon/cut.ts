import * as THREE from 'three'
import { SLANT } from './clay.ts'
import type { Clod, V3 } from './sculpt.ts'

/**
 * 小刀で切り出した形。面はどれも平らで、角には面取りの細い面を1枚はさむ。
 * 面ごとに明るさが1色に決まるので、月の当たる面と影の面が、小さくてもはっきり分かれる。
 */

/** 月のある向き */
const TO_MOON = new THREE.Vector3(-SLANT[0], 1, -SLANT[1]).normalize()

/** 庭の形に、色の番号と、ゆれの大きさを持たせる */
export function tint(g: THREE.BufferGeometry, tone: number, wave?: (y: number) => number): THREE.BufferGeometry {
  const p = g.getAttribute('position')
  const n = p.count
  g.deleteAttribute('uv')
  g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(n).fill(tone), 1))
  g.setAttribute('wave', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => wave?.(p.getY(i)) ?? 0), 1))
  if (!g.getAttribute('shade')) g.setAttribute('shade', new THREE.BufferAttribute(new Float32Array(n), 1))
  if (!g.index) g.setIndex([...Array(n).keys()])
  return g
}

/** 三角の並びから、面ごとに平らな形を作る */
export function flat(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 輪切りを下から積んだ角柱。prof は [半径, 高さ] を下から順に。wide は、角ごとの半径の倍率 */
export function stack(prof: [number, number][], sides: number, turn = 0, wide: (i: number) => number = () => 1): THREE.BufferGeometry {
  const at = (i: number, [r, y]: [number, number]): V3 => { const a = turn + ((i % sides) / sides) * Math.PI * 2; const w = r * wide(i % sides); return [Math.cos(a) * w, y, Math.sin(a) * w] }
  const pos: number[] = []
  for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < sides; i++) {
    const [a, b, c, d] = [at(i, prof[k]), at(i + 1, prof[k]), at(i, prof[k + 1]), at(i + 1, prof[k + 1])]
    if (prof[k][0] > 0) pos.push(...a, ...c, ...b)
    if (prof[k + 1][0] > 0) pos.push(...b, ...c, ...d)
  }
  return flat(pos)
}

/** 面取りした板。outline は上から見た形。y から上へ、厚さ thick */
export function board(outline: THREE.Shape, y: number, thick: number, edge: number): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(outline, { depth: thick - edge * 2, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: 1, curveSegments: 3 })
    .rotateX(-Math.PI / 2).translate(0, y + edge, 0)
}
/** 角を丸めた長方形。角は3つに折る */
export function slab(w: number, d: number, round: number): THREE.Shape {
  const [x, y] = [w / 2, d / 2]
  return new THREE.Shape()
    .moveTo(-x + round, -y).lineTo(x - round, -y).quadraticCurveTo(x, -y, x, -y + round)
    .lineTo(x, y - round).quadraticCurveTo(x, y, x - round, y)
    .lineTo(-x + round, y).quadraticCurveTo(-x, y, -x, y - round)
    .lineTo(-x, -y + round).quadraticCurveTo(-x, -y, -x + round, -y)
}

/** ほかの部品が月をさえぎっている面を、影の面にする。solid は、さえぎる物の形 */
export function shaded(g: THREE.BufferGeometry, solid: Clod): THREE.BufferGeometry {
  const p = g.getAttribute('position')
  const n = g.getAttribute('normal')
  const shade = new Float32Array(p.count)
  for (let i = 0; i < p.count; i += 3) {
    const mid = new THREE.Vector3()
    for (let k = 0; k < 3; k++) mid.add(new THREE.Vector3().fromBufferAttribute(p, i + k))
    mid.divideScalar(3).addScaledVector(new THREE.Vector3().fromBufferAttribute(n, i), 1.5)
    let hit = false
    for (let t = 1; t < 120 && !hit; t += 2) hit = solid(mid.x + TO_MOON.x * t, mid.y + TO_MOON.y * t, mid.z + TO_MOON.z * t) < 0
    shade.fill(hit ? 1 : 0, i, i + 3)
  }
  g.setAttribute('shade', new THREE.BufferAttribute(shade, 1))
  return g
}
