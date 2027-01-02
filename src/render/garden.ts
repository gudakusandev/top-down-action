import * as THREE from 'three'
import layout from '../../data/garden.json' with { type: 'json' }
import { makeRng } from '../sim/math.ts'
import { ROW, Toon, Holes, color } from './materials.ts'
import type { Palette } from './looks/look.ts'

/**
 * 庭。表示だけのもので、当たり判定は持たない。
 * 戦場の中は、平らな絵(深さを書かない)だけにする。高さのある物は、戦場の外にだけ置く。
 */
export interface Garden {
  group: THREE.Group
  update?(f: GardenFrame): void
  /** group の中の形と材質は View が捨てる。それ以外(テクスチャなど)を捨てる */
  dispose?(): void
}
/** x, z: 画面の真ん中の地面 / width, height: 描画の画素数 / units: 場に居る体 */
export interface GardenFrame { time: number; dt: number; x: number; z: number; width: number; height: number; units: { x: number; z: number; r: number; up: boolean }[] }

/** 描く順番。地面の印は 2 以上なので、庭の物はそれより下に置く */
export const ORDER = { soil: -10, floor: -5, shadow: 1, fog: 1.5 }

export type PropKind = 'lantern' | 'pot' | 'can' | 'geta' | 'geta_over' | 'broom' | 'engawa'
export interface Spot { kind: PropKind; x: number; z: number; rot: number }
/** 道具の置き場所。どの画風でも同じ */
export const PROPS = layout.props as Spot[]
export const STONES = layout.stones
/** 石灯籠の火の場所 */
export const FLAME = ((): THREE.Vector3 => { const l = PROPS.find((p) => p.kind === 'lantern')!; return new THREE.Vector3(l.x, 92, l.z) })()

/** 道具を作る部品。tone: 背景8色の何番目を中の段にするか / glow: 火の入った窓 */
export interface Piece { g: THREE.BufferGeometry; tone: number; glow?: boolean }

type Put = [x?: number, y?: number, z?: number, rx?: number, ry?: number, rz?: number]
const put = (g: THREE.BufferGeometry, [x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0]: Put = []): THREE.BufferGeometry =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z))
/** 面ごとに平らな陰にする */
export const faceted = (g: THREE.BufferGeometry): THREE.BufferGeometry => { const f = g.toNonIndexed(); g.dispose(); f.computeVertexNormals(); return f }
const box = (w: number, h: number, d: number, at: Put): THREE.BufferGeometry => put(new THREE.BoxGeometry(w, h, d), at)
const prism = (top: number, bottom: number, h: number, n: number, at: Put): THREE.BufferGeometry => put(faceted(new THREE.CylinderGeometry(top, bottom, h, n)), at)
const lathe = (prof: [number, number][], n = 20): THREE.BufferGeometry => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), n)

