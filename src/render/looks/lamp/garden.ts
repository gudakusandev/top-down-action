import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { makeRng } from '../../../sim/math.ts'
import { CastShadow, color, ROW } from '../../materials.ts'
import { type Garden, leafSpots, ORDER, PROPS, type PropKind, soil, STONES, tuftSpots } from '../../garden.ts'
import type { Palette } from '../look.ts'
import { type Flame, LIGHT_GLSL } from './light.ts'
import { ball, blade, merge, place, prism } from './shapes.ts'

/** 背景8色の番号を、灯りからの距離で決める。段の境目は、地面の格子にそろえた網目でなじませる */
const STEP_GLSL = `
  float mesh(vec2 p){
    vec2 i = floor(p / vec2(1.0, ROW)), a = mod(i, 2.0), b = mod(floor(i / 2.0), 2.0);
    return ((2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y) * 4.0 + 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y + 0.5) / 16.0;
  }
  // 火袋の6本の柱が、地面に落とす淡い影
  float bars(vec2 away){ return smoothstep(0.74, 0.96, abs(fract(atan(away.y, away.x) / 1.0472 + 0.248) - 0.5) * 2.0); }`

/** 地面。灯籠から離れるほど、枯れ草色、墨、青紫へ段々と落ちる。土の模様は、この落ち方より必ず弱くする */
const GROUND = `
  vec2 q = snap(p, 1.0);
  vec2 away = q - flame.xz; float r = length(away); vec2 dir = -away / max(r, 1.0);
  float g1 = glow(r);
  // 戦場の中は1段おさえる。明るい黄土の上では、相手の細い橙の線が消える。縁で急に変えると、暗い円盤を置いたように見える
  float rim = smoothstep(-90.0, 5.0, d);
  float base = 1.6 + min(mix(4.9, 5.7, rim) * g1, 3.4 + rim * 2.0) - bars(away) * smoothstep(0.08, 0.3, g1);
  float lv = base + (noise((q + dir * 3.0) / 12.0 + 90.0) - noise((q - dir * 3.0) / 12.0 + 90.0)) * 0.9 + (noise(q / 64.0 + 50.0) - 0.5) * 0.9 * (1.0 - g1);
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
    if (s.x < -7.0 && wet > 0.72 && noise(vec2(q.x / 9.0, q.y / 2.4) + 20.0) > 1.16 - wet * 0.62) { lv += wet > 0.98 ? 2.0 : 1.1; most = 7.0; }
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
    // 縁どりの石。幅も高さも不ぞろいで、ところどころ土に埋もれる。そろえると鎖に見え、射程の線と競う
    const float N = 74.0;
    float t = atan(q.y, q.x) / 6.28319 * N, id = floor(t);
    #define EDGE(i) ((i) + (hash(vec2(mod(i, N), 9.0)) - 0.5) * 0.8)
    if (t < EDGE(id)) id -= 1.0; else if (t > EDGE(id + 1.0)) id += 1.0;
    float from = EDGE(id), to = EDGE(id + 1.0), name = mod(id, N), tall = 3.4 + 2.8 * hash(vec2(name, 4.0));
    vec2 c = vec2((t - (from + to) * 0.5) / (to - from) * 2.0, (d - 3.0 - 3.0 * hash(vec2(name, 2.0))) / tall);
    bool there = hash(vec2(name, 7.0)) > 0.3 && d < 12.0;
    float shape = pow(abs(c.x), 2.6) + c.y * c.y;
    if (there && shape < 0.86) {
      float a = atan(q.y, q.x), side = dot(c, vec2(-sin(a) * dir.x + cos(a) * dir.y, cos(a) * dir.x + sin(a) * dir.y));
      lv = base + 0.2 + (side > 0.35 ? 0.4 + g1 : side < -0.3 ? -0.9 : 0.0);
      most = 7.0;
    } else if (there && shape < 1.3) lv -= 1.2;
    else if (d > 3.0) {
      // 戦場の外。草の根もとが立てに並ぶ暗がり。灯籠のまわりだけは、いちばん明るい
      float blades = noise(vec2(q.x / 3.0, q.y / 15.0) + 300.0);
      lv += (blades - 0.5) * 1.1 - 1.2 * (1.0 - smoothstep(0.45, 0.8, g1)) - smoothstep(40.0, 190.0, d) * 0.6 * (1.0 - g1);
      most = 7.0; low = 1.0;
    }
  }
  k = int(clamp(floor(lv + 0.5 + (mesh(q) - 0.5) * mix(0.45, 0.85, smoothstep(0.15, 0.4, g1))), low, most));`

