import * as THREE from 'three'
import type { PropKind } from '../garden.ts'
import { FLAME_Y, LIGHT_GLSL, LIGHTS } from '../lights.ts'
import { color } from '../materials.ts'
import type { Palette } from './look.ts'
import { ball, blade, place, prism } from './shapes.ts'

/** 背景8色の番号を、灯りからの距離で決める。段の境目は、地面の格子にそろえた網目でなじませる */
export const STEP_GLSL = `
  float mesh(vec2 p){
    vec2 i = floor(p / vec2(1.0, ROW)), a = mod(i, 2.0), b = mod(floor(i / 2.0), 2.0);
    return ((2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y) * 4.0 + 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y + 0.5) / 16.0;
  }
  // 火袋の6本の柱が、地面に落とす淡い影
  float bars(vec2 away){ return smoothstep(0.74, 0.96, abs(fract(atan(away.y, away.x) / 1.0472 + 0.248) - 0.5) * 2.0); }`

/** 庭の物の材質の、場所ごとの違い。地域では、戦場の外を暗くし、後ろに隠れた体を透かす */
export interface Setting {
  uniforms: Record<string, THREE.IUniform>
  /** 頂点の側に足す、宣言と式 */
  vary: string
  pass: string
  /** 画素の側の道具と、捨てるか(bool gone())、明るさの足し引き(float shade()) */
  head: string
}
const PLAIN: Setting = { uniforms: {}, vary: '', pass: '', head: 'bool gone(){ return false; } float shade(){ return 0.0; }' }

