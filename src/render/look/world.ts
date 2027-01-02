import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { makeRng } from '../../sim/math.ts'
import { Ground } from '../../sim/ground.ts'
import type { Patch, Region } from '../../sim/region.ts'
import { NOISE_GLSL, ORDER } from '../garden.ts'
import { LIGHT_GLSL, LIGHTS, POSTS, WIDE } from '../lights.ts'
import { CastShadow, color, ROW } from '../materials.ts'
import type { World } from '../world.ts'
import { casts, LAMP_WICK, lampPanes, lampPieces, landPieces, lanternPanes, lanternPieces, POST_SCALE, settle, stakePieces, WICK } from './land.ts'
import { SHADE } from './light.ts'
import type { Palette, Species } from './look.ts'
import { bloomMaterial, type Fire, gardenMaterial, mark, STEP_GLSL, tuft, windowMaterial } from './props.ts'
import { merge } from './shapes.ts'

/** 地域の外に描く広さ。左右、奥、手前 */
export const MARGIN = { side: 110, back: 56, front: 90 }
/** 宿る火が、ふだん照らす強さと広さ。戦いの間は、戦場の左上へ上がって広がる */
const GLIMMER = { power: 0.42, wide: 9000, at: [-26, 46, -24] }
const BLAZE = { power: 0.84, wide: WIDE, at: [-128, 118, -112] }
/** 1つにまとめる形の幅。画面の外のまとまりは描かない */
const CHUNK = 420
const BEHIND = -2

/** 地面の明るさの段。地面、飛び石、水で同じものを使う */
const LEVEL_GLSL = `
  const float ROW = ${ROW.toFixed(5)}; uniform vec4 ring; uniform vec2 hall; uniform vec2 land;
  ${NOISE_GLSL} ${LIGHT_GLSL} ${STEP_GLSL}
  vec2 away = vec2(0.0), dir = vec2(1.0, 0.0); float g1 = 0.0;
  // 戦場の縁からの距離(中が負)
  float brink(vec2 q){ return length(q - ring.xy) - ring.z; }
  // 地域の外へ出た長さ(中が負)
  float beyond(vec2 q){ vec2 o = max(-q, q - land); return max(o.x, o.y); }
  float shade(vec2 q){ float e = brink(q); return -ring.w * smoothstep(-1.0, 5.0, e) * (1.0 + 0.5 * smoothstep(0.0, 160.0, e)); }
  float level(vec2 q){
    light(q); away = q - flame.xz; float r = length(away); dir = -away / max(r, 1.0); g1 = glow(r);
    // 月明かりのむら。木の影のように、大きくゆっくり変わる
    float moonlit = 2.7 + (noise(q / 210.0 + 11.0) - 0.5) * 1.5;
    moonlit -= 0.9 * smoothstep(20.0, -30.0, max(hall.x - q.x, q.y - hall.y));
    moonlit -= 1.2 * smoothstep(-30.0, 50.0, beyond(q));
    return moonlit + min(4.7 * g1, 3.1) - post * 0.8 * bars(away) * smoothstep(0.1, 0.3, g1) + shade(q);
  }
  int step8(float lv, vec2 q, float low, float most){ return int(clamp(floor(lv + 0.5 + (mesh(q) - 0.5) * mix(0.5, 0.85, smoothstep(0.15, 0.4, g1))), low, most)); }`

const SOIL = `
  vec2 q = snap(vP, 1.0);
  float base = level(q);
  float lv = base + (noise((q + dir * 3.0) / 12.0 + 90.0) - noise((q - dir * 3.0) / 12.0 + 90.0)) * mix(0.3, 0.8, smoothstep(0.15, 0.45, g1));
  float e = brink(q), o = beyond(q);
  // 草地と苔。土との境を、むらで崩す
  float lawn = smoothstep(0.54, 0.62, noise(q / 90.0 + 31.0) * 0.72 + noise(q / 17.0 + 3.0) * 0.28 + smoothstep(-70.0, 10.0, o) * 0.5);
  if (lawn > 0.5) lv += (noise(vec2(q.x / 2.6, q.y / 11.0) + 300.0) - 0.5) * 1.5 - 0.28;
  else {
    // 小石の群れ
    vec2 cell = floor(q / 34.0);
    if (hash(cell + 7.0) > 0.7) for (int i = 0; i < 3; i++) {
      vec2 n = cell + float(i) * 17.0;
      float size = 1.2 + 2.4 * hash(n + 5.0);
      vec2 c = (q - (cell + 0.3 + 0.4 * vec2(hash(n), hash(n + 31.0))) * 34.0) * vec2(0.8, 1.0);
      if (length(c) < size) lv += dot(c, dir) > -0.2 ? 0.9 : -0.3;
      else if (length(c + dir * size * 1.5) < size) lv -= 0.9;
    }
  }
  float low = 1.0, most = 6.0;
  // 戦場の縁。切れ切れの石の列が月明かりを拾う。外は1段暗い
  if (ring.w > 0.02 && e > -1.0 && e < 7.0) {
    const float N = 42.0;
    float t = atan(q.y - ring.y, q.x - ring.x) / 6.28319 * N, id = floor(t), gap = min(t - id, id + 1.0 - t) * 6.28319 * ring.z / N;
    if (gap > 1.0 && hash(vec2(mod(id, N), 4.0)) < ring.w * 0.9) {
      if (e < 2.0) { gl_FragColor = vec4(g1 > 0.42 ? g[7] : moon[1], 1.0); return; }
      lv = e < 4.5 ? 3.0 : 1.0; most = 4.0;
    } else lv = min(lv, 1.6);
  }
  int k = step8(lv, q, low, most);`