/** 庭の物の材質。地面と同じ火の明るさから、背景8色の番号を決める */
function gardenMaterial(p: Palette, flame: Flame, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // 最後の2色は、下駄の鼻緒の藍
    uniforms: { flame, time, g: { value: [...p.ground, p.species.stone[0], p.species.stone[1]].map(color) } },
    vertexShader: `attribute float tone; attribute float sway; varying vec3 vN; varying vec3 vW; varying float vT; uniform float time;
      void main(){
        vec3 w = position; vN = normal; vT = tone;
        w.x += sin(time * 1.1 + w.x * 0.03 + w.z * 0.05) * sway;
        vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: `uniform vec3 g[10]; varying vec3 vN; varying vec3 vW; varying float vT; ${LIGHT_GLSL}
      void main(){
        vec3 n = normalize(vN); vec3 l = flame.xyz - vW; float far = length(l.xz), f = glow(far);
        float to = dot(n, normalize(l));
        float lv = 1.3 + vT + max(0.0, dot(n, MOON)) * 1.3 + f * 5.2 * max(0.0, to * 0.8 + 0.2);
        // 窓のすぐわきと、火袋をのせた台の上。灯籠が自分の火で照らされて見える
        lv += 3.0 * smoothstep(44.0, 24.0, far) * smoothstep(58.0, 66.0, vW.y) * smoothstep(122.0, 112.0, vW.y) * (1.0 + min(0.0, to));
        // 火袋の台が、竿の根もとに落とす影
        lv -= 1.3 * smoothstep(27.0, 20.0, far) * smoothstep(40.0, 30.0, vW.y);
        // 明るい地面からの照り返し。立った面の下ほど明るい
        lv += f * f * 2.2 * (1.0 - abs(n.y)) * smoothstep(60.0, 0.0, vW.y);
        int k = vT > 9.0 ? (n.y > 0.3 ? 9 : 8) : int(clamp(floor(lv + 0.5), 1.0, 7.0));
        vec3 col = g[0]; for (int i = 1; i < 10; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(col, 1.0);
      }`,
  })
}

/** 形に、明るさの段(tone)とゆれ(sway)を持たせる */
function mark(g: THREE.BufferGeometry, tone: number | Float32Array, sway?: Float32Array): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g
  if (f !== g) g.dispose()
  const n = f.getAttribute('position').count
  f.setAttribute('tone', new THREE.BufferAttribute(typeof tone === 'number' ? new Float32Array(n).fill(tone) : tone, 1))
  f.setAttribute('sway', new THREE.BufferAttribute(sway ?? new Float32Array(n), 1))
  return f
}

/** 庭の立った物を描く順番。体(0)より先 */
const BEHIND = -2

const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d)
const lathe = (prof: [number, number][], n = 20): THREE.BufferGeometry => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), n)
const tube = (pts: [number, number, number][], r: number, n = 14): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((v) => new THREE.Vector3(...v))), n, r, 7)

const SIDES = [0, 1, 2, 3, 4, 5]
/** 道具の形 [形, 明るさの段]。原点が置き場所、床は y=0 */
function pieces(kind: PropKind): [THREE.BufferGeometry, number][] {
  switch (kind) {
    case 'lantern': { // 火袋を高く、笠を小さくして、真上に近い見方でも火の窓が隠れないようにする
      const ring = (r: number, y: number, f: (a: number) => THREE.BufferGeometry): THREE.BufferGeometry[] => SIDES.map((i) => { const a = ((i + 0.5) * Math.PI) / 3; return place(f(a), [Math.cos(a) * r, y, Math.sin(a) * r], [0, -a, 0]) })
      return [
        [place(prism(30, 34, 10, 6), [0, 5, 0]), 1.6], [lathe([[25, 9.5], [23, 13], [17, 16], [13, 21]], 18), 2],
        [place(prism(11.5, 13, 42, 8), [0, 40, 0]), 2.2], [place(prism(14.5, 14.5, 6, 8), [0, 40, 0]), 2],
        [place(prism(33, 17, 12, 6), [0, 64, 0]), 1.6],
        ...ring(25, 92, () => box(5, 46, 5)).map((g): [THREE.BufferGeometry, number] => [g, 0.2]),
        [place(prism(26, 26, 3.5, 6), [0, 72, 0], [0, 0, 0]), 0.6], [place(prism(26, 26, 5, 6), [0, 114, 0]), 0.2],
        // 笠は3段に重ね、軒の厚みだけを明るくして、暗い塊に見えないようにする
        ...([[37, 28, 120, 6], [29, 19, 127, 7], [20, 8, 135, 9]] as const).flatMap(([low, top, y, h], i): [THREE.BufferGeometry, number][] => [[place(prism(top, low, h, 6), [0, y, 0]), 0.7 + i * 0.35], [place(prism(low + 0.6, low + 0.6, 2.2, 6), [0, y - h / 2, 0]), 3.2 - i * 0.6]]),
        ...ring(33, 120, () => place(blade(17, 9, 8, 9, 0.3, 5), [-3, 0, 0])).map((g): [THREE.BufferGeometry, number] => [g, 1.5]),
        ...ring(24, 131, () => place(box(26, 3, 4), [0, 0, 0], [0, 0, -0.62])).map((g): [THREE.BufferGeometry, number] => [g, 2]),
        [place(prism(9, 6, 5, 8), [0, 141, 0]), 0.8], [place(ball(7.5, 10, 8), [0, 149, 0], [0, 0, 0], [1, 1.05, 1]), 1.3], [place(prism(0, 4.5, 8, 6), [0, 159, 0]), 1.3],
      ].map(([g, t]) => [(g as THREE.BufferGeometry).rotateY(Math.PI / 6), t as number])
    }
    case 'pot':
      return [
        [lathe([[0, 0], [24, 0], [32, 48], [37, 49], [38, 62], [33, 62], [32, 56]]), 1.2], [place(new THREE.CircleGeometry(33, 20), [0, 57, 0], [-Math.PI / 2, 0, 0]), -1.5],
        // 丸い厚みのある葉。とがった葉を開くと、星や顔に見える
        ...Array.from({ length: 11 }, (_, i): [THREE.BufferGeometry, number] => { const inner = i >= 7, a = i * (inner ? 1.57 : 0.9), r = inner ? 9 : 24; return [place(ball(1, 12, 8), [Math.cos(a) * r, inner ? 76 : 66, -Math.sin(a) * r], [0, a, inner ? 0.9 : 0.35], [inner ? 12 : 17, 3.5, inner ? 9 : 11]), (i % 2) * 0.8 + (inner ? 1 : 0.2)] }),
      ]
    case 'can':
      return [
        [lathe([[0, 0], [33, 0], [35, 4], [33, 54], [35, 57], [30, 60]]), 1.3], [place(new THREE.CircleGeometry(31, 20), [0, 58, 0], [-Math.PI / 2, 0, 0]), -1.6],
        [tube([[30, 16, 0], [52, 30, 0], [76, 62, 0], [84, 70, 0]], 5.5), 1.2], [place(prism(12, 5.5, 9, 12), [88, 74, 0], [0, 0, -0.85]), 1.8],
        [tube([[-32, 10, 0], [-58, 26, 0], [-56, 52, 0], [-32, 52, 0]], 4), 1.8], [tube([[-26, 58, 0], [-12, 84, 0], [12, 84, 0], [26, 58, 0]], 4), 1.8],
      ]
    case 'geta':
    case 'geta_over': // 脱いだままの1足。裏返すと、ただの箱に見えて下駄と分からない
      return [
        [place(box(56, 7, 33), [0, 17, 0]), 1.9], ...[-28, 28].map((x): [THREE.BufferGeometry, number] => [place(prism(16.5, 16.5, 7, 12), [x, 17, 0]), 1.9]),
        ...[-9, 0, 9].map((z): [THREE.BufferGeometry, number] => [place(box(74 - Math.abs(z), 0.4, 1.3), [0, 20.6, z]), 0.9]),
        ...[-17, 17].map((x): [THREE.BufferGeometry, number] => [place(box(8, 14, 33), [x, 7, 0]), 0.2]),
        // 鼻緒は太く、木と違う色に。これが見えないと、ただの板に見える
        ...[-1, 1].map((d): [THREE.BufferGeometry, number] => [tube([[21, 21, 0], [7, 31, 7 * d], [-9, 31, 13 * d], [-20, 20, 15 * d]], 3.3), 10]),
      ]
    case 'broom':
      return [
        [tube([[-40, 8, 0], [60, 6, 0], [205, 5, 0]], 4, 4), 1.8], ...[10, 62, 114, 166].map((x): [THREE.BufferGeometry, number] => [place(prism(5.2, 5.2, 3, 8), [x, 6, 0], [0, 0, Math.PI / 2]), 0.4]),
        ...Array.from({ length: 13 }, (_, i): [THREE.BufferGeometry, number] => { const a = ((i - 6) / 6) * 0.36; return [place(blade(96 - Math.abs(i - 6) * 3, 7, 7, -3, 0.5, 5), [-44, 8, a * 14], [0, Math.PI - a, 0]), i % 2 ? 1.4 : 0.3] }),
        ...[-46, -58].map((x): [THREE.BufferGeometry, number] => [place(prism(9, 9, 5, 9), [x, 8, 0], [0, 0, Math.PI / 2]), 2]),
      ]
    case 'engawa':
      return [
        ...Array.from({ length: 6 }, (_, i): [THREE.BufferGeometry, number] => [place(box(900, 10, 19), [0, 138, -10 - i * 21]), i % 2 ? 0.5 : 1.5]),
        [place(box(900, 16, 8), [0, 123, -6]), 0.2], [place(box(900, 130, 4), [0, 65, -60]), -1.5],
        ...[-360, -120, 120, 360].flatMap((x): [THREE.BufferGeometry, number][] => [[place(box(20, 118, 20), [x, 62, -14]), 0.6], [place(prism(19, 23, 9, 9), [x, 4, -14]), 1]]),
      ]
  }
}

/** 草むら。背の高いものには穂を付け、灯りの中でだけ浮かび上がらせる */
function grass(R: number): THREE.BufferGeometry[] {
  const rng = makeRng(23)
  const out: THREE.BufferGeometry[] = []
  for (const [x, z, room] of tuftSpots(R)) {
    const n = 5 + Math.floor(rng() * 3)
    const top = Math.min(room, 26 + rng() * 44)
    for (let i = 0; i < n; i++) {
      const h = Math.max(5, top * (0.55 + rng() * 0.45))
      const side = (i / (n - 1) - 0.5) * 2 + (rng() - 0.5) * 0.5
      const bx = x + side * 7
      const bz = z + (rng() - 0.5) * 10
      const lean = side * h * 0.38
      const at = (t: number): [number, number] => [bx + lean * t * t, h * t * (1 - 0.12 * t * t)]
      const pos: number[] = []
      const sway: number[] = []
      const tone: number[] = []
      const put = (t: number, w: number): void => { const [px, py] = at(t); pos.push(px + w, py, bz); sway.push(t * t * h * 0.05); tone.push((i % 3) * 0.3 - 0.6 + t) }
      const w = 1.7
      for (const [a, b] of [[0, 0.5], [0.5, 1]]) {
        const wa = w * (1 - a * 0.6)
        const wb = b === 1 ? 0.35 : w * (1 - b * 0.6)
        put(a, -wa); put(a, wa); put(b, wb); put(a, -wa); put(b, wb); put(b, -wb)
      }
      const blades = new THREE.BufferGeometry()
      blades.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      blades.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, j) => [side * 0.5, 0.45, 0.35][j % 3]), 3))
      // 根もとは暗く、穂先ほど明るい。暗い側でも、月明かりが草の先だけを拾う
      out.push(mark(blades, new Float32Array(tone), new Float32Array(sway)))
      if (h > 30 && i % 2 === 0) {
        const [ex, ey] = at(1)
        const ear = place(new THREE.OctahedronGeometry(1), [ex + lean * 0.06, ey + 4, bz], [0, 0, -side * 0.5], [2.1, 7.5, 2.1])
        ear.deleteAttribute('uv')
        out.push(mark(ear, 1.5, new Float32Array(24).fill(h * 0.055)))
      }
    }
  }
  return out
}

/** 火の入った窓。紙ごしの火なので、火の芯だけが白く、まわりは段々と枯れ色に落ちる */
function windowMaterial(p: Palette, flame: Flame, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { flame, time, cols: { value: [p.ground[7], p.species.moon[2], p.species.moon[3], p.text].map(color) } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 cols[4]; uniform vec4 flame; uniform float time; varying vec2 vU;
      void main(){
        vec2 u = vU - vec2(0.5, 0.4);
        float x = u.x + sin(time * 2.3) * 0.05 * (vU.y + 0.2);
        // 紙は四角いまま明るみ、芯だけが、上ほど細い火の形になる
        float paper = max(abs(u.x), abs(u.y) * 0.8) / flame.w;
        float core = length(vec2(x * (1.0 + max(0.0, u.y) * 2.5), u.y * (u.y > 0.0 ? 0.6 : 1.1))) / flame.w;
        // 組子(細い桟)。白い火だけだと、窓が目玉に見える
        bool bar = abs(vU.x - 0.5) < 0.035 || abs(vU.y - 0.66) < 0.02;
        int k = core < 0.15 ? 3 : paper < 0.3 ? 2 : paper < 0.42 ? 1 : 0;
        gl_FragColor = vec4(cols[bar ? max(k - 1, 0) : k], 1.0);
      }`,
  })
}

