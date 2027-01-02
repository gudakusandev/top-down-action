import * as THREE from 'three'
import { PROPS, type PropKind, type Spot } from '../../garden.ts'
import { SLANT } from './clay.ts'
import { board, flat, shaded, slab, stack, tint } from './cut.ts'
import { type Clod, type V3, carve, egg, hollow, join, mold, petal, pillar, plane, pressed, put, rope, thin } from './sculpt.ts'

/** これを足した番号は、陰を付けずにその色のまま見せる。火の入った窓に使う */
export const GLOW = 20

/** 粘土の部品。tone: 色の番号 / cell: 目の細かさ */
interface Part { c: Clod; from: V3; to: V3; tone: number; cell: number }
const clay = (q: Part, fine: boolean): THREE.BufferGeometry => tint(fine ? thin(mold(q.c, q.from, q.to, q.cell, q.c, 9), 0.4, 0.99) : thin(mold(q.c, q.from, q.to, q.cell * 1.6), 2, 0), q.tone)

const SIX = Math.PI / 3
/** 石灯籠の火袋の、面までの遠さと、床からの高さ */
const ROOM = { far: 16.5, low: 62, high: 112 }

/** 石灯籠。見下ろしても段がすべて見えるよう、笠は小さめ、火袋は背を高くする */
function lantern(): THREE.BufferGeometry[] {
  const solid = join(0.1, pillar(109, 115, 28, 28, 0.1, 6, SIX / 2), pillar(115, 144, 27, 7, 0.1, 6, SIX / 2), pillar(ROOM.low, ROOM.high, ROOM.far, ROOM.far, 0.1, 6, SIX / 2), pillar(12, 50, 9, 9, 0.1), pillar(50, 62, 23, 23, 0.1, 6, SIX / 2))
  const part = (prof: [number, number][], tone: number, by = solid): THREE.BufferGeometry => tint(shaded(stack(prof, 6), by), tone)
  const r = ROOM.far / Math.cos(SIX / 2)
  // 窓は、手前と左手前の2面。十字の桟を残して4枚に分ける
  const panes: number[] = []
  for (const face of [1, 2]) {
    const a = (face + 0.5) * SIX
    const at = (u: number, y: number): V3 => [Math.cos(a) * (ROOM.far + 0.4) - Math.sin(a) * u, y, Math.sin(a) * (ROOM.far + 0.4) + Math.cos(a) * u]
    for (const [u0, u1] of [[-7, -1.2], [1.2, 7]]) for (const [y0, y1] of [[66, 77], [80, 91]]) panes.push(...at(u0, y0), ...at(u0, y1), ...at(u1, y0), ...at(u1, y0), ...at(u0, y1), ...at(u1, y1))
  }
  return [
    // 竿の影は、台の右半分をひと続きに覆う太さにする。細いままだと、明るい切れ端が残る
    part([[31, 0], [31, 8], [27, 12], [13, 12]], 5, join(0.1, solid, pillar(14, 48, 20, 20, 0.1))),
    part([[13, 12], [9.5, 18], [9.5, 42], [14, 50]], 5),
    part([[14, 50], [25, 55], [27, 57], [27, 60], [25, 62], [r, 62], [0, 62]], 5),
    part([[r, ROOM.low], [r, ROOM.high]], 5),
    tint(flat(panes), GLOW + 7),
    // 笠は、頂から軒まで6枚の面に割る。面ごとに明るさが変わり、月の来る方が分かる
    part([[r, 109], [31, 109], [34, 112], [33, 116], [22, 125], [12, 137], [7, 145]], 5),
    part([[7, 145], [12, 148], [12, 151], [6, 153], [0, 153]], 5),
    part([[6, 153], [10.5, 158], [10, 164], [0, 175]], 5),
  ]
}
/** 石灯籠の影。形のまま倒すと段が重なって塊になるので、月へ正面を向けた切り絵の影を落とす */
function lanternShade(s: Spot): THREE.BufferGeometry[] {
  const half = [[30, 0], [30, 10], [11, 16], [9, 42], [26, 54], [26, 62], [17, 62], [17, 104], [34, 103], [37, 108], [34, 115], [25, 124], [15, 138], [6, 146], [6, 150], [12, 156], [12, 163], [7, 170], [0, 178]]
  const cut = new THREE.Shape([...half, ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => new THREE.Vector2(x, y)))
  // 窓の桟も影に出すと、灯籠が画面の外にあっても灯籠の影だと分かる
  for (const x of [-7, 7]) for (const y of [76, 94]) cut.holes.push(new THREE.Path([[-5, -7], [-5, 7], [5, 7], [5, -7]].map(([u, v]) => new THREE.Vector2(x + u, y + v))))
  return [
    tint(new THREE.ShapeGeometry(cut).rotateY(Math.atan2(SLANT[0], SLANT[1])).translate(s.x, 0, s.z), 0),
    tint(stack([[31, 0], [31, 10], [0, 10]], 6, -s.rot).translate(s.x, 0, s.z), 0),
  ]
}

