import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { makeRng } from '../../sim/math.ts'
import { LIGHT_GLSL, LIGHTS } from '../lights.ts'
import { CastShadow, color, ROW } from '../materials.ts'
import { FLAME, type Garden, leafSpots, ORDER, PROPS, soil, STONES, tuftSpots } from '../garden.ts'
import type { Palette } from './look.ts'
import { SHADE } from './light.ts'
import { bloomMaterial, type Fire, gardenMaterial, mark, pieces, SIDES, STEP_GLSL, tuft, windowMaterial } from './props.ts'
import { blade, merge, place } from './shapes.ts'

/** 地面。灯籠から離れるほど、枯れ草色、墨、青紫へ段々と落ちる。土の模様は、この落ち方より必ず弱くする */
const GROUND = `
  vec2 q = snap(p, 1.0);
  light(q);
  vec2 away = q - flame.xz; float r = length(away); vec2 dir = -away / max(r, 1.0);
  float g1 = glow(r);
  // 戦場の中は1段おさえる。明るい黄土の上では、相手の細い橙の線が消える。縁で急に変えると、暗い円盤を置いたように見える
  float rim = smoothstep(-60.0, 5.0, d);
  float base = 1.6 + min(mix(4.9, 5.7, rim) * g1, 3.4 + rim * 2.0) - bars(away) * smoothstep(0.08, 0.3, g1);
  float lv = base + (noise((q + dir * 3.0) / 12.0 + 90.0) - noise((q - dir * 3.0) / 12.0 + 90.0)) * mix(0.3, 0.9, smoothstep(0.15, 0.45, g1)) + (noise(q / 64.0 + 50.0) - 0.5) * 0.9 * (1.0 - g1);
  float most = rim > 0.0 ? 6.0 : 5.0;
  // ぬれた飛び石
  vec2 s = stoneAt(q);
  int at = int(s.y);
  if (s.x < 0.0) {
    vec2 c = q; for (int i = 0; i < ${STONES.length}; i++) if (i == at) c = (q - stone[i].xy) / stone[i].zw;
    float side = dot(c, dir);
    lv = base + 0.3 + (noise(q / 19.0 + 7.0) - 0.5) * 0.7;
    if (s.x > -4.5) lv += side > 0.25 ? 1.2 : side < -0.2 ? -1.1 : 0.0;
    // 水気のてり。灯りの側のぬれた所だけ、さざ波のように切れ切れの光を返す
    float wet = noise(q / vec2(26.0, 11.0) + float(at) * 9.0) + side * 0.4;
    if (s.x < -7.0 && wet > 0.72 && noise(vec2(q.x / 9.0, q.y / 2.4) + 20.0) > 1.16 - wet * 0.62) { lv += wet > 0.98 ? 2.0 : 1.1; most = 6.0; }
  } else if (s.x < 2.5) lv -= 1.5;
  else if (d < 0.0) {
    if (stoneAt(q + dir * (4.0 + 5.0 * (1.0 - g1))).x < 0.0) lv -= 1.2;
    else {
      // 小石は2〜3個の群れにして、まばらに置く。並べると足跡に見える。足元になる真ん中では、影だけにする
      vec2 cell = floor(q / 34.0);
      if (hash(cell + 7.0) > 0.66) for (int i = 0; i < 3; i++) {
        vec2 n = cell + float(i) * 17.0;
        float size = 1.2 + 2.4 * hash(n + 5.0);
        vec2 c = (q - (cell + 0.3 + 0.4 * vec2(hash(n), hash(n + 31.0))) * 34.0) * vec2(0.8, 1.0);
        if (length(c) < size) lv += d > -0.4 * R && dot(c, dir) > -0.2 ? 0.9 : -0.2;
        else if (length(c + dir * size * 1.5) < size) lv -= 1.0;
      }
    }
  }
  float low = 2.0;
  if (d > -2.0 && s.x > 2.5) {
    if (d > 3.0) {
      // 戦場の外。草の根もとが立てに並ぶ暗がり。灯籠のまわりだけは、いちばん明るい
      float blades = noise(vec2(q.x / 3.0, q.y / 15.0) + 300.0);
      lv += (blades - 0.5) * 1.1 - 1.2 * (1.0 - smoothstep(0.45, 0.8, g1)) - smoothstep(40.0, 190.0, d) * 0.6 * (1.0 - g1);
      most = 7.0; low = 1.0;
    }
  }
  // 縁石。戦場のふちを、切れ目なく1周する。体が止まる所がその内側の線。
  // 長さと太さを不ぞろいにして、細い橙や青緑の射程の線と見分ける
  float e = length(q) - R;
  if (e > 0.0 && e < 12.0) {
    const float N = 42.0;
    float t = atan(q.y, q.x) / 6.28319 * N, id = floor(t);
    #define END(i) ((i) + (hash(vec2(mod(i, N), 9.0)) - 0.5) * 0.7)
    if (t < END(id)) id -= 1.0; else if (t > END(id + 1.0)) id += 1.0;
    float wide = 5.4 + 1.8 * hash(vec2(mod(id, N), 4.0)), gap = min(t - END(id), END(id + 1.0) - t) * 6.28319 * R / N;
    // 石の外は、灯籠のそばでも暗い溝にする。明るい草地と戦場が、ひと続きに見えないように
    if (e > wide) { lv = min(lv - 1.6, 3.0); low = 1.0; }
    else {
      // 内側の角だけが光を拾う。灯籠の側は火の色、遠い側は月の色。石の継ぎ目は1段だけ落とし、境目の線は切らない
      bool lip = e < 3.0, seam = gap < 0.8;
      if (lip && !seam && g1 + (mesh(q) - 0.5) * 0.1 < 0.34) { gl_FragColor = vec4(moonlit, 1.0); return; }
      lv = max(base, 3.0) + (lip ? seam ? 1.0 : 2.0 : seam ? -1.2 : 0.7); most = 7.0;
    }
  }
  k = int(clamp(floor(lv + 0.5 + (mesh(q) - 0.5) * mix(0.45, 0.85, smoothstep(0.15, 0.4, g1))), low, most));`

