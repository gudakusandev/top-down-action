import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { makeRng } from '../../../sim/math.ts'
import { type Garden, leafSpots, ORDER, PROPS, soil, STONES, tuftSpots } from '../../garden.ts'
import { CastShadow, color, Holes, Outline, soften } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { CARVE_GLSL, EDGE_GLSL, MOON, Sheet, SLANT, type V3 } from './paper.ts'
import { FIRE, PLAIN, propShape } from './props.ts'

const PI = Math.PI
/** 草の下を無地にするための絵(bushMap)が写す、地面の1辺 */
const BUSH = 1024

/** 飛び石1つの角の数。切り紙のように、まっすぐな辺で囲む */
const SIDES = 7
/** 飛び石の辺 [向きx, 向きz, 中心からの距離]。線を平行に広げても崩れないように、辺で持つ */
function stoneSides(): THREE.Vector3[] {
  const rng = makeRng(4)
  return STONES.flatMap((s) => Array.from({ length: SIDES }, (_, j) => {
    const a = s.rot + ((j + rng() * 0.5) / SIDES) * PI * 2
    const q = a - s.rot
    return new THREE.Vector3(Math.cos(a), Math.sin(a), Math.hypot(s.rx * Math.cos(q), s.rz * Math.sin(q)) * (0.86 + rng() * 0.1))
  }))
}

/** 刷りのぼかし。画面の上の端ほど、平らな横の帯で暗くする。帯の境目は、横の彫り目を間引いてつなぐ */
const WIPE_GLSL = `uniform float tall;
  int wipe(int k){
    float y = floor(tall - gl_FragCoord.y); float row = mod(y, 4.0);
    int n = 0;
    for (int i = 0; i < 2; i++) { float e = floor(tall * (i == 0 ? 0.08 : 0.2)); if (y < e || (y < e + 12.0 && row < 1.0) || (y < e + 6.0 && row < 2.0)) n++; }
    return k - n;
  }`

/** 砂の紋。1つの場所に置く模様は1種類。中は石に沿う線と、とぎれた熊手の波を1段差で。外は青海波、道具を囲む輪、草の下の無地 */
const GROUND = `
  vec2 c = vec2(floor(p.x), floor(p.y / ROW)); // 描画の画素の番号
  // いちばん近い飛び石の、縁からの距離と、いちばん近い辺
  float sd = 1e4; vec2 sn = vec2(0.0);
  for (int i = 0; i < ${STONES.length}; i++) {
    float m = -1e4; vec2 n = vec2(0.0);
    for (int j = 0; j < ${SIDES}; j++) { vec3 e = side[i * ${SIDES} + j]; float q = dot(p - stone[i].xy, e.xy) - e.z; if (q > m) { m = q; n = e.xy; } }
    if (m < sd) { sd = m; sn = n; }
  }
  // 戦場の紙の下に、ゆるく波打たせて切った紙をもう1枚敷く
  float under = 15.0 + 5.0 * sin(atan(p.y, p.x) * 11.0) + 3.0 * sin(atan(p.y, p.x) * 17.0 + 1.0);
  if (d < 0.0) {
    k = 4;
    float wave = c.y + floor(3.5 * sin(c.x / 41.0) + 1.6 * sin(c.x / 17.0 + c.y / 60.0));
    float id = floor(wave / 6.0);
    // 波の線は長さを変えて切り、半分ほどを無地に残す
    bool comb = mod(wave, 6.0) < 1.0 && sin(c.x / 29.0 + id * 2.4) + sin(c.x / 67.0 - id * 1.1) > 0.1;
    if (sd < 21.0 ? mod(sd, 7.0) > 5.7 : comb) k = 3;
  } else if (d < under) {
    k = d > under - 1.5 ? 0 : 2;
  } else {
    k = d < 150.0 ? 2 : 1;
    // 青海波。手前の段ほど上に重なる。うろこ1枚ごとに、描くか無地にするかを決める
    float w = 20.0; float r = 1e4; vec2 mid = p;
    float base = floor(c.y / 9.0) + 3.0;
    for (int i = 0; i < 4; i++) {
      float y = base - float(i); float x = mod(c.x + (mod(y, 2.0) > 0.5 ? w : 0.0), w * 2.0) - w;
      float l = length(vec2(x, (c.y - y * 9.0) * 1.05)); if (l < w) { r = l; mid = vec2(c.x - x, y * 9.0 * ROW); break; }
    }
    float pd = 1e4; float md = 1e4;
    for (int i = 0; i < ${PROPS.length}; i++) { pd = min(pd, length(p - prop[i].xy) - prop[i].z); md = min(md, length(mid - prop[i].xy) - prop[i].z); }
    bool bare = texture2D(bush, mid / ${BUSH}.0 + 0.5).r > 0.5 || md < 36.0;
    if (bare) k = 1; else if (mod(w - r, 6.0) < 1.2) k += 1;
    if (pd < 33.0) k = mod(pd, 8.0) > 6.5 ? 3 : 1;
    // 灯籠の窓の光。灯りの色の彫り目で、遠いほど間を空ける。範囲の印と紛れないよう、戦場の中には入れない
    vec2 beam = lampBeam(p); if (beam.x > 0.5 && mod(c.y, beam.y) < 1.0) k = 7;
  }
  // 飛び石。辺ごとに折った、平らな面。縁は射程線より弱く
  if (sd < 1.3) {
    float lit = dot(sn, vec2(0.75, -0.66));
    if (sd > 0.0) k = 2;
    else if (sd > -4.0) k = lit > 0.25 ? 6 : lit > -0.35 ? 4 : 3;
    else { k = 5; if (sd < -9.0 && mod(c.x + c.y, 5.0) < 1.0 && lit < -0.35 && sd > -21.0 - 7.0 * sin(c.x * 0.4 - c.y * 0.4)) k = 4; }
    if (d > 0.0) k = max(0, k - 1);
  }
  // 戦場の縁。切った紙の厚みのように、左下だけ太い墨
  float lip = length(p - vec2(-5.0, 4.0)) - R;
  if (d > -3.0 && d <= 0.0) k = 6; else if (d > 0.0 && (d < 2.0 || lip < 1.0)) k = 0;
  k = clamp(wipe(k), 0, 7);`