/** 下駄。2つで1足に見えるよう、どちらも表を向ける */
function geta(fine: boolean): THREE.BufferGeometry[] {
  const cord = join(3, ...[-1, 1].map((k) => rope([[24, 23, 0], [8, 30, 7 * k], [-12, 24, 14 * k]], 3, 3)))
  // 木目。石の板と見分けがつくよう、長さの向きに浅い筋を入れる
  const grain: number[] = []
  for (const [z, x0, x1] of [[-11, -30, 8], [-4.5, -12, 35], [2.5, -36, 22], [9.5, -8, 31]]) {
    const at = (i: number, w: number): V3 => { const t = i / 6; return [x0 + (x1 - x0) * t, 24.2, z + Math.sin(t * 5 + z) * 0.9 + w * Math.sin(Math.PI * (0.1 + 0.8 * t))] }
    for (let i = 0; i < 6; i++) grain.push(...at(i, -0.9), ...at(i, 0.9), ...at(i + 1, -0.9), ...at(i + 1, -0.9), ...at(i, 0.9), ...at(i + 1, 0.9))
  }
  return [
    tint(board(slab(80, 34, 12), 15, 9, 2), 5),
    ...(fine ? [tint(flat(grain), GLOW + 5)] : []),
    ...[-17, 19].map((x) => tint(board(slab(10, 32, 1), 0, 16, 1).translate(x, 0, 0), 4)),
    clay({ c: cord, from: [-18, 16, -20], to: [30, 36, 20], tone: 3, cell: 2.6 }, fine),
  ]
}

/** 倒れた竹ぼうき。穂先を闘技場へ向ける。柄は画面の外へ逃がす */
function broom(): THREE.BufferGeometry[] {
  const lie = (g: THREE.BufferGeometry, x: number): THREE.BufferGeometry => g.rotateZ(Math.PI / 2).translate(x, 7, 0)
  // 穂は、先へ広がる小枝の束。1本ずつ長さと高さを変える
  const twig = (i: number): THREE.BufferGeometry => {
    const k = i - 4
    return tint(stack([[4.4, 0], [5.2, 50], [3.4, 84 + ((i * 7) % 4) * 6], [0, 86 + ((i * 7) % 4) * 6]], 5).rotateZ(-Math.PI / 2).rotateY(-k * 0.085).translate(16, 6 + (i % 2) * 5, k * 1.4), i % 2 ? 4 : 3)
  }
  return [
    tint(lie(stack([[4, 0], [4.6, 246], [0, 246]], 8), 20), 5),
    ...[-20, -76, -134, -190].map((x) => tint(lie(stack([[4.6, 0], [6.4, 1.5], [6.4, 4], [4.6, 5.5]], 8), x), 5)),
    ...Array.from({ length: 9 }, (_, i) => twig(i)),
    ...[20, 34].map((x) => tint(lie(stack([[9, 0], [11, 1.5], [11, 5], [9, 6.5]], 8), x), 5)),
  ]
}

