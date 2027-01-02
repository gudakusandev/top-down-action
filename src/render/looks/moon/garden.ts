import * as THREE from 'three'
import { makeRng } from '../../../sim/math.ts'
import { type Garden, type PropKind, ORDER, PROPS, STONES, leafSpots, soil, tuftSpots } from '../../garden.ts'
import { CastShadow, color } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { MOON, SLANT } from './clay.ts'
import { type Clod, type V3, block, carve, egg, hollow, hoop, join, lump, mold, petal, pillar, plane, pressed, put, rope, thin } from './sculpt.ts'

/** 月の光の帯。幅の広い1本だけが、影と同じ向きに地面へ伸びる。1: 光の中 / 0: 外 */
const BEAM_GLSL = `
  const vec2 FALL = vec2(${SLANT.map((v) => v.toFixed(3)).join()});
  float beam(vec2 p){
    vec2 f = normalize(FALL); float across = dot(p, vec2(-f.y, f.x)); float along = dot(p, f);
    across += sin(along / 80.0) * 6.0;
    return step(abs(across - 12.0), 118.0);
  }`

/** 庭の粘土。頂点の tone(背景8色の番号)を、陰で上下させる。wave: 風でゆれる大きさ */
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
          float d = dot(normalize(vN), light) - vS * 0.7;
          int k = int(floor(vT + 0.5)) + (d > 0.66 ? 2 : d > 0.28 ? 1 : d > -0.12 ? 0 : d > -0.55 ? -1 : -2);
          k = clamp(k, 0, 7);
          vec3 col = g[0]; for (int i = 1; i < 8; i++) if (i == k) col = g[i];
          gl_FragColor = vec4(col, 1.0); }`,
    })
  }
}

/** 庭の形に、色の番号と、ゆれの大きさを持たせる */
function tint(g: THREE.BufferGeometry, tone: number, wave?: (y: number) => number): THREE.BufferGeometry {
  const p = g.getAttribute('position')
  const n = p.count
  g.deleteAttribute('uv')
  g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(n).fill(tone), 1))
  g.setAttribute('wave', new THREE.BufferAttribute(Float32Array.from({ length: n }, (_, i) => wave?.(p.getY(i)) ?? 0), 1))
  if (!g.getAttribute('shade')) g.setAttribute('shade', new THREE.BufferAttribute(new Float32Array(n), 1))
  if (!g.index) g.setIndex([...Array(n).keys()])
  return g
}

/** 道具の部品。tone: 色の番号 / cell: 目の細かさ */
interface Part { c: Clod; from: V3; to: V3; tone: number; cell: number }

/** 道具の形。原点が置き場所、床は y=0。1単位は約3mm。模型なので、角はどれも丸い */
function ware(kind: PropKind): Part[] {
  switch (kind) {
    case 'lantern': {
      // 見下ろすと笠が下の段を隠すので、笠は小さく、中台は広く、火袋と竿は細くして、段がすべて見えるようにする
      const face = Math.PI / 6
      const post = join(1.5, pillar(10, 56, 9, 8, 1.5), pillar(30, 37, 11, 11, 2))
      const table = join(2, pillar(50, 62, 13, 24, 2, 6, face), pillar(60, 68, 25, 24, 1.5, 6, face))
      // 窓は、手前を向く1面だけ。縦長にして、中に横木を1本残す
      const window = join(0.5, block([0, 79, 14], [5, 5.5, 7], 1), block([0, 92, 14], [5, 5.5, 7], 1))
      const room = carve(1, pillar(66, 118, 14, 14, 1, 6, face), hollow(window))
      const cone = join(1, pillar(112, 117, 24, 23, 1, 6, face), pillar(115, 136, 23, 5, 0.6, 6, face))
      // 中心から遠い角ほど持ち上げる。笠の反りになる
      const roof: Clod = (x, y, z) => cone(x, y - 8 * Math.min(1.3, Math.hypot(x, z) / 27) ** 6, z)
      const gem = join(2, pillar(134, 141, 8, 7, 2), egg([0, 149, 0], [7.5, 8, 7.5]))
      return [
        { c: pillar(0, 13, 29, 26, 2.5, 6, face), from: [-34, 0, -34], to: [34, 15, 34], tone: 3, cell: 4 },
        { c: post, from: [-14, 8, -14], to: [14, 58, 14], tone: 3, cell: 3.2 },
        { c: table, from: [-31, 48, -31], to: [31, 70, 31], tone: 4, cell: 3.6 },
        { c: room, from: [-18, 64, -18], to: [18, 120, 18], tone: 4, cell: 2.6 },
        { c: pillar(70, 108, 9, 9, 1), from: [-11, 68, -11], to: [11, 110, 11], tone: 2, cell: 5 },
        { c: roof, from: [-34, 110, -34], to: [34, 142, 34], tone: 4, cell: 3 },
        { c: gem, from: [-11, 130, -11], to: [11, 164, 11], tone: 5, cell: 3 },
      ]
    }
    case 'pot': {
      const wall = carve(2, join(4, pillar(0, 56, 24, 34, 4), pillar(46, 62, 40, 40, 5)), hollow(pillar(54, 80, 33, 34, 2)))
      return [
        { c: pressed(wall, 0.8, 12), from: [-42, 0, -42], to: [42, 64, 42], tone: 4, cell: 5.0 },
        { c: pressed(egg([0, 52, 0], [34, 7, 34]), 1.5, 7), from: [-36, 44, -36], to: [36, 62, 36], tone: 1, cell: 5.1 },
      ]
    }
    case 'can': {
      const tub = carve(2, join(3, pillar(0, 60, 35, 33, 6), pillar(54, 62, 35, 34, 4)), hollow(carve(2, pillar(54, 90, 28, 28, 3), plane([-1, 0, 0], 6))))
      const spout = join(4, rope([[26, 18, 0], [60, 46, 0], [84, 68, 0]], 9, 5), put(pillar(-4, 6, 6, 15, 3), [86, 70, 0], [0, 0, -0.95]))
      const grip = rope([[-30, 14, 0], [-54, 26, 0], [-60, 46, 0], [-46, 66, 0], [-20, 74, 0], [10, 66, 0], [22, 58, 0]], 4.2, 4.2)
      return [{ c: pressed(join(4, tub, spout, grip), 0.7, 12), from: [-68, 0, -38], to: [106, 88, 38], tone: 4, cell: 4.8 }, { c: pillar(40, 52, 29, 29, 2), from: [-31, 38, -31], to: [31, 54, 31], tone: 0, cell: 6.9 }]
    }
    case 'geta':
    case 'geta_over': { // 2つで1足に見えるよう、どちらも表を向ける
      const wood = join(1.5, block([0, 18, 0], [39, 5.5, 17], 5), block([-16, 7, 0], [5, 8, 16], 3), block([19, 7, 0], [5, 8, 16], 3))
      const cord = join(3, ...[-1, 1].map((k) => rope([[22, 23, 0], [8, 30, 7 * k], [-12, 24, 14 * k]], 3.4, 3.4)))
      return [{ c: wood, from: [-42, 0, -20], to: [42, 26, 20], tone: 4, cell: 3.4 }, { c: cord, from: [-18, 16, -20], to: [28, 36, 20], tone: 1, cell: 2.6 }]
    }
    case 'broom': { // 穂先を闘技場へ向ける。柄は画面の外へ逃がす
      const stick = join(1, rope([[20, 7, 0], [-226, 7, 0]], 4.6, 3.8), ...[-20, -76, -134, -190].map((x) => egg([x, 7, 0], [3, 5.6, 5.6])))
      const twigs = join(3, ...[-2, -1, 0, 1, 2].map((i) => rope([[14, 8, i * 2], [62, 8 + (i % 2) * 3, i * 7], [104, 6, i * 10 + (i % 2) * 3]], 5.5, 4.6)))
      const tie = join(2, ...[20, 32].map((x) => put(hoop(7, 3), [x, 8, 0], [0, 0, Math.PI / 2])))
      return [
        { c: stick, from: [-234, 0, -8], to: [22, 15, 8], tone: 4, cell: 3.8 }, { c: twigs, from: [8, 0, -32], to: [112, 18, 32], tone: 3, cell: 4.4 },
        { c: tie, from: [14, -2, -12], to: [38, 20, 12], tone: 5, cell: 3.0 },
      ]
    }
    case 'engawa': return [] // 長い板は、目を起こすと重いので、箱のまま作る
  }
}

/** 植木鉢の葉。根元から四方へ開く、厚い葉 */
const sprout = (): THREE.BufferGeometry[] =>
  [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const inner = i > 4
    return tint(petal(inner ? 30 : 42, (t) => (inner ? 10 : 13) * Math.sin(Math.PI * t ** 0.8) ** 0.8, 2.4, (t) => (inner ? 46 : 30) * Math.sin(Math.PI * t * 0.6), 6, 6).rotateY(i * 1.26 + 0.4).translate(0, 56, 0), 4)
  })

/** 縁側。板3枚と、束と沓石。下は暗い */
function engawa(fine: boolean): THREE.BufferGeometry[] {
  // 手前の角だけを大きく落とした板。上の面、月の当たる角、前の面に分かれる
  const end = new THREE.Shape([[-18, 0], [18, 0], [18, 9], [15, 13], [-15, 13], [-18, 9]].map(([x, y]) => new THREE.Vector2(x, y)))
  // 継ぎ目は列ごとにずらす
  const row = (z: number, i: number): THREE.BufferGeometry[] => {
    const cuts = [-450, -230 + i * 90, 60 + i * 70, 450]
    return [0, 1, 2].map((j) => tint(
      new THREE.ExtrudeGeometry(end, { depth: cuts[j + 1] - cuts[j] - 3, bevelEnabled: false }).rotateY(Math.PI / 2).translate(cuts[j], 132, z), (i + j) % 2 ? 2 : 3))
  }
  return [
    ...[-18, -57, -96].flatMap(row), tint(new THREE.BoxGeometry(900, 14, 8).translate(0, 124, -6), 3), tint(new THREE.BoxGeometry(900, 130, 4).translate(0, 65, -60), 1),
    ...[-360, -120, 120, 360].flatMap((x) => [
      tint(new THREE.CylinderGeometry(10, 11, 112, 10).translate(x, 66, -16), 3),
      ...(fine ? [tint(mold(pressed(egg([x, 3, -14], [30, 12, 26]), 1.5, 9), [x - 32, 0, -42], [x + 32, 17, 14], 7), 4)] : []),
    ]),
  ]
}

/** 平たく厚い草の葉。真ん中で折れて、片側に月、片側に影。影を落とす形は、折らない1枚で足りる */
function blade(x: number, z: number, h: number, w: number, lean: number, dir: number, tone: number, fine: boolean): THREE.BufferGeometry {
  const pos: number[] = []
  const index: number[] = []
  const nor: number[] = []
  const [c, s] = [Math.cos(dir), Math.sin(dir)]
  for (const side of fine ? [-1, 1] : [0]) {
    const from = pos.length / 3
    for (let i = 0; i <= 3; i++) {
      const t = i / 3
      const half = w * [0.6, 1, 0.9, 0][i]
      const [cx, cy, cz] = [x + c * lean * t * t, h * (t - 0.25 * t ** 3), z + s * lean * t * t]
      for (const k of fine ? [0, side] : [-1, 1]) pos.push(cx - s * half * k, cy + (k ? 0 : w * 0.3), cz + c * half * k)
      for (let k = 0; k < 2; k++) nor.push(-s * side * 0.8 - c * 0.2, 0.6, c * side * 0.8 - s * 0.2)
      if (i < 3) { const a = from + i * 2; index.push(a, a + 1, a + 2); if (i < 2) index.push(a + 1, a + 3, a + 2) }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(index)
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  return tint(g, tone, (y) => (y / 40) ** 2 * 1.6)
}

/** 草と苔。群れに寄せ、群れの間は暗い土のまま空ける。丈の伸ばせない所は丸い苔にする。fine: false は影に使う粗い形 */
function plants(R: number, fine: boolean): THREE.BufferGeometry[] {
  const rng = makeRng(3)
  const out: THREE.BufferGeometry[] = []
  const moss = (x: number, z: number, r: number, tone: number): void => {
    const g = new THREE.SphereGeometry(r, fine ? 12 : 7, fine ? 4 : 2, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.62, 1)
    // 面の向きを上へ寄せ、暗い側を細くする。陰が2段で収まる
    const n = g.getAttribute('normal')
    for (let i = 0; i < n.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(n, i).setY(n.getY(i) * 0.7 + 0.35).normalize(); n.setXYZ(i, v.x, v.y, v.z) }
    out.push(tint(g.translate(x, 0, z), tone))
  }
  tuftSpots(R).forEach(([x, z, room], i) => {
    const away = Math.hypot(x, z) - R
    if (Math.sin(x / 41 + 0.6) + Math.sin(z / 37 + x / 90) < -0.35) return
    // 道具のすぐ後ろに草があると、道具の輪郭が読めなくなる
    if (PROPS.some((q) => q.kind !== 'engawa' && Math.abs(q.x - x) < 48 && q.z > z && q.z - z < 120)) return
    if (STONES.some((q) => Math.hypot(q.x - x, q.z - z) < q.rz + 8)) return
    const tone = away > 110 ? 1 : 2
    if (room < 18 || i % 4 === 0) {
      const r = Math.min(10 + rng() * 11, 5 + room * 1.2, away - 2)
      moss(x, z, r, tone)
      if (i % 2 === 0) moss(x + r * 1.1, z + r * 0.35, r * 0.62, tone)
      return
    }
    const h = Math.min(22 + rng() * 26, room)
    const turn = rng() * 6
    for (let k = 0; k < 3; k++) {
      const a = turn + ((k + rng() * 0.5) / 3) * Math.PI * 2
      out.push(blade(x + Math.cos(a) * 4, z + Math.sin(a) * 4, h * (0.7 + rng() * 0.3), 4.6 + rng() * 2, h * (0.4 + rng() * 0.3), a, tone + (k % 2), fine))
    }
  })
  return out
}

/** 道具をまとめた形。fine: false は影に使う粗い形 */
function wares(fine: boolean): THREE.BufferGeometry[] {
  return PROPS.flatMap((s) => {
    const at = new THREE.Matrix4().makeRotationY(s.rot).setPosition(s.x, 0, s.z)
    const list = [...(s.kind === 'engawa' ? engawa(fine) : s.kind === 'pot' ? sprout() : []), ...ware(s.kind).map((q) => tint(fine ? thin(mold(q.c, q.from, q.to, q.cell, q.c, 9), 0.4, 0.99) : thin(mold(q.c, q.from, q.to, q.cell * 1.6), 2, 0), q.tone))]
    return list.map((g) => g.applyMatrix4(at))
  })
}

const SOIL = `
  vec2 q = snap(p, 2.0);
  vec2 r = snap(p, 1.0);
  vec2 f = normalize(FALL);
  int lit = int(beam(r));
  float side = dot(normalize(p), f);
  if (d < 0.0) {
    // 平らに均した土。まばらに小石だけを埋め、月の側を明るく、反対側を暗くする
    k = 2 + lit;
    vec2 c = floor(r / 34.0);
    vec2 o = r - (c + 0.25 + 0.5 * vec2(hash(c + 3.0), hash(c + 17.0))) * 34.0;
    float size = 1.5 + 2.0 * hash(c + 31.0);
    if (hash(c) < 0.3) k += length(o) < size ? 1 : length(o - FALL * 2.0) < size ? -1 : 0;
    // 台のふち。月の側は光り、反対側も地面より明るくして、端がどこかを全周で見せる
    if (d > -3.0) k = side < -0.35 ? 6 : side < 0.35 ? 5 : 4;
  } else {
    k = 1 + lit;
    if (d + noise(q / 30.0) * 90.0 > 200.0) k -= 1;
    // 庭に置いた丸い台の、落とす影と、手前に見える厚み。そのまわりに一番暗い溝
    if (length(r - FALL * 16.0) < R) k = 0;
    if (d < 4.0 || length(r - vec2(0.0, 12.0)) < R) k = 0;
    if (length(r - vec2(0.0, 7.0)) < R) k = side < 0.2 ? 2 : 1;
  }
  // 飛び石。角を丸めた多角形の厚板
  vec2 edge; vec2 s = slab(r, edge);
  vec2 other; vec2 under = slab(r - FALL * 9.0, other);
  if (s.x >= 0.0 && under.x < 0.0) k = max(0, k - 1);
  if (s.x < 0.0) {
    float face = dot(edge, f);
    float turned = -dot(normalize(r - stone[int(s.y)].xy), f);
    k = (d > 0.0 ? 2 : 3) + lit;
    if (s.x > -4.0) k += face > 0.3 ? -1 : face > -0.3 ? 0 : 1;
    // 月の光の線は、月へ向くふちに1本だけ。両端へ細くなって消える
    if (s.x < -2.0 && s.x > -2.0 - 2.6 * smoothstep(0.45, 0.85, turned)) k = d > 0.0 ? 5 : 6;
  }`

const SOIL_HEAD = `${BEAM_GLSL}
  float corner(float i, float j){ return (j + 0.55 * hash(vec2(i * 3.1 + 1.0, j))) * 0.8976; }
  // いちばん近い飛び石の、縁からの距離(中が負)と番号。edge には、いちばん近い辺の外向き
  vec2 slab(vec2 p, out vec2 edge){
    vec2 best = vec2(1e4, 0.0);
    for (int i = 0; i < ${STONES.length}; i++) {
      vec2 q = p - stone[i].xy; if (dot(q, q) > 8100.0) continue;
      float c = cos(stoneRot[i]), s = sin(stoneRot[i]);
      q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y) / stone[i].zw;
      float e = -9.0, sum = 0.0; vec2 n = vec2(1.0, 0.0);
      for (int j = 0; j < 7; j++) {
        float a = corner(float(i), float(j)); vec2 m = vec2(cos(a), sin(a));
        float o = dot(q, m) - 0.93; sum += exp(o * 16.0); if (o > e) { e = o; n = m; }
      }
      float o = log(sum) / 16.0 * min(stone[i].z, stone[i].w);
      if (o < best.x) { best = vec2(o, float(i)); n = normalize(n / stone[i].zw); edge = vec2(c * n.x - s * n.y, s * n.x + c * n.y); }
    }
    return best;
  }`

/** 地面に貼りつく落ち葉。両端がとがり、真ん中の折れ目で明るい側と暗い側に分かれる。戦いのじゃまにならないよう、端の方にだけ置く */
function fallen(R: number): THREE.BufferGeometry {
  return lump(leafSpots(R).filter(([x, z]) => Math.hypot(x, z) > R * 0.62 && Math.hypot(x, z) < R * 0.94).map(([x, z, a]) => {
    const pos: number[] = []
    const shade: number[] = []
    const index: number[] = []
    for (const k of [-1, 1]) {
      const from = pos.length / 3
      for (let i = 0; i <= 5; i++) {
        const t = i / 5
        const bow = 2.5 * Math.sin(Math.PI * t)
        pos.push(t * 19 - 9.5, 1, bow, t * 19 - 9.5, 1, bow + k * 5.6 * Math.sin(Math.PI * t) ** 0.8)
        shade.push(...(k * Math.cos(a) - 0.4 * Math.sin(a) > 0 ? [0.5, 0.5] : [0, 0]))
        if (i < 5) { const o = from + i * 2; index.push(...(k > 0 ? [o, o + 1, o + 2, o + 1, o + 3, o + 2] : [o, o + 2, o + 1, o + 1, o + 2, o + 3])) }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    g.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
    g.setIndex(index)
    return tint(g.rotateY(a).translate(x, 0, z), 2)
  }))
}

/** 地面すれすれの霧。戦場の外にだけよどむ。濃さは2段だけで、模様は地面の格子にそろえる */
function haze(p: Palette, R: number, time: THREE.IUniform<number>): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { col: { value: color(p.ground[5]) }, R: { value: R }, time },
    vertexShader: 'varying vec2 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 col; uniform float R; uniform float time; varying vec2 vP;
      float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      ${BEAM_GLSL}
      void main(){
        vec2 p = (floor(vP / vec2(2.0, 2.44)) + 0.5) * vec2(2.0, 2.44);
        float n = noise(vec2(p.x / 120.0 - time * 0.05, p.y / 34.0)) * 0.7 + noise(vec2(p.x / 46.0 - time * 0.09, p.y / 15.0 + 7.0)) * 0.3;
        n += smoothstep(0.0, 70.0, length(p) - R) * 0.3 - 0.3;
        float a = n > 0.6 ? 0.28 : n > 0.5 ? 0.14 : 0.0;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a); }`,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1200), m)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 2
  mesh.renderOrder = ORDER.fog
  return mesh
}