const STONE = `
  vec2 q = snap(vP, 1.0);
  float base = level(q), lv = base;
  vec2 c = (q - vAt.xy); float a = atan(c.y / vSize.y, c.x / vSize.x);
  float d = (length(c / vSize.xy) - 1.0 - 0.07 * sin(a * 3.0 + vSize.z) - 0.04 * sin(a * 5.0 + vSize.z * 2.0)) * min(vSize.x, vSize.y);
  float side = dot(c / vSize.xy, dir), low = 1.0, most = 6.0;
  if (d >= 2.0) discard;
  if (d >= 0.0) lv = base - 1.3;
  else {
    lv = base + 0.45 + (noise(q / 13.0 + vSize.z) - 0.5) * 0.7;
    if (d > -2.6) lv += side > 0.2 ? 1.1 : side < -0.2 ? -1.0 : 0.0;
  }
  int k = step8(lv, q, low, most);`

const water = (n: number): string => `
  vec2 q = snap(vP, 1.0);
  float d = 1e4, shoal = 1e4;
  for (int i = 0; i < ${n}; i++) {
    vec2 p = q - pool[i].xy, h = along[i].xy; float l = dot(h, h), t = l > 0.0 ? clamp(dot(p, h) / l, -1.0, 1.0) : 0.0;
    float far = length(p - h * t) - pool[i].z + (noise(q / 15.0 + 70.0) - 0.5) * 5.0;
    if (pool[i].w > 0.5) shoal = min(shoal, far); else d = min(d, far);
  }
  float edge = min(d, shoal);
  if (edge > 5.0) discard;
  float base = level(q), lv = 1.0; int k = 1;
  if (edge > 0.0) {
    // 岸のぬれた土。灯りと月の側の縁だけが光る
    k = step8(edge > 2.4 ? base - 0.9 : base + 0.9, q, 1.0, 6.0);
  } else {
    bool shallow = d > 0.0;
    float wave = noise(vec2(q.x / 30.0 + time * 0.1, q.y / 5.0 + time * 0.22)) * 0.6 + noise(vec2(q.x / 11.0 - time * 0.24, q.y / 2.6 - time * 0.1) + 40.0) * 0.4;
    lv = shallow ? base - 0.3 + (noise(q / 7.0) - 0.5) * 1.4 : 1.15 + (wave - 0.5) * 1.3 + shade(q) * 0.5;
    // 岸の影
    if (edge > -7.0 && !shallow) lv = min(lv, 1.0) + (edge > -2.0 ? 0.0 : 0.4);
    k = step8(lv, q, 0.0, 5.0);
    // 空の月明かりが、横に切れ切れに映る
    if (wave > 0.67 && edge < -6.0) k = wave > 0.735 && !shallow ? 9 : 8;
    // 灯籠の火が映る。手前へ長く伸び、波で切れる
    for (int i = 0; i < LAMPS; i++) {
      if (lamps[i].w < 0.05) continue;
      vec2 o = q - lamps[i].xz; float reach = (i < POSTS ? 330.0 : 120.0) * lamps[i].w;
      float wide = 5.0 + o.y * 0.035 + (wave - 0.5) * 26.0;
      if (o.y > lamps[i].y * 0.7 && o.y < reach && abs(o.x + (wave - 0.5) * 16.0) < wide && noise(vec2(q.x / 24.0 + 9.0, q.y / 2.2 + time * 0.7)) > 0.4 + 0.3 * o.y / reach) k = o.y < reach * 0.5 && abs(o.x) < wide * 0.45 ? 10 : 7;
    }
  }`