/** 植木鉢と、根元から四方へ開く厚い葉 */
function pot(fine: boolean): THREE.BufferGeometry[] {
  const wall = carve(2, join(4, pillar(0, 56, 24, 34, 4), pillar(46, 62, 40, 40, 5)), hollow(pillar(54, 80, 33, 34, 2)))
  const leaves = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const inner = i > 4
    return tint(petal(inner ? 30 : 42, (t) => (inner ? 10 : 13) * Math.sin(Math.PI * t ** 0.8) ** 0.8, 2.4, (t) => (inner ? 46 : 30) * Math.sin(Math.PI * t * 0.6), 6, 6).rotateY(i * 1.26 + 0.4).translate(0, 56, 0), 5)
  })
  return [
    ...leaves, clay({ c: pressed(wall, 0.8, 12), from: [-42, 0, -42], to: [42, 64, 42], tone: 6, cell: 5 }, fine),
    clay({ c: pressed(egg([0, 52, 0], [34, 7, 34]), 1.5, 7), from: [-36, 44, -36], to: [36, 62, 36], tone: 1, cell: 5.1 }, fine),
  ]
}

/** じょうろ */
function can(fine: boolean): THREE.BufferGeometry[] {
  const tub = carve(2, join(3, pillar(0, 60, 35, 33, 6), pillar(54, 62, 35, 34, 4)), hollow(carve(2, pillar(42, 90, 28, 28, 3), plane([-1, 0, 0], 6))))
  const spout = join(4, rope([[26, 18, 0], [60, 46, 0], [84, 68, 0]], 9, 5), put(pillar(-4, 6, 6, 15, 3), [86, 70, 0], [0, 0, -0.95]))
  const grip = rope([[-30, 14, 0], [-54, 26, 0], [-60, 46, 0], [-46, 66, 0], [-20, 74, 0], [10, 66, 0], [22, 58, 0]], 4.2, 4.2)
  return [
    clay({ c: pressed(join(4, tub, spout, grip), 0.7, 12), from: [-68, 0, -38], to: [106, 88, 38], tone: 6, cell: 4.8 }, fine),
    clay({ c: pillar(40, 52, 29, 29, 2), from: [-31, 38, -31], to: [31, 54, 31], tone: 0, cell: 6.9 }, fine),
  ]
}

/** 縁側。板3枚と、束と沓石。下は暗い */
function engawa(fine: boolean): THREE.BufferGeometry[] {
  // 手前の角だけを大きく落とした板。上の面、月の当たる角、前の面に分かれる
  const end = new THREE.Shape([[-18, 0], [18, 0], [18, 9], [15, 13], [-15, 13], [-18, 9]].map(([x, y]) => new THREE.Vector2(x, y)))
  // 継ぎ目は列ごとにずらす
  const row = (z: number, i: number): THREE.BufferGeometry[] => {
    const cuts = [-450, -230 + i * 90, 60 + i * 70, 450]
    return [0, 1, 2].map((j) => tint(
      new THREE.ExtrudeGeometry(end, { depth: cuts[j + 1] - cuts[j] - 3, bevelEnabled: false }).rotateY(Math.PI / 2).translate(cuts[j], 132, z), (i + j) % 2 ? 3 : 4))
  }
  return [
    ...[-18, -57, -96].flatMap(row), tint(new THREE.BoxGeometry(900, 14, 8).translate(0, 124, -6), 4), tint(new THREE.BoxGeometry(900, 130, 4).translate(0, 65, -60), 1),
    ...[-360, -120, 120, 360].flatMap((x) => [
      tint(new THREE.CylinderGeometry(10, 11, 112, 10).translate(x, 66, -16), 4),
      ...(fine ? [tint(stack([[30, 0], [30, 10], [24, 16], [0, 16]], 7, x).translate(x, 0, -14), 5)] : []),
    ]),
  ]
}

/** 道具の形。原点が置き場所、床は y=0。1単位は約3mm */
const WARES: Record<PropKind, (fine: boolean) => THREE.BufferGeometry[]> = { lantern, pot, can, geta, geta_over: geta, broom, engawa }

/** 道具を並べた形。fine: false は影に使う粗い形 */
export function wares(fine: boolean): THREE.BufferGeometry[] {
  return PROPS.flatMap((s) => s.kind === 'lantern' && !fine ? lanternShade(s) :
    WARES[s.kind](fine).map((g) => g.applyMatrix4(new THREE.Matrix4().makeRotationY(s.rot).setPosition(s.x, 0, s.z))))
}