/** 戦場の外の草むら */
function grass(R: number): THREE.BufferGeometry[] {
  const rng = makeRng(23)
  return tuftSpots(R).flatMap(([x, z, room]) => tuft(rng, x, z, () => Math.min(room, 26 + rng() * 44)))
}

/** 庭の立った物を描く順番。体(0)より先 */
const BEHIND = -2

/** 戦場の外の草の根もとを流れる低い霧。濃さは2段。灯りの側は黄土、暗い側は月の藍。戦場の中へは流さない。地面がまだらになり、細い線も見えにくくなる */
function fogMaterial(p: Palette, R: number, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...LIGHTS.uniforms, time, warm: { value: color(p.ground[7]) }, cool: { value: color(p.species.stone[1]) } },
    // 見る向きへ浮かせて、画面の場所を変えずに、草や道具の根もとだけを霧に沈める
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position + vec3(0.0, 0.819, 0.574) * 14.0, 1.0); }',
    fragmentShader: `uniform vec3 warm; uniform vec3 cool; uniform float time; varying vec2 vP; const float ROW = ${ROW.toFixed(5)}; ${LIGHT_GLSL} ${STEP_GLSL}
      float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 s = vec2(2.0, 2.0 * ROW), q = (floor(vP / s) + 0.5) * s; light(q); vec2 away = q - flame.xz;
        float n = noise(q / vec2(130.0, 24.0) - vec2(time * 0.1, 0.0)) * 0.72 + noise(q / vec2(46.0, 9.0) - vec2(time * 0.36, 40.0)) * 0.28 + (mesh(q / 2.0) - 0.5) * 0.08;
        float g = glow(length(away)), v = n * (1.0 - 0.35 * g * bars(away)) * smoothstep(${(R + 10).toFixed(1)}, ${(R + 70).toFixed(1)}, length(q));
        if (v < 0.55) discard;
        // 暗い側は薄く。濃いと外が戦場と同じ明るさになり、境目が弱まる
        bool lit = g + (mesh(q / 2.0) - 0.5) * 0.2 > 0.5;
        gl_FragColor = vec4(lit ? warm : cool, (v > 0.66 ? 2.0 : 1.0) * (lit ? 0.12 : 0.08));
      }`,
  })
}

/** 火のまわりの羽虫、灯りの中を漂う粒、月明かりの草むらを風に流れる粒。動きは全部シェーダーの中で決める */
function specks(p: Palette, R: number, flame: Fire, time: THREE.IUniform): THREE.Points {
  const rng = makeRng(7)
  const kinds = [...Array<number>(6).fill(1), ...Array<number>(54).fill(0), ...Array<number>(70).fill(-1)]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(kinds.length * 3), 3))
  g.setAttribute('seed', new THREE.BufferAttribute(new Float32Array(kinds.flatMap((k) => [rng(), rng(), rng(), k])), 4))
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { flame, time, cols: { value: [p.ground[6], p.ground[7], p.species.moon[3], p.species.stone[1], p.species.stone[2]].map(color) } },
    vertexShader: `attribute vec4 seed; uniform vec4 flame; uniform vec3 cols[5]; uniform float time; varying float vMoth; varying float vFlap; varying vec3 vCol;
      void main(){
        vMoth = seed.w; float t = time * (0.6 + seed.y * 0.9) + seed.x * 40.0; vec3 w; float size = seed.y < 0.35 ? 2.0 : 1.0; bool show = true;
        vFlap = step(0.5, fract(time * (5.0 + seed.z * 4.0)));
        float a = seed.x * 6.28319;
        if (seed.w > 0.5) {
          float r = 26.0 + seed.y * 26.0 + 8.0 * sin(t * 1.7);
          w = flame.xyz + vec3(cos(t * 1.5) * r, sin(t * 2.3) * 17.0 + 8.0, sin(t * 1.5) * r * 0.9 + 10.0);
          size = 3.0; vCol = cols[2];
        } else if (seed.w > -0.5) {
          float r = 30.0 + seed.y * 150.0;
          w = vec3(flame.x + cos(a) * r + sin(t * 0.37) * 14.0, 8.0 + mod(seed.z * 90.0 + time * (1.5 + seed.y * 3.0), 90.0), flame.z + sin(a) * r + sin(t * 0.29 + 2.0) * 12.0);
          show = sin(t * 0.8) > -0.25;
          vCol = distance(w.xz, flame.xz) < 95.0 ? cols[1] : cols[0];
        } else {
          float r = ${R.toFixed(1)} + 20.0 + seed.y * 190.0, go = fract(time * (0.06 + seed.z * 0.05) + seed.x * 7.0);
          w = vec3(cos(a) * r + (go - 0.5) * 120.0, 14.0 + seed.z * 30.0 + sin(t * 0.9) * 6.0, sin(a) * r + sin(t * 0.5) * 8.0);
          // 戦場の上には出さない。細い線のそばの点は、記号に見える。灯りの側は、上の粒にまかせる
          show = length(vec2(w.x, w.z - w.y * 0.7)) > ${(R + 12).toFixed(1)} && distance(w.xz, flame.xz) > 190.0 && sin(go * 3.14159) > 0.3;
          vCol = sin(go * 3.14159) > 0.75 ? cols[4] : cols[3];
        }
        gl_Position = show ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = size;
      }`,
    fragmentShader: `varying float vMoth; varying float vFlap; varying vec3 vCol;
      void main(){
        vec2 c = floor(gl_PointCoord * 3.0);
        // 3画素の羽虫。羽を上げた形と、広げた形を切り替える
        if (vMoth > 0.5 && (vFlap > 0.5 ? (c.x == 1.0) != (c.y == 1.0) || c.y == 2.0 : c.y != 1.0)) discard;
        gl_FragColor = vec4(vCol, 1.0);
      }`,
  }))
  points.frustumCulled = false
  points.renderOrder = 0.5
  return points
}