/** 地面に敷く絵。body は int k(背景8色の番号。8と9は月の藍、10は火の色)を決める */
function flat(p: Palette, uniforms: Record<string, THREE.IUniform>, body: string, head = '', vertex = ''): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { ...LIGHTS.uniforms, g: { value: p.ground.map(color) }, moon: { value: [p.species.stone[0], p.species.stone[1], p.species.moon[2]].map(color) }, ...uniforms },
    vertexShader: `varying vec2 vP; ${vertex || 'void main(){'} vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; uniform vec3 g[8]; uniform vec3 moon[3]; uniform float time; varying vec2 vP; ${LEVEL_GLSL} ${head}
      void main(){ ${body}
        vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(k > 7 ? moon[k - 8] : col, 1.0); }`,
  })
}

const plane = (x0: number, z0: number, x1: number, z1: number): THREE.BufferGeometry =>
  new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0, (z0 + z1) / 2)

/** 道の飛び石 [x, z, 横の半径, 奥の半径, 種]。通れない物と水には重ねない */
function pathStones(r: Region, ground: Ground): number[][] {
  const rng = makeRng(61)
  const out = r.steps.map((s) => [s.x, s.z, s.r * 1.1, s.r * 0.8, rng() * 9])
  for (const path of r.paths) {
    let left = 0
    for (let i = 1; i < path.length; i++) {
      const [[x0, z0], [x1, z1]] = [path[i - 1], path[i]]
      const long = Math.hypot(x1 - x0, z1 - z0)
      for (; left < long; left += 40 + rng() * 8) {
        const k = left / long
        const [x, z] = [x0 + (x1 - x0) * k + (rng() - 0.5) * 12, z0 + (z1 - z0) * k + (rng() - 0.5) * 10]
        const wide = 15 + rng() * 5
        if (ground.room(x, z) > wide + 2 && out.every((o) => Math.hypot(o[0] - x, o[1] - z) > o[2] + wide + 2)) out.push([x, z, wide, wide * (0.66 + rng() * 0.12), rng() * 9])
      }
      left -= long
    }
  }
  return out
}

/** 草の株 [x, z, いちばん長い葉]。地域の外は丈が高く、中は、立ち木や岩のわきと草地に低くまばらに */
function tufts(r: Region, ground: Ground): [number, number, number][] {
  const rng = makeRng(23)
  const out: [number, number, number][] = []
  const { width: W, height: H } = r
  const { side, back, front } = MARGIN
  const belt = (n: number, x0: number, x1: number, z0: number, z1: number, tall: (z: number) => number): void => { for (let i = 0; i < n; i++) { const z = z0 + rng() * (z1 - z0); out.push([x0 + rng() * (x1 - x0), z, tall(z)]) } }
  belt(46, -side, -10, -back, H + front, () => 26 + rng() * 40)
  belt(40, W + 10, W + side, 400, H + front, () => 26 + rng() * 40)
  belt(70, -side, r.darks[0]?.x0 ?? W, -back, -12, () => 24 + rng() * 34)
  // 手前の草は、歩く体を隠さない低さにする
  belt(110, -side, W + side, H + 16, H + front, (z) => Math.min(52, Math.max(8, (z - H) / 0.7 - 6)) * (0.7 + rng() * 0.3))
  const clear = (x: number, z: number, room: number): boolean => ground.room(x, z) > room && r.spots.every((s) => Math.hypot(s.x - x, s.z - z) > 46) && r.lanterns.every((l) => Math.hypot(l.x - x, l.z - z) > 40)
  for (const p of r.land) {
    if (p.look === 'step' || p.look === 'pillar' || p.kind === 'shallow') continue
    const n = p.kind === 'water' ? 3 : 2
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2
      const h = (p.half ?? 0) * (rng() * 2 - 1)
      const t = ((p.turn ?? 0) * Math.PI) / 180
      const [x, z] = [p.x + Math.cos(t) * h + Math.cos(a) * (p.r + 7), p.z + Math.sin(t) * h + Math.sin(a) * (p.r + 7)]
      if (clear(x, z, 3)) out.push([x, z, p.kind === 'water' ? 16 + rng() * 12 : 10 + rng() * 9])
    }
  }
  for (let i = 0; i < 90; i++) { const [x, z] = [rng() * W, rng() * H]; if (clear(x, z, 6)) out.push([x, z, 7 + rng() * 6]) }
  return out
}

