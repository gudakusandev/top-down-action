import * as THREE from 'three'
import layout from '../../data/garden.json' with { type: 'json' }
import { makeRng } from '../sim/math.ts'
import { ROW, color } from './materials.ts'
import type { Palette } from './look/look.ts'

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
/** 道具の置き場所 */
export const PROPS = layout.props as Spot[]
export const STONES = layout.stones
/** 石灯籠の火の場所 */
export const FLAME = ((): THREE.Vector3 => { const l = PROPS.find((p) => p.kind === 'lantern')!; return new THREE.Vector3(l.x, 92, l.z) })()

/** 面ごとに平らな陰にする */
export const faceted = (g: THREE.BufferGeometry): THREE.BufferGeometry => { const f = g.toNonIndexed(); g.dispose(); f.computeVertexNormals(); return f }

/** 草の生える場所 [x, z, 伸びてよい高さ]。戦場の外だけ。手前側は、戦う体を隠さない低さにする */
export function tuftSpots(R: number): [number, number, number][] {
  const rng = makeRng(layout.tufts.seed)
  const out: [number, number, number][] = []
  while (out.length < layout.tufts.count) {
    const a = rng() * Math.PI * 2
    const r = R + 14 + rng() ** 1.5 * 230
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    if (PROPS.some((p) => p.kind === 'engawa' ? x > p.x - 310 && z < p.z + 6 : Math.hypot(p.x - x, p.z - z) < 52)) continue
    // 画面の上へ伸びた先や、横へ開いた葉が、戦場の縁にかからない高さ
    const side = Math.max(0, Math.abs(x) - 30)
    const edge = side < R ? Math.sqrt(R * R - side * side) : 0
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
const SOIL_GLSL = `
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
const soilUniforms = (): Record<string, THREE.IUniform> => ({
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
