import * as THREE from 'three'
import { HOLE_GLSL, Toon, type Holes, type Skin } from '../../materials.ts'

export type V3 = [number, number, number]

/** 月の向き(カメラから見た向き)。右上から当て、道具の影を戦場の外へ倒す */
export const MOON = new THREE.Vector3(0.52, 0.7, 0.49).normalize()
/** 影の倒れ方。短く、左下へ */
export const SLANT: [number, number] = [-0.415, 0.198]

/** 墨の線。edge は線を引く辺からの距離で、1画素の太さを画面の画素で測る */
export const EDGE_GLSL = `varying vec3 vE;
  bool keyed(float w){ vec3 f = sqrt(pow(dFdx(vE), vec3(2.0)) + pow(dFdy(vE), vec3(2.0))); vec3 d = vE / max(f, 1e-5); return min(d.x, min(d.y, d.z)) < w; }`
/** 陰の面の、斜めの彫り目。vH は形の原点からの画素で、動いても泳がない */
export const CARVE_GLSL = `varying vec2 vH;
  bool carved(){ return mod(floor(vH.x + vH.y), 5.0) < 1.0; }`

const OFF = 9 // 線を引かない辺。距離をいつも遠くしておく

/**
 * 紙を折って作る形。平らな面を足していく。
 * 面ごとに、刷る色(paint)と、墨の線を引く辺を決める。線は隣り合う面の片方だけに引き、太さをそろえる。
 */
export class Sheet {
  private p: number[] = []
  private n: number[] = []
  private e: number[] = []
  private k: number[] = []

  /** pts は外から見て反時計回り。ink[i] は i 番目から次の点への辺 */
  face(pts: V3[], paint = 0, ink?: boolean[] | boolean): this {
    const keep = pts.map((q, i) => { const o = pts[(i + 1) % pts.length]; return Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]) > 1e-4 })
    const on = (i: number): boolean => (Array.isArray(ink) ? !!ink[i] : !!ink)
    const list = pts.map((q, i) => ({ q, ink: on(i) })).filter((_, i) => keep[i])
    if (list.length < 3) return this
    const n = new THREE.Vector3()
    list.forEach(({ q: a }, i) => {
      const b = list[(i + 1) % list.length].q
      n.x += (a[1] - b[1]) * (a[2] + b[2]); n.y += (a[2] - b[2]) * (a[0] + b[0]); n.z += (a[0] - b[0]) * (a[1] + b[1])
    })
    n.normalize()
    const last = list.length - 1
    for (let i = 1; i < last; i++) {
      const far = [list[i].ink, i + 1 === last && list[last].ink, i === 1 && list[0].ink]
      ;[list[0], list[i], list[i + 1]].forEach(({ q }, v) => {
        this.p.push(...q)
        this.n.push(n.x, n.y, n.z)
        for (let c = 0; c < 3; c++) this.e.push(far[c] ? (c === v ? 1 : 0) : OFF)
        this.k.push(paint)
      })
    }
    return this
  }

  /** 多角形の輪を下から積んだ形。paint と ink は [段, 面] ごとに決める。ink は [縦の辺, 上の辺] */
  loft(rings: { y: number; r: number; x?: number; z?: number; sx?: number; sz?: number }[], n: number, turn = 0, o: { paint?(i: number, j: number): number; ink?(i: number, j: number): [boolean, boolean]; top?: number } = {}): this {
    const at = (i: number, j: number): V3 => {
      const q = rings[i]
      const a = turn + (j / n) * Math.PI * 2
      return [(q.x ?? 0) + Math.cos(a) * q.r * (q.sx ?? 1), q.y, (q.z ?? 0) + Math.sin(a) * q.r * (q.sz ?? 1)]
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < n; j++) {
        const [rib, rim] = o.ink?.(i, j) ?? [false, false]
        this.face([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], o.paint?.(i, j) ?? 0, [rib, rim, false, false])
      }
    }
    const top = rings.length - 1
    const around = Array.from({ length: n }, (_, j) => j)
    if (rings[top].r > 0) this.face(around.map((j) => at(top, n - j)), o.top ?? 0)
    if (rings[0].r > 0) this.face(around.map((j) => at(0, j)))
    return this
  }

  /** 折り目のある、先の細い板。葉、角、羽、触角に使う。paint は [左の面, 右の面]、up は折り目の向く側 */
  blade(path: V3[], wide: number[], thick: number, paint: [number, number] = [0, 0], o: { up?: V3; rib?: boolean } = {}): this {
    const up = new THREE.Vector3(...(o.up ?? [0, 1, 0]))
    const pts = path.map((q) => new THREE.Vector3(...q))
    const d = new THREE.Vector3()
    const s = new THREE.Vector3()
    const t = new THREE.Vector3()
    const cross = pts.map((q, i) => {
      d.subVectors(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize()
      s.crossVectors(d, up).normalize()
      t.crossVectors(s, d)
      const h = wide[i] > 0 ? thick : 0
      const on = (a: THREE.Vector3, k: number): V3 => q.clone().addScaledVector(a, k).toArray()
      return { l: on(s, -wide[i]), r: on(s, wide[i]), t: on(t, h), b: on(t, -h) }
    })
    for (let i = 0; i < cross.length - 1; i++) {
      const [a, b] = [cross[i], cross[i + 1]]
      this.face([a.t, a.r, b.r, b.t], paint[1], [false, false, false, o.rib === true])
      this.face([a.t, b.t, b.l, a.l], paint[0])
      this.face([a.b, b.b, b.r, a.r], paint[1])
      this.face([a.b, a.l, b.l, b.b], paint[0])
    }
    return this
  }

  /** 角の数 n の板。at を中心に、to の向きへ面を向ける */
  disc(at: V3, to: V3, w: number, h: number, n: number, paint: number, turn = 0): this {
    const z = new THREE.Vector3(...to).normalize()
    const x = new THREE.Vector3(0, 1, 0).cross(z).normalize()
    const y = new THREE.Vector3().crossVectors(z, x)
    return this.face(Array.from({ length: n }, (_, i): V3 => {
      const a = turn + (i / n) * Math.PI * 2
      return new THREE.Vector3(...at).addScaledVector(x, Math.cos(a) * w).addScaledVector(y, Math.sin(a) * h).toArray()
    }), paint)
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    for (const [name, a, size] of [['position', this.p, 3], ['normal', this.n, 3], ['edge', this.e, 3], ['paint', this.k, 1]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(a, size))
    return g
  }
}

/** Three.js の形を平らな面に切り分け、折れの大きい辺に墨の線を引く。paint は刷る色 */
export function cut(src: THREE.BufferGeometry, paint: number, deg = 24): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k)
  g.computeVertexNormals()
  const p = g.getAttribute('position')
  const n = g.getAttribute('normal')
  const key = (i: number): string => [p.getX(i), p.getY(i), p.getZ(i)].map((c) => Math.round(c * 50)).join()
  const seen = new Map<string, number>()
  const edge = new Float32Array(p.count * 3).fill(OFF)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  for (let t = 0; t < p.count; t += 3) {
    for (let c = 0; c < 3; c++) {
      const [u, v] = [key(t + ((c + 1) % 3)), key(t + ((c + 2) % 3))]
      const other = seen.get(`${v}|${u}`)
      if (other === undefined) { seen.set(`${u}|${v}`, t); continue }
      if (a.fromBufferAttribute(n, t).dot(b.fromBufferAttribute(n, other)) > Math.cos((deg * Math.PI) / 180)) continue
      for (let i = 0; i < 3; i++) edge[(t + i) * 3 + c] = i === c ? 1 : 0
    }
  }
  g.setAttribute('edge', new THREE.BufferAttribute(edge, 3))
  g.setAttribute('paint', new THREE.BufferAttribute(new Float32Array(p.count).fill(paint), 1))
  return g
}