/** 光の帯の中を、ゆっくり落ちる粒。画面のまわりの箱の中を回り続ける */
function motes(p: Palette, time: THREE.IUniform<number>, eye: THREE.IUniform<THREE.Vector2>): THREE.Points {
  const rng = makeRng(8)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 70 * 3 }, () => rng()), 3))
  const m = new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { lo: { value: color(p.ground[6]) }, hi: { value: color(p.ground[7]) }, time, eye },
    vertexShader: `uniform float time; uniform vec2 eye; varying float vB; ${BEAM_GLSL}
      void main(){
        vec3 box = vec3(620.0, 110.0, 420.0);
        vec3 w = position * box; w.y = box.y - mod(time * (3.0 + position.x * 3.0) + w.y, box.y);
        w.xz += vec2(sin(time * 0.5 + position.z * 20.0) * 5.0, 0.0) + FALL * -w.y * 0.3;
        w.xz = eye + mod(w.xz - eye, box.xz) - box.xz * 0.5;
        vB = beam(w.xz + FALL * w.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); gl_PointSize = position.y > 0.9 ? 2.0 : 1.0; }`,
    fragmentShader: 'uniform vec3 lo; uniform vec3 hi; varying float vB; void main(){ gl_FragColor = vec4(vB > 0.5 ? hi : lo, 1.0); }',
  })
  const o = new THREE.Points(g, m)
  o.frustumCulled = false
  return o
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
  const shade = new THREE.Mesh(made.cast, new CastShadow(color(p.ground[0]), 0.62, SLANT))
  shade.renderOrder = ORDER.shadow
  group.add(soil(p, R, SOIL, {}, SOIL_HEAD), leaves, new THREE.Mesh(made.solid, new Ware(p, time)), shade, haze(p, R, time), motes(p, time, eye))
  for (const o of group.children) o.frustumCulled = false
  return { group, update(f) { time.value = f.time; eye.value.set(f.x, f.z) } }
}