export function lampGarden(p: Palette, R: number): Garden {
  LIGHTS.clear()
  const flame: Fire = { value: LIGHTS.lamps.value[0].set(FLAME.x, FLAME.y, FLAME.z, 1) }
  const group = new THREE.Group()
  const time = { value: 0 }
  group.add(soil(p, R, GROUND, { ...LIGHTS.uniforms, moonlit: { value: color(p.species.stone[1]) } }, `uniform vec3 moonlit; ${LIGHT_GLSL} ${STEP_GLSL}`))

  const mat = gardenMaterial(p, time)
  const add = (g: THREE.BufferGeometry, m: THREE.Material, order = 0): THREE.Mesh => {
    const o = new THREE.Mesh(g, m)
    o.frustumCulled = false
    o.renderOrder = order
    group.add(o)
    return o
  }

  const leaves = leafSpots(R).map(([x, z, rot], i) => mark(place(blade(15, 7.5, 0, 0, 0.45, 5), [x, 0.2, z], [0, rot, 0]), 0.5 + (i % 3) * 0.3))
  const flat = mat.clone()
  Object.assign(flat.uniforms, { ...LIGHTS.uniforms, time })
  flat.depthWrite = false
  add(merge(leaves), flat, ORDER.floor)

  const solid: THREE.BufferGeometry[] = []
  const shady: THREE.BufferGeometry[] = []
  const panes: THREE.BufferGeometry[] = []
  for (const s of PROPS) {
    const set = new THREE.Matrix4().makeRotationY(s.rot).setPosition(s.x, 0, s.z)
    for (const [g, tone] of pieces(s.kind)) {
      const f = mark(g, tone).applyMatrix4(set)
      solid.push(f)
      if (s.kind !== 'lantern' && s.kind !== 'engawa') shady.push(f.clone())
    }
    if (s.kind === 'lantern') for (const i of SIDES) { const a = ((i + 0.5) * Math.PI) / 3; panes.push(new THREE.PlaneGeometry(22, 40).rotateY(Math.PI / 2 - a).translate(Math.cos(a) * 21, 93, Math.sin(a) * 21).applyMatrix4(set)) }
  }
  add(merge(shady), new CastShadow(color(p.ground[0]), SHADE.cast, SHADE.max), ORDER.shadow)
  add(merge([...solid, ...grass(R)]), mat, BEHIND)
  add(mergeGeometries(panes), windowMaterial(p, flame, time), BEHIND)
  for (const g of panes) g.dispose()
  const bloom = add(new THREE.PlaneGeometry(124, 96), bloomMaterial(p, flame), BEHIND - 1)
  bloom.position.copy(flame.value)
  bloom.rotation.x = -Math.asin(1 / ROW)

  add(new THREE.RingGeometry(R, R + 420, 48).rotateX(-Math.PI / 2), fogMaterial(p, R, time), ORDER.fog)
  group.add(specks(p, R, flame, time))

  return {
    group,
    update(t) {
      time.value = t
      // 周期の違う3つの波を足して、くり返しに見えない、ゆっくりした火のゆらぎにする
      flame.value.w = 1 + Math.sin(t * 1.9) * 0.025 + Math.sin(t * 3.7 + 1) * 0.018 + Math.sin(t * 0.6) * 0.02
    },
  }
}