/** 窓のまわりの、ごく淡い光のにじみ。3段。灯籠や体より先に描き、地面だけをにじませる。上から重ねると、笠も体も白っぽくにごる */
function bloomMaterial(p: Palette, flame: Flame): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    // 透明の組に入れると体の後で描かれるので、不透明の組のまま混ぜる
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { flame, col: { value: color(p.species.moon[2]) } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 col; uniform vec4 flame; varying vec2 vP;
      void main(){
        vec2 i = floor(vP), b = mod(i, 2.0);
        float v = 1.0 - length((i + 0.5) / vec2(62.0, 48.0)) / flame.w + ((2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y) / 4.0 - 0.4) * 0.12;
        float a = v > 0.6 ? 0.2 : v > 0.36 ? 0.13 : v > 0.14 ? 0.06 : 0.0;
        if (a == 0.0) discard;
        gl_FragColor = vec4(col, a);
      }`,
  })
}

/** 低い霧。灯りの届く所でだけ見える。濃さは2段。戦場の中へは流さない。地面がまだらになり、細い線も見えにくくなる */
function fogMaterial(p: Palette, R: number, flame: Flame, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { flame, time, col: { value: color(p.ground[7]) } },
    vertexShader: 'varying vec2 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 col; uniform float time; varying vec2 vP; const float ROW = ${ROW.toFixed(5)}; ${LIGHT_GLSL} ${STEP_GLSL}
      float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 s = vec2(2.0, 2.0 * ROW), q = (floor(vP / s) + 0.5) * s, away = q - flame.xz;
        float n = noise(q / vec2(105.0, 21.0) + vec2(time * 0.05, 0.0)) * 0.7 + noise(q / vec2(38.0, 10.0) + vec2(time * 0.09, 40.0)) * 0.3 + (mesh(q / 2.0) - 0.5) * 0.06;
        float v = n * (1.0 - 0.35 * bars(away)) * smoothstep(0.3, 0.75, glow(length(away))) * smoothstep(${R.toFixed(1)}, ${(R + 30).toFixed(1)}, length(q));
        float a = v > 0.62 ? 0.2 : v > 0.52 ? 0.1 : 0.0;
        if (a == 0.0) discard;
        gl_FragColor = vec4(col, a);
      }`,
  })
}

