import * as THREE from 'three'
import { makeRng } from '../../../sim/math.ts'
import { type Garden, ORDER } from '../../garden.ts'
import { color } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { MOON, SLANT } from './clay.ts'
import { fallen, ground } from './ground.ts'
import { plants } from './plants.ts'
import { lump } from './sculpt.ts'
import { GLOW, wares } from './wares.ts'

/**
 * 庭の粘土と木。頂点の tone(背景8色の番号)を、面の向きで上下させる。
 * 月の当たる面は1〜2段上げ、月に背を向けた面は一気に3〜4段下げて、明るい面と暗い面をはっきり分ける。wave: 風でゆれる大きさ
 */
class Ware extends THREE.ShaderMaterial {
  constructor(p: Palette, time: THREE.IUniform<number>) {
    super({
      side: THREE.DoubleSide,
      uniforms: { g: { value: p.ground.map(color) }, light: { value: MOON }, time },
      vertexShader: `attribute float shade; attribute float tone; attribute float wave; uniform float time; varying vec3 vN; varying float vS; varying float vT;
        void main(){ vN = normalize(normalMatrix * normal); vS = shade; vT = tone;
          vec3 q = position; q.xz += vec2(0.9, 0.4) * wave * sin(time * 1.3 + q.x * 0.02 + q.z * 0.03);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0); }`,
      fragmentShader: `uniform vec3 g[8]; uniform vec3 light; varying vec3 vN; varying float vS; varying float vT;
        void main(){
          float d = dot(normalize(vN), light) - vS;
          int k = int(floor(vT + 0.5));
          if (k >= ${GLOW}) k -= ${GLOW};
          else k = clamp(k + (d > 0.88 ? 2 : d > 0.45 ? 1 : d > 0.08 ? 0 : d > -0.45 ? -3 : -4), 0, 7);
          vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
          gl_FragColor = vec4(col, 1.0); }`,
    })
  }
}

/** 月の光の中を、ゆっくり落ちる粒。画面のまわりの箱の中を回り続ける */
function motes(p: Palette, time: THREE.IUniform<number>, eye: THREE.IUniform<THREE.Vector2>): THREE.Points {
  const rng = makeRng(8)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 36 * 3 }, () => rng()), 3))
  const m = new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { col: { value: color(p.ground[7]) }, time, eye },
    vertexShader: `uniform float time; uniform vec2 eye;
      void main(){
        vec3 box = vec3(620.0, 110.0, 420.0);
        vec3 w = position * box; w.y = box.y - mod(time * (3.0 + position.x * 3.0) + w.y, box.y);
        w.xz += vec2(sin(time * 0.5 + position.z * 20.0) * 5.0, 0.0) + vec2(${SLANT.join()}) * -w.y * 0.3;
        w.xz = eye + mod(w.xz - eye, box.xz) - box.xz * 0.5;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); gl_PointSize = 1.0; }`,
    fragmentShader: 'uniform vec3 col; void main(){ gl_FragColor = vec4(col, 1.0); }',
  })
  return new THREE.Points(g, m)
}

/** 庭の形は重いので1回だけ作り、対戦を始め直しても同じ物を使う */
let made: { solid: THREE.BufferGeometry; cast: THREE.BufferGeometry; leaves: THREE.BufferGeometry } | null = null

export function moonGarden(p: Palette, R: number): Garden {
  made ??= { solid: lump([...wares(true), ...plants(R, true)]), cast: lump([...wares(false), ...plants(R, false)]), leaves: fallen(R) }
  const group = new THREE.Group()
  const time = { value: 0 }
  const eye = { value: new THREE.Vector2() }

  const flat = new Ware(p, time)
  flat.depthWrite = false
  const leaves = new THREE.Mesh(made.leaves, flat)
  leaves.renderOrder = ORDER.floor
  group.add(...ground(p, R, made.cast), leaves, new THREE.Mesh(made.solid, new Ware(p, time)), motes(p, time, eye))
  for (const o of group.children) o.frustumCulled = false
  return { group, update(f) { time.value = f.time; eye.value.set(f.x, f.z) } }
}