/** 灯籠の窓から、地面に落ちる光。[光の中か, 彫り目の間の画素数] */
const BEAM_GLSL = `uniform vec3 lantern;
  vec2 lampBeam(vec2 p){
    vec2 q = p - lantern.xy; float a = atan(q.y, q.x) + lantern.z; float l = length(q);
    float s = 1.0471976; float b = mod(a, s) - s * 0.5; float along = l * cos(b), across = abs(l * sin(b));
    return vec2(along > 34.0 && along < 96.0 && across < 4.0 + along * 0.2 && across > 1.5 ? 1.0 : 0.0, along < 52.0 ? 2.0 : along < 72.0 ? 3.0 : 5.0);
  }`

interface PlateOptions { /** 草のゆれの大きさ */ sway?: number; flat?: boolean }

/** 道具、草、落ち葉の材質。背景8色の番号で面を刷り、折り目に墨の線を引く */
class Plate extends THREE.ShaderMaterial {
  constructor(p: Palette, shared: Record<string, THREE.IUniform>, o: PlateOptions = {}) {
    super({
      depthWrite: !o.flat, side: o.flat || o.sway ? THREE.DoubleSide : THREE.FrontSide,
      uniforms: { ...shared, g: { value: p.ground.map(color) }, fire: { value: color(p.species.moon[2]) }, light: { value: MOON }, sway: { value: o.sway ?? 0 } },
      vertexShader: `attribute vec3 edge; attribute float paint; uniform float time; uniform float sway; varying vec3 vN; varying float vK; varying vec3 vE; varying vec2 vH;
        void main(){
          vec4 w = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            w = instanceMatrix * w;
          #endif
          w.x += sway * w.y * w.y / 90.0 * sin(time * 1.3 + w.z * 0.02 + w.x * 0.035);
          vN = normalize(normalMatrix * normal); vK = paint; vE = edge;
          vec4 v = modelViewMatrix * w; vH = v.xy - modelViewMatrix[3].xy; gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `uniform vec3 g[8]; uniform vec3 fire; uniform vec3 light; varying vec3 vN; varying float vK;
        ${WIPE_GLSL} ${EDGE_GLSL} ${CARVE_GLSL}
        void main(){
          int k = int(vK + 0.5);
          if (k == ${FIRE}) { gl_FragColor = vec4(fire, 1.0); return; }
          if (k >= ${PLAIN}) k -= ${PLAIN};
          else { float d = dot(normalize(vN), light); k = min(6, k + (d > 0.72 ? 1 : d > 0.34 ? 0 : carved() ? -3 : -1)); }
          if (keyed(1.0)) k = 0;
          k = clamp(wipe(k), 0, 7);
          vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
          gl_FragColor = vec4(col, 1.0);
        }`,
    })
  }
}

/** 正面を向けて立てる草の葉。bend は [根元, 引っぱる点, 先]。墨の縁は、ひと回り大きい葉として後ろに敷く */
function stalk(s: Sheet, bend: [number, number][], thick: [number, number, number], paint: [number, number]): void {
  const n = 4
  const path: [number, number][] = []
  const side: [number, number][] = []
  const wide: number[] = []
  const [a, c, b] = bend
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    path.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]])
    const [dx, dy] = [u * (c[0] - a[0]) + t * (b[0] - c[0]), u * (c[1] - a[1]) + t * (b[1] - c[1])]
    const l = Math.hypot(dx, dy)
    side.push([dx / l, dy / l])
    wide.push(t < 0.5 ? thick[0] + (thick[1] - thick[0]) * t * 2 : thick[1] + (thick[2] - thick[1]) * (t * 2 - 1))
  }
  const add = (grow: number, z: number, l: number, r: number): void => {
    const at = (i: number, x: number): V3 => {
      const [dx, dy] = side[i]
      const tip = i === path.length - 1 ? grow * 1.6 : 0
      return [path[i][0] + dy * x + dx * tip, path[i][1] - dx * x + dy * tip, z]
    }
    for (let i = 0; i < path.length - 1; i++) {
      const [wa, wb] = [wide[i] + grow, wide[i + 1] + (i === path.length - 2 ? grow * 0.4 : grow)]
      s.face([at(i, -wa), at(i, 0), at(i + 1, 0), at(i + 1, -wb)], PLAIN + l).face([at(i, 0), at(i, wa), at(i + 1, wb), at(i + 1, 0)], PLAIN + r)
    }
  }
  add(1.3, 0, 0, 0)
  add(0, 0.6, paint[0], paint[1])
}

/** 草の3つの型。[細い葉の株, 穂の出た株, 低い葉] */
function tuftShapes(): THREE.BufferGeometry[] {
  const reed = new Sheet()
  stalk(reed, [[4, 0], [13, 22], [30, 30]], [3, 3.6, 0], [4, 3])
  stalk(reed, [[-2, 0], [-7, 32], [-20, 52]], [3, 3.8, 0], [5, 4])
  stalk(reed, [[-4, 0], [-17, 15], [-33, 15]], [2.6, 3.2, 0], [4, 3])
  const plume = new Sheet()
  stalk(plume, [[-3, 0], [-11, 22], [-26, 28]], [2.6, 3.2, 0], [4, 3])
  stalk(plume, [[1, 0], [3, 40], [9, 56]], [0.8, 0.8, 0.8], [5, 5])
  stalk(plume, [[8, 52], [15, 66], [29, 66]], [1.4, 3.6, 0], [6, 5])
  const low = new Sheet()
  stalk(low, [[-3, 0], [-9, 15], [-23, 12]], [2.6, 4.4, 0], [4, 4])
  stalk(low, [[3, 0], [12, 10], [20, 3]], [2.4, 4, 0], [3, 3])
  stalk(low, [[0, 0], [1, 14], [9, 24]], [2.8, 4.4, 0], [5, 4])
  return [reed, plume, low].map((s) => s.build())
}

/** 草のある所だけを塗った絵。地面のシェーダーが読む */
function bushMap(spots: { x: number; z: number; h: number }[]): THREE.DataTexture {
  const n = 128
  const data = new Uint8Array(n * n)
  const cell = BUSH / n
  for (const s of spots) {
    const r = 13 + s.h * 0.18
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      // 草は画面の上へ伸びるので、根元より奥も空ける
      const d = Math.hypot((i + 0.5) * cell - BUSH / 2 - s.x, (j + 0.5) * cell - BUSH / 2 - s.z + s.h * 0.3)
      if (d < r) data[j * n + i] = 255
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat)
  t.needsUpdate = true
  return t
}

/** すやり霞 [先の x, z, 段の色]。左の端は必ず画面の外へ抜ける。右は体力の棒やボタンの後ろに来て、空の棒に見えるので置かない */
const HAZE: V3[] = [[-176, -158, 3], [-252, 66, 3], [-206, 214, 2]]

function haze(p: Palette, shared: Record<string, THREE.IUniform>): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.instanceCount = HAZE.length
  g.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(HAZE.flat()), 3))
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...shared, g: { value: p.ground.map(color) } },
    vertexShader: `attribute vec3 at; uniform float time; varying vec2 vQ; varying float vK; varying float vS;
      void main(){ vK = at.z; vS = sin(at.x * 1.7); vec2 q = vec2(position.x * 180.0 + 176.0, position.y * 26.0); vQ = q;
        vec4 v = viewMatrix * vec4(at.x, 0.0, at.y, 1.0);
        // 画素の幅ずつ、ゆっくり流す
        v.x += floor(sin(time * 0.11 + at.y) * 9.0) - q.x; v.y += q.y;
        // 手前では道具より前に敷く。奥では、縁に立つ体の頭に掛からないように後ろへ
        v.z += at.y < 0.0 ? -60.0 : 60.0; gl_Position = projectionMatrix * v; }`,
    fragmentShader: `uniform vec3 g[8]; varying vec2 vQ; varying float vK; varying float vS; ${WIPE_GLSL}
      // 先だけを丸めた帯。x: 先の場所 / y: 高さ / z: 太さの半分
      float bar(vec3 h){ return length(vec2(min(0.0, vQ.x - h.x - h.z), vQ.y - h.y)) - h.z; }
      // 帯どうしを、角を丸くして1つの雲につなぐ
      float join(float a, float b){ float h = max(5.0 - abs(a - b), 0.0) / 5.0; return min(a, b) - h * h * 1.25; }
      void main(){
        float s = join(bar(vec3(0.0, 0.0, 8.0)), join(bar(vec3(46.0 + vS * 18.0, 11.0, 5.0)), bar(vec3(78.0 - vS * 30.0, -11.0, 6.0))));
        if (s > 0.0) discard;
        int k = clamp(wipe(int(vK + 0.5)), 0, 7);
        vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(col, 1.0); }`,
  }))
  mesh.frustumCulled = false
  return mesh
}

/** 舞う切り紙。画面のまわりの決まった広さの中で、同じ数だけを流し続ける */
function confetti(p: Palette, shared: Record<string, THREE.IUniform>, R: number): THREE.Points {
  const rng = makeRng(23)
  const n = 34
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, () => rng()), 3))
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { ...shared, g: { value: p.ground.map(color) }, R: { value: R } },
    vertexShader: `uniform float time; uniform vec2 eye; uniform float R; varying float vF; varying float vK;
      void main(){
        vec2 size = vec2(640.0, 400.0);
        vec2 w = position.xy * size + vec2(-7.0, 3.5) * time * (0.6 + position.z); w.x += sin(time * 0.8 + position.z * 40.0) * 6.0;
        w = eye + mod(w - eye, size) - size * 0.5;
        vF = mod(floor(time * (1.0 + position.z) + position.z * 9.0), 4.0);
        // 戦場の中では、地面とほとんど同じ色に沈める
        vK = length(w) < R ? 5.0 : position.z > 0.5 ? 7.0 : 5.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(w.x, 0.5, w.y, 1.0);
        gl_PointSize = 5.0;
      }`,
    fragmentShader: `uniform vec3 g[8]; varying float vF; varying float vK;
      void main(){
        vec2 q = floor(gl_PointCoord * 5.0) - 2.0; if (vF > 1.5) q.x = -q.x;
        bool on = mod(vF, 2.0) < 0.5 ? abs(q.x) + abs(q.y) < 2.5 && q.x <= q.y : abs(q.y - q.x) < 1.5 && abs(q.x) < 1.5;
        if (!on) discard;
        gl_FragColor = vec4(vK > 6.0 ? g[7] : g[5], 1.0); }`,
  }))
  points.frustumCulled = false
  points.renderOrder = ORDER.floor
  return points
}

/** 道具の影。外では墨一色。戦場の中に掛かる所は、地面と1段差まで弱め、縁の墨は消さない */
function propShadow(p: Palette, R: number): CastShadow {
  const m = new CastShadow(color(p.ground[0]), 1, SLANT)
  Object.assign(m.uniforms, { weak: { value: color(p.ground[3]) }, R: { value: R } })
  m.vertexShader = m.vertexShader.replace('void main(){', 'varying vec2 vP; void main(){').replace('w.y = 0.0;', 'w.y = 0.0; vP = w.xz;')
  m.fragmentShader = `uniform vec3 col; uniform vec3 weak; uniform float R; varying vec2 vP;
    void main(){ float d = length(vP) - R; if (d > -3.0 && d < 2.0) discard; gl_FragColor = vec4(d > 0.0 ? col : weak, 1.0); }`
  return m
}

/** 道具を囲む輪の、内側の半径 */
const ROOM: Record<string, number> = { lantern: 32, pot: 22, can: 32, geta: 34, geta_over: 34, broom: 10, engawa: -999 }

export function makeGarden(p: Palette, R: number): Garden {
  const group = new THREE.Group()
  // 近すぎる株は間引き、1株ずつの形が見えるようにする
  const spots: { x: number; z: number; h: number; kind: number }[] = []
  for (const [x, z, h] of tuftSpots(R)) {
    if (h <= 3 || spots.some((o) => Math.hypot(o.x - x, o.z - z) < 24)) continue
    const i = spots.length
    spots.push({ x, z, h, kind: h < 26 || i % 2 === 0 ? 2 : i % 6 === 1 ? 1 : 0 })
  }
  const bush = bushMap(spots)
  const shared = { tall: { value: 270 }, time: { value: 0 }, eye: { value: new THREE.Vector2() } }
  const lantern = PROPS.find((o) => o.kind === 'lantern')!

  group.add(soil(p, R, GROUND, {
    tall: shared.tall, bush: { value: bush }, side: { value: stoneSides() }, prop: { value: PROPS.map((o) => new THREE.Vector3(o.x, o.z, ROOM[o.kind])) }, lantern: { value: new THREE.Vector3(lantern.x, lantern.z, lantern.rot) },
  }, `uniform sampler2D bush; uniform vec3 side[${STONES.length * SIDES}]; uniform vec3 prop[${PROPS.length}]; ${WIPE_GLSL} ${BEAM_GLSL}`))

  // 落ち葉。中ほどで折れた、平らな切り紙
  const fallen = new Sheet()
  for (const [x, z, a] of leafSpots(R)) {
    const on = (u: number, v: number): V3 => [x + Math.cos(a) * u - Math.sin(a) * v, 0.3, z + Math.sin(a) * u + Math.cos(a) * v]
    fallen.face([on(-8, 0), on(-1, 4.6), on(4, 3.4), on(10, 0)], PLAIN + 5, [false, false, false, true]).face([on(-8, 0), on(10, 0), on(4, -3.4), on(-1, -4.6)], PLAIN + 6)
  }
  const leaves = new THREE.Mesh(fallen.build(), new Plate(p, shared, { flat: true }))
  leaves.renderOrder = ORDER.floor
  group.add(leaves)

  // 道具は1つの形にまとめ、刷り、墨の縁、影の3回で描く
  const parts = PROPS.map((o) => propShape(o.kind).rotateY(o.rot).translate(o.x, 0, o.z))
  const props = soften(mergeGeometries(parts))
  for (const g of parts) g.dispose()
  const line = new Outline(new Holes())
  line.set(color(p.ground[0]), 1.6)
  const shade = new THREE.Mesh(props, propShadow(p, R))
  shade.renderOrder = ORDER.shadow
  group.add(new THREE.Mesh(props, new Plate(p, shared)), new THREE.Mesh(props, line), shade)

  const shapes = tuftShapes()
  const at = new THREE.Matrix4()
  const grass = new Plate(p, shared, { sway: 0.16 })
  shapes.forEach((g, kind) => {
    const own = spots.filter((s) => s.kind === kind)
    const mesh = new THREE.InstancedMesh(g, grass, own.length)
    own.forEach((s, i) => {
      const k = kind === 2 ? Math.min(1, 0.7 + s.h / 80) : Math.min(1, s.h / 70)
      mesh.setMatrixAt(i, at.makeScale(i % 2 ? k : -k, k, k).setPosition(s.x, 0, s.z))
    })
    mesh.frustumCulled = false
    group.add(mesh)
  })

  group.add(haze(p, shared), confetti(p, shared, R))
  return {
    group,
    update(f) {
      shared.time.value = f.time
      shared.tall.value = f.height
      shared.eye.value.set(f.x, f.z)
    },
    dispose: () => bush.dispose(),
  }
}