/** 火のまわりの羽虫と、灯りの中を漂う粒。動きは全部シェーダーの中で決める */
function specks(p: Palette, flame: Flame, time: THREE.IUniform): THREE.Points {
  const rng = makeRng(7)
  const moths = 6
  const dust = 54
  const seed = new Float32Array((moths + dust) * 4)
  for (let i = 0; i < moths + dust; i++) seed.set([rng(), rng(), rng(), i < moths ? 1 : 0], i * 4)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((moths + dust) * 3), 3))
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4))
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { flame, time, cols: { value: [p.ground[6], p.ground[7], p.species.moon[3]].map(color) } },
    vertexShader: `attribute vec4 seed; uniform vec4 flame; uniform float time; varying float vMoth; varying float vFlap; varying float vNear;
      void main(){
        vMoth = seed.w; float t = time * (0.6 + seed.y * 0.9) + seed.x * 40.0; vec3 w; float size; float show = 1.0;
        vFlap = step(0.5, fract(time * (5.0 + seed.z * 4.0)));
        if (seed.w > 0.5) {
          float r = 26.0 + seed.y * 26.0 + 8.0 * sin(t * 1.7);
          w = flame.xyz + vec3(cos(t * 1.5) * r, sin(t * 2.3) * 17.0 + 8.0, sin(t * 1.5) * r * 0.9 + 10.0);
          size = 3.0;
        } else {
          float a = seed.x * 6.28319, r = 30.0 + seed.y * 150.0;
          w = vec3(flame.x + cos(a) * r + sin(t * 0.37) * 14.0, 8.0 + mod(seed.z * 90.0 + time * (1.5 + seed.y * 3.0), 90.0), flame.z + sin(a) * r + sin(t * 0.29 + 2.0) * 12.0);
          size = seed.y < 0.35 ? 2.0 : 1.0;
          show = step(-0.25, sin(t * 0.8));
        }
        vNear = 1.0 - smoothstep(40.0, 150.0, distance(w.xz, flame.xz));
        gl_Position = show > 0.5 ? projectionMatrix * viewMatrix * vec4(w, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = size;
      }`,
    fragmentShader: `uniform vec3 cols[3]; varying float vMoth; varying float vFlap; varying float vNear;
      void main(){
        vec2 c = floor(gl_PointCoord * 3.0);
        // 3画素の羽虫。羽を上げた形と、広げた形を切り替える
        if (vMoth > 0.5 && (vFlap > 0.5 ? (c.x == 1.0) != (c.y == 1.0) || c.y == 2.0 : c.y != 1.0)) discard;
        gl_FragColor = vec4(vMoth > 0.5 ? cols[2] : vNear > 0.5 ? cols[1] : cols[0], 1.0);
      }`,
  }))
  points.frustumCulled = false
  points.renderOrder = 0.5
  return points
}