/** 落ちている灯火。種の色の小さな火。暗がりの中でも見える */
function flames(p: Palette, r: Region, time: THREE.IUniform): { points: THREE.Points; ripe: THREE.BufferAttribute } {
  const g = new THREE.BufferGeometry()
  const put = (name: string, n: number, f: (i: number) => number[]): THREE.BufferAttribute => { const a = new THREE.BufferAttribute(new Float32Array(r.pickups.flatMap((_, i) => f(i))), n); g.setAttribute(name, a); return a }
  const rgb = (i: number, k: number): number[] => color(p.species[r.pickups[i].species as Species][k]).toArray()
  // 茂みの中の灯火は、葉の上に浮かせる
  const perch = (x: number, z: number): number => Math.max(9, ...r.land.filter((w) => w.kind === 'bush' && Math.hypot(w.x - x, w.z - z) < w.r * 0.8).map((w) => w.r * 1.15))
  put('position', 3, (i) => [r.pickups[i].x, perch(r.pickups[i].x, r.pickups[i].z), r.pickups[i].z])
  put('deep', 3, (i) => rgb(i, 2))
  put('lit', 3, (i) => rgb(i, 4))
  const ripe = put('ripe', 1, () => [1])
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time, ink: { value: color(p.ground[0]) }, heart: { value: color(p.text) } },
    vertexShader: `attribute vec3 deep; attribute vec3 lit; attribute float ripe; uniform float time; varying vec3 vD; varying vec3 vL; varying float vS;
      void main(){ vD = deep; vL = lit; vS = position.x * 0.37 + position.z * 0.11;
        vec4 w = vec4(position, 1.0); w.y += floor(sin(time * 2.0 + vS) * 1.6 + 0.5);
        gl_Position = ripe > 0.5 ? projectionMatrix * viewMatrix * w : vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 31.0; }`,
    fragmentShader: `uniform float time; uniform vec3 ink; uniform vec3 heart; varying vec3 vD; varying vec3 vL; varying float vS;
      // 火の形の半分の幅。y は上からの段(0〜12)。先は左右へゆれる
      float wide(float y){ return y < 0.0 || y > 12.0 ? -1.0 : y < 3.0 ? 0.5 : y < 5.0 ? 1.5 : y < 7.0 ? 2.5 : y < 11.0 ? 3.5 : 2.5; }
      bool fire(vec2 c){ float y = c.y + 6.0; float bend = y < 5.0 ? floor(sin(time * 7.0 + vS + y * 0.5) * 1.1 + 0.5) : 0.0; return abs(c.x - bend) < wide(y + (sin(time * 9.0 + vS) > 0.3 ? 1.0 : 0.0)); }
      void main(){
        vec2 c = floor(gl_PointCoord * 31.0) - 15.0;
        if (fire(c)) { vec2 m = abs(c - vec2(0.0, 3.0)); gl_FragColor = vec4(m.x < 1.5 && m.y < 1.5 ? heart : m.x < 2.5 && m.y < 3.5 ? vL : vD, 1.0); return; }
        if (fire(c + vec2(1, 0)) || fire(c - vec2(1, 0)) || fire(c + vec2(0, 1)) || fire(c - vec2(0, 1))) { gl_FragColor = vec4(ink, 1.0); return; }
        // 足元の照り。2段の網目
        vec2 f = (c - vec2(0.0, 8.0)) / vec2(14.0, 7.0); float l = length(f), b = mod(c.x + c.y, 2.0);
        if (l > 1.0 || (l > 0.62 && b > 0.5)) discard;
        gl_FragColor = vec4(vD, 0.3);
      }`,
  }))
  points.frustumCulled = false
  points.renderOrder = 7.6
  return { points, ripe }
}

