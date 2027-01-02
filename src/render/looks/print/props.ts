import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { PropKind } from '../../garden.ts'
import { cut, Sheet, type V3 } from './paper.ts'

const PI = Math.PI
type Turn = [x?: number, y?: number, z?: number]
const set = (g: THREE.BufferGeometry, at: V3, [rx = 0, ry = 0, rz = 0]: Turn = []): THREE.BufferGeometry =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(...at))
const box = (w: number, h: number, d: number, at: V3, turn?: Turn): THREE.BufferGeometry => set(new THREE.BoxGeometry(w, h, d), at, turn)
const rod = (top: number, bottom: number, h: number, n: number, at: V3, turn?: Turn): THREE.BufferGeometry => set(new THREE.CylinderGeometry(top, bottom, h, n), at, turn)
const lathe = (prof: [number, number][], n: number): THREE.BufferGeometry => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), n)

/**
 * 道具の形。原点が置き場所、床は y=0。1単位は約3mm。
 * paint は背景8色の番号(月の当たる面は1つ明るく、陰は1つ暗く刷る)。10を足すと、光に関わらずその色のまま。18 は火
 */
export const PLAIN = 10
export const FIRE = 18
export function propShape(kind: PropKind): THREE.BufferGeometry {
  const s = new Sheet()
  const g: THREE.BufferGeometry[] = []
  switch (kind) {
    case 'lantern': {
      // 石を積んだ置き灯籠。窓が見下ろしでも隠れないように、笠を小さく、火袋を縦に長くする
      const six = (rings: [number, number][], paint: number, turn = 0): void => {
        s.loft(rings.map(([y, r]) => ({ y, r })), 6, turn, { paint: () => paint, ink: (i) => [true, i < rings.length - 2], top: paint })
      }
      six([[0, 33], [9, 33], [12, 25], [20, 21]], 4)
      six([[20, 12], [34, 10.5], [36, 13.5], [41, 13.5], [43, 10.5], [52, 12]], 4)
      six([[50, 13], [60, 27], [66, 27]], 5)
      six([[66, 21], [115, 21]], 4)
      // 笠。6つの角は、上へ巻き上げる
      six([[114, 26], [118, 33], [122, 32], [132, 16], [137, 9]], 5)
      for (let i = 0; i < 6; i++) {
        const a = (i * PI) / 3
        const on = (r: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r]
        s.blade([on(22, 127), on(33, 121), on(39, 125), on(39, 133)], [1, 4, 3, 0], 2.4, [6, 6])
      }
      six([[136, 6], [140, 10], [147, 8], [155, 0]], 5)
      for (let i = 0; i < 6; i++) {
        const a = ((i + 0.5) * PI) / 3
        const to: V3 = [Math.cos(a), 0, Math.sin(a)]
        const r = 21 * Math.cos(PI / 6)
        const side = (w: number, h: number, out: number, paint: number): void => {
          const at = (u: number, v: number): V3 => [to[0] * (r + out) + to[2] * u, 91 + v, to[2] * (r + out) - to[0] * u]
          s.face([at(-w, -h), at(w, -h), at(w, h), at(-w, h)], paint)
        }
        side(9.2, 21.6, 0.3, PLAIN)
        for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const at = (x: number, y: number): V3 => [to[0] * (r + 0.6) + to[2] * (u * 3.9 + x), 91 + v * 9.9 + y, to[2] * (r + 0.6) - to[0] * (u * 3.9 + x)]
          s.face([at(-3.2, -9.2), at(3.2, -9.2), at(3.2, 9.2), at(-3.2, 9.2)], FIRE)
        }
      }
      break
    }
    case 'pot': { // 植木鉢。波の帯を巻き、万年青のような広い葉を挿す
      s.loft([{ y: 0, r: 22 }, { y: 30, r: 29 }, { y: 40, r: 31.5 }, { y: 50, r: 34 }, { y: 50, r: 39 }, { y: 62, r: 40 }, { y: 62, r: 34 }, { y: 55, r: 33 }], 10, 0.2, { paint: (i) => (i === 1 || i === 4 ? PLAIN + 7 : i > 4 ? PLAIN + 2 : 5), ink: (i) => [i === 1, i < 6], top: PLAIN + 1 })
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4 + 0.5
        const far = 26 + (i % 3) * 9
        const on = (r: number, y: number): V3 => [Math.cos(a) * r, y, Math.sin(a) * r]
        s.blade([on(5, 52), on(far * 0.45, 88 - i * 2), on(far * 0.9, 92 - i * 3), on(far * 1.35, 78 - i * 3)], [3, 7.5, 7, 0], 2, i % 2 ? [PLAIN + 5, PLAIN + 4] : [PLAIN + 6, PLAIN + 4], { rib: true })
      }
      break
    }
    case 'can': // じょうろ。丸い胴、斜めの注ぎ口、大きな取っ手
      g.push(
        cut(lathe([[0, 0], [33, 0], [34, 4], [33, 50], [24, 60], [0, 60]], 12), 5, 40), cut(lathe([[34.6, 22], [34.6, 30]], 12), PLAIN + 7, 40),
        cut(set(new THREE.CylinderGeometry(17, 17, 2, 12), [-6, 61, 0]), PLAIN),
        cut(rod(4.5, 9, 78, 6, [55, 48, 0], [0, 0, -0.95]), 5), cut(rod(15, 5, 12, 10, [90, 75, 0], [0, 0, -0.95]), 6, 40),
        cut(set(new THREE.TorusGeometry(30, 3.6, 4, 10, PI * 1.15), [-20, 50, 0], [0, 0, 1.05]), 6, 60),
      )
      break
    case 'geta': // 下駄。長さ約24cm。明るいのは板のふちだけにし、太い鼻緒で下駄と分からせる
    case 'geta_over': {
      const sole = (grow: number, y: number): V3[] => [[-39, -11], [-33, -17], [31, -18], [39, -11], [39, 11], [31, 18], [-33, 17], [-39, 11]].map(([x, z]): V3 => [x - Math.sign(x) * grow, y, z - Math.sign(z) * grow]).reverse()
      const [rim, low] = [sole(0, 22), sole(0, 15)]
      s.face(rim, PLAIN + 6).face(sole(2.4, 22.3), PLAIN + 4)
      rim.forEach((q, i) => { const j = (i + 1) % rim.length; s.face([low[i], low[j], rim[j], q], 3, [false, false, true, false]) })
      g.push(
        cut(box(8, 15, 33, [-16, 7.5, 0]), 3), cut(box(8, 15, 33, [18, 7.5, 0]), 3),
        ...[-1, 1].map((k) => cut(rod(3.7, 3.7, 40, 6, [11, 27, 8 * k], [0, 0.44 * k, PI / 2 - 0.24]), PLAIN + 7, 70)),
        cut(rod(4.6, 4.6, 9, 5, [29, 25, 0]), PLAIN + 7),
      )
      break
    }
    case 'broom': { // 倒れた竹ぼうき。穂先を戦場の側へ向け、縁から体1つぶん離す。柄に節、先は細い枝を束ねたもの
      g.push(cut(rod(4, 4, 250, 6, [-145, 7, 0], [0, 0, PI / 2]), 5))
      for (const x of [-230, -180, -130, -80]) g.push(cut(rod(5, 5, 4, 6, [x, 7, 0], [0, 0, PI / 2]), PLAIN + 7))
      for (const x of [-26, -12]) g.push(cut(rod(11, 11, 5, 8, [x, 9, 0], [0, 0, PI / 2]), PLAIN + 7))
      for (let i = 0; i < 9; i++) {
        const q = (i - 4) / 4
        const on = (r: number, y: number): V3 => [r - 28, y, q * (6 + r * 0.26)]
        s.blade([on(0, 9), on(50, 13 + (i % 2) * 3), on(104 + (i % 3) * 8, 4)], [3, 5, 1.6], 3, [3 + (i % 2), 4 + (i % 2)], { rib: true })
      }
      break
    }
    case 'engawa': { // 縁側の端。板の継ぎ目と、暗い床下
      for (let i = 0; i < 6; i++) g.push(cut(box(900, 12, 19.4, [0, 138, -10 - i * 20]), i % 2 ? 4 : 5))
      g.push(cut(box(900, 18, 8, [0, 124, -4]), 4), cut(box(900, 130, 4, [0, 65, -70]), PLAIN))
      for (const x of [-360, -120, 120, 360]) g.push(cut(box(20, 116, 20, [x, 62, -16]), 4), cut(rod(23, 30, 14, 7, [x, 6, -14]), 5))
      break
    }
  }
  const sheet = s.build()
  if (sheet.getAttribute('position').count) g.push(sheet)
  const out = mergeGeometries(g)
  for (const q of g) q.dispose()
  return out
}