export function lampGarden(p: Palette, R: number, flame: Flame): Garden {
  const group = new THREE.Group()
  const time = { value: 0 }
  group.add(soil(p, R, GROUND, { flame }, `${LIGHT_GLSL} ${STEP_GLSL}`))

  const mat = gardenMaterial(p, flame, time)
  const add = (g: THREE.BufferGeometry, m: THREE.Material, order = 0): THREE.Mesh => {
    const o = new THREE.Mesh(g, m)
    o.frustumCulled = false
    o.renderOrder = order
    group.add(o)
    return o
  }

  const leaves = leafSpots(R).map(([x, z, rot], i) => mark(place(blade(15, 7.5, 0, 0, 0.45, 5), [x, 0.2, z], [0, rot, 0]), 0.9 + (i % 3) * 0.4))
  const flat = mat.clone()
  Object.assign(flat.uniforms, { flame, time })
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
  add(merge(shady), new CastShadow(color(p.ground[0]), 0.62, { lamp: new THREE.Vector3(flame.value.x, flame.value.y, flame.value.z), max: 1.8 }), ORDER.shadow)
  add(merge([...solid, ...grass(R)]), mat, BEHIND)
  add(mergeGeometries(panes), windowMaterial(p, flame, time), BEHIND)
  for (const g of panes) g.dispose()
  const bloom = add(new THREE.PlaneGeometry(124, 96), bloomMaterial(p, flame), BEHIND - 1)
  bloom.position.copy(flame.value)
  bloom.rotation.x = -Math.asin(1 / ROW)

  add(new THREE.PlaneGeometry(760, 640).rotateX(-Math.PI / 2).translate(flame.value.x, 1, flame.value.z), fogMaterial(p, R, flame, time), ORDER.fog)
  group.add(specks(p, flame, time))

  return {
    group,
    update(f) {
      time.value = f.time
      // 周期の違う3つの波を足して、くり返しに見えない、ゆっくりした火のゆらぎにする
      flame.value.w = 1 + Math.sin(f.time * 1.9) * 0.025 + Math.sin(f.time * 3.7 + 1) * 0.018 + Math.sin(f.time * 0.6) * 0.02
    },
  }
}