/** 庭の物の材質。地面と同じ火の明るさから、背景8色の番号を決める */
export function gardenMaterial(p: Palette, time: THREE.IUniform, at: Setting = PLAIN): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // 最後の2色は、月明かりの藍
    uniforms: { ...LIGHTS.uniforms, ...at.uniforms, time, g: { value: [...p.ground, p.species.stone[0], p.species.stone[1]].map(color) } },
    vertexShader: `attribute float tone; attribute float sway; varying vec3 vN; varying vec3 vW; varying float vT; uniform float time; ${at.vary}
      void main(){
        ${at.pass}
        vec3 w = position; vN = normal; vT = tone;
        // 細かなゆれの上に、左から右へ渡る風の波を重ねる。波の通る所は草がなびき、穂先がひとつ明るむ
        float gust = pow(0.5 + 0.5 * sin(w.x * 0.017 + w.z * 0.009 - time * 1.25), 3.0);
        w.x += (sin(time * 2.1 + w.x * 0.05 + w.z * 0.08) * 0.5 + gust * 2.6) * sway;
        vT += gust * min(sway * 0.5, 0.8);
        vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: `uniform vec3 g[10]; varying vec3 vN; varying vec3 vW; varying float vT; ${LIGHT_GLSL} ${at.head}
      void main(){
        if (gone()) discard;
        vec3 n = normalize(vN);
        // 灯りごとに当たり方を出し、いちばん強いものを採る
        float f = 0.0, hit = 0.0, near = 0.0;
        for (int i = 0; i < LAMPS; i++) {
          vec4 L = lamps[i]; if (L.w <= 0.0) continue;
          vec3 l = L.xyz - vW; float far = length(l.xz), e = L.w / (1.0 + far * far / wide[i]), to = dot(n, normalize(l));
          f = max(f, e); hit = max(hit, e * max(0.0, to * 0.8 + 0.2));
          if (i >= POSTS) continue;
          // 灯籠の大きさにそろえた、柱からの距離と高さ
          float u = ${FLAME_Y.toFixed(1)} / L.y, y = vW.y * u; far *= u;
          // 窓のすぐわきと、火袋をのせた台の上。灯籠が自分の火で照らされて見える
          near += smoothstep(0.0, 0.5, L.w) * (3.0 * smoothstep(44.0, 24.0, far) * smoothstep(58.0, 66.0, y) * smoothstep(122.0, 112.0, y) * (1.0 + min(0.0, to))
            // 火袋の台が、竿の根もとに落とす影
            - 1.3 * smoothstep(27.0, 20.0, far) * smoothstep(40.0, 30.0, y));
        }
        // 灯りの弱い側ほど月明かりを強く当て、上と右の面を拾う。平らな暗い塊だと、何の道具か分からない
        float lv = 1.3 + vT + max(0.0, dot(n, MOON)) * mix(2.4, 1.3, smoothstep(0.2, 0.45, f)) + hit * 5.2 + near + shade();
        // 明るい地面からの照り返し。立った面の下ほど明るい
        lv += f * f * 2.2 * (1.0 - abs(n.y)) * smoothstep(60.0, 0.0, vW.y);
        int k = int(clamp(floor(lv + 0.5), 1.0, 7.0));
        // 灯りの届かない所の明るい面は、黄土でなく月の藍にする
        if (f < 0.34 && k > 4) k = k > 5 ? 9 : 8;
        vec3 col = g[0]; for (int i = 1; i < 10; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(col, 1.0);
      }`,
  })
}

/** 形に、明るさの段(tone)とゆれ(sway)を持たせる */
export function mark(g: THREE.BufferGeometry, tone: number | Float32Array, sway?: Float32Array): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g
  if (f !== g) g.dispose()
  const n = f.getAttribute('position').count
  f.setAttribute('tone', new THREE.BufferAttribute(typeof tone === 'number' ? new Float32Array(n).fill(tone) : tone, 1))
  f.setAttribute('sway', new THREE.BufferAttribute(sway ?? new Float32Array(n), 1))
  return f
}

export const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d)
export const lathe = (prof: [number, number][], n = 20): THREE.BufferGeometry => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), n)
export const tube = (pts: [number, number, number][], r: number, n = 14): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((v) => new THREE.Vector3(...v))), n, r, 7)

export const SIDES = [0, 1, 2, 3, 4, 5]
/** 道具の形 [形, 明るさの段]。原点が置き場所、床は y=0 */
export function pieces(kind: PropKind): [THREE.BufferGeometry, number][] {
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
        [place(box(56, 7, 33), [0, 17, 0]), 1.6], ...[-28, 28].map((x): [THREE.BufferGeometry, number] => [place(prism(16.5, 16.5, 7, 12), [x, 17, 0]), 1.6]),
        ...[-9, 0, 9].map((z): [THREE.BufferGeometry, number] => [place(box(74 - Math.abs(z), 0.4, 1.3), [0, 20.6, z]), 0]),
        ...[-17, 17].map((x): [THREE.BufferGeometry, number] => [place(box(8, 14, 33), [x, 7, 0]), 0.2]),
        // 鼻緒は太く、木より暗く。見えないと、ただの板に見える。明るいと、ボタンのわきの記号に見える
        ...[-1, 1].map((d): [THREE.BufferGeometry, number] => [tube([[21, 21, 0], [7, 31, 7 * d], [-9, 31, 13 * d], [-20, 20, 15 * d]], 3.3), 0]),
      ]
    case 'broom':
      return [
        [tube([[-40, 8, 0], [60, 6, 0], [205, 5, 0]], 4, 4), 1.8], ...[10, 62, 114, 166].map((x): [THREE.BufferGeometry, number] => [place(prism(5.2, 5.2, 3, 8), [x, 6, 0], [0, 0, Math.PI / 2]), 0.4]),
        ...Array.from({ length: 13 }, (_, i): [THREE.BufferGeometry, number] => { const a = ((i - 6) / 6) * 0.36; return [place(blade(96 - Math.abs(i - 6) * 3, 7, 7, -3, 0.5, 5), [-44, 8, a * 14], [0, Math.PI - a, 0]), i % 2 ? 1.4 : 0.3] }),
        ...[-46, -58].map((x): [THREE.BufferGeometry, number] => [place(prism(9, 9, 5, 9), [x, 8, 0], [0, 0, Math.PI / 2]), 2]),
      ]
    case 'engawa': // 床を低くして、戦場の奥で戦う時に板の並びまで見えるようにする。高いと、柱の根もとしか画面に入らない
      return [
        // 板は戦場より暗くし、手前の角だけに月明かりを置く
        ...Array.from({ length: 6 }, (_, i): [THREE.BufferGeometry, number] => [place(box(580, 6, 19), [0, 33, -12 - i * 21]), i % 2 ? 0.2 : -0.5]),
        [place(box(580, 9, 3), [0, 31.5, -1]), 2], [place(box(580, 30, 4), [0, 15, -50]), -1.5],
        ...[-270, -90, 90, 270].flatMap((x): [THREE.BufferGeometry, number][] => [[place(box(14, 26, 14), [x, 15, -12]), 0.8], [place(prism(13, 16, 6, 9), [x, 3, -12]), 1.2]]),
      ]
  }
}

/** 草の1株。tall: いちばん長い葉の長さ。30をこえるものには穂を付け、灯りの中でだけ浮かび上がらせる */
export function tuft(rng: () => number, x: number, z: number, tall: () => number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = []
  const n = 5 + Math.floor(rng() * 3)
  const top = tall()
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
  return out
}

/** 1つの火。xyz: 場所 / w: 強さ */
export type Fire = { value: THREE.Vector4 }

/** 火の入った窓。紙ごしの火なので、火の芯だけが白く、まわりは段々と枯れ色に落ちる */
export function windowMaterial(p: Palette, flame: Fire, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { flame, time, cols: { value: [p.ground[7], p.species.moon[2], p.species.moon[3], p.text, p.ground[4], p.ground[2]].map(color) } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 cols[6]; uniform vec4 flame; uniform float time; varying vec2 vU;
      void main(){
        vec2 u = vU - vec2(0.5, 0.4);
        float x = u.x + sin(time * 2.3) * 0.05 * (vU.y + 0.2);
        // 紙は四角いまま明るみ、芯だけが、上ほど細い火の形になる
        float paper = max(abs(u.x), abs(u.y) * 0.8) / flame.w;
        float core = length(vec2(x * (1.0 + max(0.0, u.y) * 2.5), u.y * (u.y > 0.0 ? 0.6 : 1.1))) / flame.w;
        // 組子(細い桟)。白い火だけだと、窓が目玉に見える
        bool bar = abs(vU.x - 0.5) < 0.035 || abs(vU.y - 0.66) < 0.02;
        // 灯っていない窓は、月明かりの紙の色
        if (flame.w < 0.05) { gl_FragColor = vec4(cols[bar ? 5 : 4], 1.0); return; }
        int k = core < 0.15 ? 3 : paper < 0.3 ? 2 : paper < 0.42 ? 1 : 0;
        gl_FragColor = vec4(cols[bar ? max(k - 1, 0) : k], 1.0);
      }`,
  })
}

/** 窓のまわりの、ごく淡い光のにじみ。3段。灯籠や体より先に描き、地面だけをにじませる。上から重ねると、笠も体も白っぽくにごる */
export function bloomMaterial(p: Palette, flame: Fire): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    // 透明の組に入れると体の後で描かれるので、不透明の組のまま混ぜる
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { flame, col: { value: color(p.species.moon[2]) } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 col; uniform vec4 flame; varying vec2 vP;
      void main(){
        vec2 i = floor(vP), b = mod(i, 2.0);
        if (flame.w < 0.05) discard;
        float v = 1.0 - length((i + 0.5) / vec2(62.0, 48.0)) / flame.w + ((2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y) / 4.0 - 0.4) * 0.12;
        float a = v > 0.6 ? 0.2 : v > 0.36 ? 0.13 : v > 0.14 ? 0.06 : 0.0;
        if (a == 0.0) discard;
        gl_FragColor = vec4(col, a);
      }`,
  })
}