/** 灯った灯籠の羽虫と、画面のどこにいても風に流れてくる粒 */
function motes(p: Palette, uniforms: Record<string, THREE.IUniform>, time: THREE.IUniform, cam: THREE.IUniform): THREE.Points {
  const rng = makeRng(7)
  const n = POSTS * 5 + 70
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  g.setAttribute('seed', new THREE.BufferAttribute(new Float32Array(Array.from({ length: n }, (_, i) => [rng(), rng(), rng(), i < POSTS * 5 ? Math.floor(i / 5) : -1]).flat()), 4))
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...LIGHTS.uniforms, ...uniforms, time, cam, cols: { value: [p.ground[7], p.species.moon[3], p.species.stone[1], p.species.stone[2]].map(color) } },
    vertexShader: `attribute vec4 seed; uniform vec3 cols[4]; uniform vec2 cam; uniform vec4 ring; uniform float time; varying float vMoth; varying float vFlap; varying vec3 vCol; ${LIGHT_GLSL}
      void main(){
        float t = time * (0.6 + seed.y * 0.9) + seed.x * 40.0, size; vec3 w; bool show;
        vFlap = step(0.5, fract(time * (5.0 + seed.z * 4.0))); vMoth = seed.w < 0.0 ? 0.0 : 1.0;
        if (seed.w > -0.5) {
          vec4 L = lamps[int(seed.w + 0.5)]; float r = L.y * (0.35 + seed.y * 0.35) + 6.0 * sin(t * 1.7);
          w = L.xyz + vec3(cos(t * 1.5) * r, sin(t * 2.3) * 12.0 + 6.0, sin(t * 1.5) * r * 0.9 + 8.0);
          show = L.w > 0.5; size = 3.0; vCol = cols[1];
        } else {
          // 画面の外へ出た粒は、反対側から入り直す
          vec2 span = vec2(620.0, 420.0), at = seed.xz * span + vec2(time * (9.0 + seed.y * 9.0), sin(t * 0.5) * 10.0);
          at = mod(at - cam, span) - span * 0.5 + cam;
          w = vec3(at.x, 10.0 + seed.y * 34.0 + sin(t * 0.9) * 6.0, at.y);
          light(at); float g1 = glow(distance(at, flame.xz)), a = sin(t * 0.7);
          show = a > 0.1 && (ring.w < 0.1 || distance(vec2(w.x, w.z - w.y * 0.7), ring.xy) > ring.z + 8.0);
          size = seed.y < 0.3 ? 2.0 : 1.0; vCol = g1 > 0.24 ? cols[0] : a > 0.75 ? cols[3] : cols[2];
        }
        gl_Position = show ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = size;
      }`,
    fragmentShader: `varying float vMoth; varying float vFlap; varying vec3 vCol;
      void main(){ vec2 c = floor(gl_PointCoord * 3.0);
        if (vMoth > 0.5 && (vFlap > 0.5 ? (c.x == 1.0) != (c.y == 1.0) || c.y == 2.0 : c.y != 1.0)) discard;
        gl_FragColor = vec4(vCol, 1.0); }`,
  }))
  points.frustumCulled = false
  points.renderOrder = 7.7
  return points
}

/** 地域の縁と水ぎわを流れる低い霧 */
function fog(p: Palette, uniforms: Record<string, THREE.IUniform>, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...LIGHTS.uniforms, ...uniforms, time, warm: { value: color(p.ground[7]) }, cool: { value: color(p.species.stone[1]) } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position + vec3(0.0, 0.819, 0.574) * 14.0, 1.0); }',
    fragmentShader: `uniform vec3 warm; uniform vec3 cool; uniform float time; varying vec2 vP; ${LEVEL_GLSL}
      void main(){
        vec2 s = vec2(2.0, 2.0 * ROW), q = (floor(vP / s) + 0.5) * s;
        float n = noise(q / vec2(130.0, 24.0) - vec2(time * 0.1, 0.0)) * 0.72 + noise(q / vec2(46.0, 9.0) - vec2(time * 0.36, 40.0)) * 0.28 + (mesh(q / 2.0) - 0.5) * 0.08;
        float patchy = smoothstep(0.58, 0.78, noise(q / 260.0 + 77.0)) * 0.94;
        float v = n * max(smoothstep(-90.0, 0.0, beyond(q)), patchy) * (1.0 - ring.w * smoothstep(30.0, -10.0, brink(q)));
        if (v < 0.55) discard;
        light(q); bool lit = glow(distance(q, flame.xz)) + (mesh(q / 2.0) - 0.5) * 0.2 > 0.5;
        gl_FragColor = vec4(lit ? warm : cool, (v > 0.66 ? 2.0 : 1.0) * (lit ? 0.1 : 0.075));
      }`,
  })
}