/** 体ごとに違う印。墨の縁取りを、自分の体の上だけに描くために使う(1 は影が使う) */
let plate = 1

/** 体の材質。面ごとに3色のどれかで平らに刷り、墨の線を重ねる。paint 0: 月の光で決める / 1〜3: 暗・中・明 / 4: 墨 */
export class Paper extends Toon {
  /** holes が同じなら同じ体なので、同じ印を使う */
  private static plates = new WeakMap<Holes, number>()
  constructor(ramp: readonly string[], holes: Holes, ink: THREE.Color) {
    super(ramp, holes, MOON, [0.66, 0.3])
    this.uniforms.ink = { value: ink }
    this.uniforms.carve = { value: 0 }
    if (!Paper.plates.has(holes)) { plate = (plate % 254) + 2; Paper.plates.set(holes, plate) }
    this.stencilWrite = true
    this.stencilRef = Paper.plates.get(holes)!
    this.stencilZPass = THREE.ReplaceStencilOp
    this.vertexShader = `attribute vec3 edge; attribute float paint; varying vec3 vN; varying vec3 vE; varying float vK; varying vec2 vH;
      void main(){ vN = normalize(normalMatrix * normal); vE = edge; vK = paint;
        vec4 p = modelViewMatrix * vec4(position, 1.0); vH = p.xy - modelViewMatrix[3].xy; gl_Position = projectionMatrix * p; }`
    this.fragmentShader = `uniform vec3 cols[3]; uniform vec3 light; uniform vec2 steps; uniform vec3 tint; uniform float tintAmount; uniform float fade; uniform vec3 ink; uniform float carve;
      varying vec3 vN; varying float vK;
      ${HOLE_GLSL} ${EDGE_GLSL} ${CARVE_GLSL}
      void main(){
        if (holed()) discard;
        vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
        if (fade > (c.x + c.y * 2.0 - 2.0 * c.x * c.y) * 0.25 + 0.125) discard;
        float d = dot(normalize(vN), light);
        int k = vK > 0.5 ? int(vK + 0.5) - 1 : d > steps.x ? 2 : d > steps.y ? 1 : 0;
        // 墨は、光りや赤い点滅の間も墨のまま残し、形を読めるようにする
        if (k == 3 || keyed(1.0) || (carve > 0.5 && k == 0 && carved())) { gl_FragColor = vec4(ink, 1.0); return; }
        gl_FragColor = vec4(mix(k == 2 ? cols[2] : k == 1 ? cols[1] : cols[0], tint, tintAmount), 1.0);
      }`
  }
  /** 陰の面に彫り目を入れる。面の広い、大きい体だけに使う */
  carve(): void { this.uniforms.carve.value = 1 }
}

/** 体の前に重なる部品の、墨の縁取り。自分の体の上にだけ出るので、外側の味方・敵の色を汚さない */
export class Keyline extends THREE.ShaderMaterial {
  constructor(skin: Skin) {
    const from = skin as Paper
    super({
      side: THREE.BackSide, stencilWrite: true, stencilRef: from.stencilRef, stencilFunc: THREE.EqualStencilFunc,
      uniforms: { holes: from.uniforms.holes, ink: from.uniforms.ink },
      vertexShader: `attribute vec3 soft; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); p.xyz += normalize(normalMatrix * soft) * 1.1; p.z -= 1.0; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform vec3 ink; ${HOLE_GLSL} void main(){ if (holed()) discard; gl_FragColor = vec4(ink, 1.0); }`,
    })
  }
}