/** 道具の形。原点が置き場所、床は y=0。1単位は約3mm(中型の体32 = 約10cm) */
export function propPieces(kind: PropKind): Piece[] {
  switch (kind) {
    case 'lantern': { // 置き灯籠。高さ約45cm
      const windows = Array.from({ length: 6 }, (_, i): Piece => { const a = (i * Math.PI) / 3; return { g: box(1.5, 20, 13, [Math.cos(a) * 20.2, 92, Math.sin(a) * 20.2, 0, -a, 0]), tone: 7, glow: true } })
      return [
        { g: prism(30, 34, 12, 6, [0, 6, 0]), tone: 4 }, { g: prism(13, 16, 48, 8, [0, 36, 0]), tone: 4 }, { g: prism(32, 20, 12, 6, [0, 66, 0]), tone: 5 },
        { g: prism(22, 23, 34, 6, [0, 90, 0, 0, Math.PI / 6]), tone: 4 }, ...windows,
        { g: prism(12, 46, 22, 6, [0, 118, 0]), tone: 5 }, { g: prism(46, 42, 5, 6, [0, 105, 0]), tone: 4 }, { g: put(new THREE.SphereGeometry(8, 10, 8), [0, 135, 0]), tone: 5 }, { g: prism(0, 5, 10, 8, [0, 146, 0]), tone: 5 },
      ]
    }
    case 'pot': // 植木鉢。口の幅 約22cm
      return [
        { g: lathe([[0, 0], [24, 0], [33, 50], [38, 50], [38, 62], [33, 62], [32, 56], [0, 56]]), tone: 5 },
        { g: put(new THREE.CircleGeometry(32, 20), [0, 57, 0, -Math.PI / 2]), tone: 2 },
        ...[0, 1, 2, 3, 4].map((i): Piece => ({ g: put(new THREE.SphereGeometry(9, 8, 6).scale(1.9, 0.5, 1), [Math.cos(i * 1.26) * 15, 74 + (i % 2) * 9, Math.sin(i * 1.26) * 15, 0, -i * 1.26, 0.5]), tone: 4 })),
      ]
    case 'can': // じょうろ
      return [
        { g: lathe([[0, 0], [34, 0], [34, 56], [30, 62], [0, 62]]), tone: 5 },
        { g: put(new THREE.CylinderGeometry(4, 8, 74, 10), [54, 48, 0, 0, 0, -0.95]), tone: 5 },
        { g: put(new THREE.CylinderGeometry(13, 5, 10, 12), [88, 73, 0, 0, 0, -0.95]), tone: 6 },
        { g: put(new THREE.TorusGeometry(26, 3.4, 8, 20, Math.PI * 1.1), [-22, 48, 0, 0, 0, 1.2]), tone: 6 },
      ]
    case 'geta': // 下駄。長さ約24cm
      return [
        { g: box(76, 7, 32, [0, 17.5, 0]), tone: 5 }, { g: box(8, 14, 32, [-16, 7, 0]), tone: 3 }, { g: box(8, 14, 32, [18, 7, 0]), tone: 3 },
        ...[-1, 1].map((k): Piece => ({ g: put(new THREE.CylinderGeometry(2.6, 2.6, 34, 8), [10, 25, 7 * k, 0, 0.42 * k, Math.PI / 2 - 0.28]), tone: 6 })),
      ]
    case 'geta_over': // 裏返った片方
      return [
        { g: box(76, 7, 32, [0, 3.5, 0]), tone: 4 }, { g: box(8, 14, 32, [-16, 14, 0]), tone: 5 }, { g: box(8, 14, 32, [18, 14, 0]), tone: 5 },
      ]
    case 'broom': // 倒れた竹ぼうき
      return [
        { g: put(new THREE.CylinderGeometry(4, 4, 250, 8), [70, 6, 0, 0, 0, Math.PI / 2]), tone: 5 },
        { g: put(new THREE.ConeGeometry(22, 110, 10).scale(1, 1, 1), [-90, 9, 0, 0, 0, -Math.PI / 2]).scale(1, 0.6, 1), tone: 4 },
        { g: put(new THREE.CylinderGeometry(7, 9, 12, 10), [-42, 6, 0, 0, 0, Math.PI / 2]), tone: 6 },
      ]
    case 'engawa': // 縁側の端。下は暗い
      return [
        { g: box(900, 12, 120, [0, 138, -60]), tone: 4 }, { g: box(900, 16, 8, [0, 124, -2]), tone: 3 }, { g: box(900, 130, 4, [0, 65, -60]), tone: 1 },
        ...[-360, -120, 120, 360].flatMap((x): Piece[] => [{ g: box(20, 118, 20, [x, 62, -14]), tone: 3 }, { g: prism(24, 28, 12, 7, [x, 5, -14]), tone: 4 }]),
      ]
  }
}

/** 草の生える場所 [x, z, 伸びてよい高さ]。戦場の外だけ。手前側は、戦う体を隠さない低さにする */
export function tuftSpots(R: number): [number, number, number][] {
  const rng = makeRng(layout.tufts.seed)
  const out: [number, number, number][] = []
  while (out.length < layout.tufts.count) {
    const a = rng() * Math.PI * 2
    const r = R + 14 + rng() ** 1.5 * 230
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    if (PROPS.some((p) => p.kind !== 'engawa' && Math.hypot(p.x - x, p.z - z) < 52) || z < -320) continue
    // 画面の上へ伸びた先が、戦場の縁にかからない高さ
    const edge = Math.abs(x) < R ? Math.sqrt(R * R - x * x) : 0
    const room = z > 0 ? Math.max(0, (z - edge) / 0.7 - 4) : 90
    out.push([x, z, Math.min(90, room)])
  }
  return out
}