/** 月の光の届かない所をおおう闇。宿る体のまわりだけが見える */
function gloom(p: Palette, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    uniforms: { ...uniforms, ink: { value: color(p.ground[0]) } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 ink; uniform vec4 rect; uniform vec4 eye; uniform vec4 ring; varying vec2 vP; const float ROW = ${ROW.toFixed(5)}; ${STEP_GLSL}
      void main(){
        vec2 in2 = min(vP - rect.xy, rect.zw - vP);
        float v = smoothstep(eye.z, eye.z + 80.0, distance(vP, eye.xy - vec2(0.0, 12.0))) * smoothstep(-4.0, 44.0, min(in2.x, in2.y)) * eye.w;
        // 戦場の中は、暗がりでも必ず見えるようにする
        v *= 1.0 - ring.w * smoothstep(8.0, -8.0, length(vP - ring.xy) - ring.z);
        int k = int(floor(v * 3.0 + 0.5 + (mesh(vP) - 0.5) * 0.8));
        if (k < 1) discard;
        gl_FragColor = vec4(ink, k == 1 ? 0.4 : k == 2 ? 0.66 : 0.84);
      }`,
  })
}

/** 1つの地域の絵。R: 戦場の半径 */
export function lampWorld(p: Palette, r: Region, R: number): World {
  LIGHTS.clear()
  const group = new THREE.Group()
  const time = { value: 0 }
  const ring = { value: new THREE.Vector4(0, 0, 1, 0) }
  const cam = { value: new THREE.Vector2() }
  const seen = { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }
  const dark = r.darks[0]
  // hall: 縁側の左端と、手前の端
  const shared = { time, ring, land: { value: new THREE.Vector2(r.width, r.height) }, hall: { value: new THREE.Vector2(dark?.x0 ?? 1e5, dark?.z1 ?? -1e5) } }
  const ground = new Ground(r, [])
  const { side, back, front } = MARGIN
  const wide: [number, number, number, number] = [-side - 40, -back - 60, r.width + side + 40, r.height + front + 60]

  const add = (g: THREE.BufferGeometry, m: THREE.Material, order = 0, cull = false): THREE.Mesh => {
    const o = new THREE.Mesh(g, m)
    o.frustumCulled = cull
    o.renderOrder = order
    group.add(o)
    return o
  }

  // 地面、道の石、水
  add(plane(...wide), flat(p, shared, SOIL), ORDER.soil)
  const slabs = pathStones(r, ground).map(([x, z, rx, rz, seed]) => {
    const g = plane(x - rx - 5, z - rz - 5, x + rx + 5, z + rz + 5).toNonIndexed()
    g.deleteAttribute('uv'); g.deleteAttribute('normal')
    g.setAttribute('at', new THREE.BufferAttribute(new Float32Array(Array(6).fill([x, z]).flat()), 2))
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(Array(6).fill([rx, rz, seed]).flat()), 3))
    return g
  })
  const pools = r.land.filter((w) => w.kind === 'water' || w.kind === 'shallow')
  if (pools.length) {
    const long = (w: Patch): number => w.r + (w.half ?? 0) + 8
    const span = (f: (w: Patch) => number, pick: (...n: number[]) => number): number => pick(...pools.map(f))
    add(plane(span((w) => w.x - long(w), Math.min), span((w) => w.z - long(w), Math.min), span((w) => w.x + long(w), Math.max), span((w) => w.z + long(w), Math.max)), flat(p, {
      ...shared,
      pool: { value: pools.map((w) => new THREE.Vector4(w.x, w.z, w.r, w.kind === 'shallow' ? 1 : 0)) },
      along: { value: pools.map((w) => { const t = ((w.turn ?? 0) * Math.PI) / 180; return new THREE.Vector4(Math.cos(t) * (w.half ?? 0), Math.sin(t) * (w.half ?? 0), 0, 0) }) },
    }, water(pools.length), `uniform vec4 pool[${pools.length}]; uniform vec4 along[${pools.length}];`), ORDER.soil + 1)
  }
  add(merge(slabs), flat(p, shared, STONE, 'varying vec2 vAt; varying vec3 vSize;', 'attribute vec2 at; attribute vec3 size; varying vec2 vAt; varying vec3 vSize; void main(){ vAt = at; vSize = size;'), ORDER.soil + 2)

  // 立っている物
  const mat = gardenMaterial(p, time, {
    uniforms: { ring, seen },
    vary: 'attribute vec2 root; varying float vRoot;', pass: 'vRoot = root.y;',
    head: `uniform vec4 ring; uniform vec4 seen[4]; varying float vRoot;
      // 後ろに隠れた体を、粗い網目で透かす
      bool gone(){
        vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
        for (int i = 0; i < 4; i++) {
          if (vRoot < seen[i].w - 1.0) continue;
          float d = distance(gl_FragCoord.xy, seen[i].xy);
          if (d < seen[i].z * 0.78 && c.x + c.y > 0.5) return true;
          if (d < seen[i].z && mod(c.x + c.y, 2.0) > 0.5) return true;
        }
        return false;
      }
      float shade(){ return -ring.w * 1.1 * smoothstep(0.0, 6.0, length(vW.xz - ring.xy) - ring.z); }`,
  })
  const cast = new CastShadow(color(p.ground[0]), SHADE.cast, SHADE.max, true)
  const solid = new Map<number, THREE.BufferGeometry[]>()
  const shady = new Map<number, THREE.BufferGeometry[]>()
  const into = (m: Map<number, THREE.BufferGeometry[]>, x: number, g: THREE.BufferGeometry[]): void => { const k = Math.floor(x / CHUNK); m.set(k, [...(m.get(k) ?? []), ...g]) }
  const stand = (x: number, list: THREE.BufferGeometry[], shadow: THREE.BufferGeometry[] = []): void => { if (shadow.length) into(shady, x, shadow); into(solid, x, list) }
  const angle = (w: Patch): number => ((w.turn ?? 0) * Math.PI) / 180
  r.land.forEach((w, i) => { if (w.kind === 'rock' || w.kind === 'bush') {
    const list = landPieces(w, 100 + i)
    const put = settle(list, w.x, w.z, angle(w))
    stand(w.x, put, put.filter((_, k) => casts(w, list[k])).map((g) => g.clone()))
  } })
  for (const l of r.lanterns) stand(l.x, settle(lanternPieces(), l.x, l.z))
  for (const l of r.lamps) stand(l.x, settle(lampPieces(), l.x, l.z))
  for (const c of r.crossings) for (const e of [c.a, c.b]) stand(e.x, settle(stakePieces(), e.x + 13, e.z), settle(stakePieces(), e.x + 13, e.z))
  const rng = makeRng(29)
  for (const [x, z, tall] of tufts(r, ground)) stand(x, settle(tuft(rng, x, z, () => tall).map((g) => [g, g.getAttribute('tone').array as Float32Array, undefined, g.getAttribute('sway').array as Float32Array]), 0, 0).map((g) => { const at = g.getAttribute('root') as THREE.BufferAttribute; for (let i = 0; i < at.count; i++) at.setXY(i, x, z); return g }))
  const lay = (m: Map<number, THREE.BufferGeometry[]>, mt: THREE.Material, order: number, reach: number): void => {
    for (const list of m.values()) {
      const o = add(merge(list), mt, order, true)
      o.geometry.computeBoundingSphere()
      o.geometry.boundingSphere!.radius += reach
    }
  }
  lay(solid, mat, BEHIND, 10)
  lay(shady, cast, ORDER.shadow, 90)

  // 道をふさぐ物は、取り除けるように分けて持つ
  const gates = r.gates.map((w) => {
    const list = settle(landPieces(w, 7), w.x, w.z, angle(w))
    const shadow = merge(list.map((g) => g.clone()))
    return { id: w.id, parts: [add(merge(list), mat, BEHIND), add(shadow, cast, ORDER.shadow)] }
  })

  // 灯籠の火
  const posts = [...r.lanterns.map((l) => ({ ...l, y: WICK, panes: lanternPanes(), size: POST_SCALE })), ...r.lamps.map((l) => ({ ...l, y: LAMP_WICK, panes: lampPanes(), size: 0.5 }))]
  if (posts.length > POSTS) throw new Error(`灯籠は${POSTS}つまで`)
  const fires = posts.map((l, i) => {
    const flame: Fire = { value: LIGHTS.lamps.value[i].set(l.x, l.y, l.z, 0) }
    const panes = add(mergeGeometries(l.panes.map((g) => g.translate(l.x, 0, l.z))), windowMaterial(p, flame, time), BEHIND)
    for (const g of l.panes) g.dispose()
    const bloom = add(new THREE.PlaneGeometry(124, 96), bloomMaterial(p, flame), BEHIND - 1)
    bloom.position.set(l.x, l.y, l.z)
    bloom.rotation.x = -Math.asin(1 / ROW)
    bloom.scale.setScalar(l.size)
    return { id: l.id, flame: flame.value, panes, glow: -1 }
  })

  const { points, ripe } = flames(p, r, time)
  group.add(points, motes(p, { ring }, time, cam))
  add(plane(...wide), fog(p, shared, time), ORDER.fog)
  const eye = { value: new THREE.Vector4(0, 0, 80, 1) }
  const veil = dark ? add(plane(dark.x0 - 10, -back - 60, r.width + side + 40, dark.z1 + 10), gloom(p, { ring, eye, rect: { value: new THREE.Vector4(dark.x0, -1e4, 1e5, dark.z1) } }), 7.5) : null

  // 水を渡るつる
  const vine = add(mark(new THREE.CylinderGeometry(1.7, 1.7, 1, 6, 12).rotateZ(Math.PI / 2).translate(0.5, 0, 0), 2.6), new THREE.ShaderMaterial({
    uniforms: { from: { value: new THREE.Vector2() }, to: { value: new THREE.Vector2() }, cols: { value: [p.ground[0], p.species.grass[1], p.species.grass[3]].map(color) } },
    vertexShader: `uniform vec2 from; uniform vec2 to; varying float vY; varying float vT;
      void main(){ vec2 o = to - from, n = normalize(o + 1e-4); float t = position.x; vY = normal.y; vT = t * length(o);
        vec2 at = from + o * t + vec2(-n.y, n.x) * position.z;
        gl_Position = projectionMatrix * viewMatrix * vec4(at.x, 12.0 - 9.0 * sin(t * 3.14159) + position.y, at.y, 1.0); }`,
    fragmentShader: `uniform vec3 cols[3]; varying float vY; varying float vT; void main(){ gl_FragColor = vec4(vY < -0.3 ? cols[0] : fract(vT / 9.0) < 0.3 || vY > 0.5 ? cols[2] : cols[1], 1.0); }`,
  }))
  const line = (vine.material as THREE.ShaderMaterial).uniforms

  const carried = LIGHTS.carried
  let fight = 0
  let first = true
  return {
    group,
    update(s) {
      const ease = (k: number): number => (first ? 1 : 1 - Math.exp(-s.dt * k))
      time.value = s.time
      cam.value.set(s.cam.x, s.cam.z)
      // 周期の違う3つの波を足した、ゆっくりした火のゆらぎ
      const sway = (i: number): number => 1 + Math.sin(s.time * 1.9 + i) * 0.025 + Math.sin(s.time * 3.7 + 1 + i * 2) * 0.018 + Math.sin(s.time * 0.6 + i) * 0.02
      fires.forEach((f, i) => {
        const on = s.lit.includes(f.id) ? 1 : 0
        f.glow += (on - f.glow) * ease(2.2)
        f.flame.w = f.glow < 0.02 ? 0 : f.glow * sway(i)
      })
      for (const g of gates) for (const o of g.parts) o.visible = !s.gone.includes(g.id)
      r.pickups.forEach((k, i) => { const on = s.ripe(k.id) ? 1 : 0; if (ripe.getX(i) !== on) { ripe.setX(i, on); ripe.needsUpdate = true } })

      // 戦場の縁。現れるときは内から広がり、終わったら薄れる
      if (s.arena) { ring.value.x = s.arena.x; ring.value.y = s.arena.z }
      fight += ((s.arena ? 1 : 0) - fight) * ease(s.arena ? 5 : 3.5)
      if (fight < 0.01) fight = 0
      ring.value.z = R * (s.arena ? 0.86 + 0.14 * fight : 1)
      ring.value.w = fight

      const at = s.arena ? [s.arena.x + BLAZE.at[0], BLAZE.at[1], s.arena.z + BLAZE.at[2]] : [s.x + GLIMMER.at[0], GLIMMER.at[1], s.z + GLIMMER.at[2]]
      const k = first || (!s.arena && fight === 0) ? 1 : ease(4)
      carried.x += (at[0] - carried.x) * k
      carried.y += (at[1] - carried.y) * k
      carried.z += (at[2] - carried.z) * k
      carried.w = THREE.MathUtils.lerp(GLIMMER.power, BLAZE.power, fight) * sway(5)
      LIGHTS.carry = THREE.MathUtils.lerp(GLIMMER.wide * (s.sight / 74), BLAZE.wide, fight)

      s.seen.forEach((v, i) => seen.value[i]?.copy(v))
      for (let i = s.seen.length; i < 4; i++) seen.value[i].set(0, 0, 0, 1e6)

      if (veil && dark) {
        const lamp = fires.find((f) => f.id === dark.lamp)
        eye.value.set(s.x, s.z, eye.value.z + (s.sight - eye.value.z) * ease(6), 1 - Math.max(0, lamp?.glow ?? 0))
        veil.visible = eye.value.w > 0.02
      }
      vine.visible = s.vine !== null
      if (s.vine) {
        const { from, to, k: q } = s.vine
        const reach = Math.min(1, q * 2.6)
        line.from.value.set(from.x, from.z)
        line.to.value.set(from.x + (to.x - from.x) * reach, from.z + (to.z - from.z) * reach)
      }
      first = false
    },
  }
}