/** 落ち葉の場所 [x, z, 向き]。戦場の中の、平らな飾り */
export function leafSpots(R: number): [number, number, number][] {
  const rng = makeRng(layout.leaves.seed)
  return Array.from({ length: layout.leaves.count }, () => { const a = rng() * Math.PI * 2; const r = Math.sqrt(rng()) * R * 1.25; return [Math.cos(a) * r, Math.sin(a) * r, rng() * Math.PI * 2] })
}

/** 地面のシェーダーで使う道具。p は地面の [x, z]。模様は画素の格子にそろえて作る */
export const SOIL_GLSL = `
  const float ROW = ${ROW.toFixed(5)};
  uniform vec4 stone[${STONES.length}]; uniform float stoneRot[${STONES.length}];
  float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  // n画素角の格子にそろえた場所
  vec2 snap(vec2 p, float n){ vec2 s = vec2(n, n * ROW); return (floor(p / s) + 0.5) * s; }
  // いちばん近い飛び石の、縁からの距離(中が負)と番号
  vec2 stoneAt(vec2 p){
    vec2 best = vec2(1e4, -1.0);
    for (int i = 0; i < ${STONES.length}; i++) {
      vec2 q = p - stone[i].xy; float c = cos(stoneRot[i]), s = sin(stoneRot[i]);
      q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
      float a = atan(q.y / stone[i].w, q.x / stone[i].z);
      float d = (length(q / stone[i].zw) - 1.0 - 0.07 * sin(a * 3.0 + float(i) * 2.1) - 0.04 * sin(a * 5.0 + float(i))) * min(stone[i].z, stone[i].w);
      if (d < best.x) best = vec2(d, float(i));
    }
    return best;
  }`
export const soilUniforms = (): Record<string, THREE.IUniform> => ({
  stone: { value: STONES.map((s) => new THREE.Vector4(s.x, s.z, s.rx, s.rz)) }, stoneRot: { value: STONES.map((s) => s.rot) },
})

/** 地面1枚。body は int k(背景8色の番号)を決める GLSL。使えるもの: p(地面の場所)、d(戦場の縁からの距離)、R */
export function soil(p: Palette, R: number, body: string, uniforms: Record<string, THREE.IUniform> = {}, head = ''): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { g: { value: p.ground.map(color) }, R: { value: R }, ...soilUniforms(), ...uniforms },
    vertexShader: 'varying vec2 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `precision highp float; uniform vec3 g[8]; uniform float R; varying vec2 vP; ${SOIL_GLSL} ${head}
      void main(){ vec2 p = vP; float d = length(p) - R; int k = 3; ${body}
        vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(col, 1.0); }`,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), m)
  mesh.rotation.x = -Math.PI / 2
  mesh.renderOrder = ORDER.soil
  return mesh
}

/** 1色ずつの3段 [暗, 中, 明]。背景8色の中から取る */
export const tones = (p: Palette, k: number): string[] => [-1, 0, 1].map((d) => p.ground[Math.min(7, Math.max(0, k + d))])

/** 下敷きの庭。段階3までの地面に、石と道具を置いただけのもの */
export function plainGarden(p: Palette, R: number): Garden {
  const group = new THREE.Group()
  group.add(soil(p, R, `
    vec2 c = snap(p, 2.0) + 500.0; float n = noise(c / 46.0) * 0.65 + noise(c / 13.0) * 0.35; float speck = hash(c);
    k = n > 0.56 ? 4 : n > 0.4 ? 3 : 2;
    vec2 s = stoneAt(snap(p, 1.0)); if (s.x < 0.0) k = s.x > -3.0 ? 3 : 5; else if (s.x < 4.0) k = 1;
    if (d > -2.0 && d < 2.0) k = 5; else if (d >= 2.0) k = d + speck * 26.0 > 44.0 ? 0 : 1;`))
  const holes = new Holes()
  for (const s of PROPS) {
    const o = new THREE.Group()
    o.position.set(s.x, 0, s.z)
    o.rotation.y = s.rot
    for (const q of propPieces(s.kind)) { const r = tones(p, q.tone); o.add(new THREE.Mesh(q.g, new Toon([...r, ...r.slice(1)], holes))) }
    group.add(o)
  }
  return { group }
}
