import * as THREE from 'three'

// 色はデータの値をそのまま画面に出す(自動の色変換は切る)
THREE.ColorManagement.enabled = false

export const color = (hex: string): THREE.Color => new THREE.Color(hex)

/** 光の向き(カメラから見た向き)。左上の手前から当てる */
export const LIGHT = new THREE.Vector3(-0.5, 0.72, 0.48).normalize()

/** 画面の縦1画素が、地面の奥行きでいくつか。カメラの角度55度で決まる */
export const ROW = 1 / Math.sin((55 * Math.PI) / 180)

const HOLES = 4
/** 透かす場所 [画素x, 画素y, 半径]。大きい体の後ろに隠れた相手を見せる */
export class Holes {
  list = Array.from({ length: HOLES }, () => new THREE.Vector3())
  private n = 0
  clear(): void { this.n = 0; for (const h of this.list) h.z = 0 }
  add(x: number, y: number, r: number): void { if (this.n < HOLES) this.list[this.n++].set(x, y, r) }
}
// 中ほどは1画素おきより粗く抜き、縁へ向かって閉じる
export const HOLE_GLSL = `uniform vec3 holes[${HOLES}];
        bool holed(){
          vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
          for (int i = 0; i < ${HOLES}; i++) {
            float d = distance(gl_FragCoord.xy, holes[i].xy);
            if (d < holes[i].z * 0.78 && c.x + c.y > 0.5) return true;
            if (d < holes[i].z && mod(c.x + c.y, 2.0) > 0.5) return true;
          }
          return false;
        }`

/** 体に使う材質の約束。どの画風の材質も、気力、被弾の光り、回避中の透けを同じように受け取る */
export interface Skin extends THREE.Material {
  /** 5色のうち使う3色を、0〜2で明るい側へずらす */
  level(n: number): void
  /** c へ amount だけ寄せる。被弾の光りと、大技の赤い点滅 */
  tint(c: THREE.Color, amount: number): void
  /** 0〜1。画素の間引き */
  fade: number
}

/** 陰影を3段に区切る材質。steps は、明るい段と中の段の境目 */
export class Toon extends THREE.ShaderMaterial implements Skin {
  private ramp: THREE.Color[]
  constructor(ramp: readonly string[], holes: Holes, light = LIGHT, steps: [number, number] = [0.58, 0.02]) {
    super({
      uniforms: {
        holes: { value: holes.list },
        cols: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
        light: { value: light },
        steps: { value: new THREE.Vector2(...steps) },
        tint: { value: new THREE.Color() },
        tintAmount: { value: 0 },
        fade: { value: 0 },
      },
      vertexShader: `varying vec3 vN;
        void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      // fade は画素の間引き。半透明にせず、粗い絵のまま薄くする
      fragmentShader: `uniform vec3 cols[3]; uniform vec3 light; uniform vec2 steps; uniform vec3 tint; uniform float tintAmount; uniform float fade; varying vec3 vN;
        ${HOLE_GLSL}
        void main(){
          if (holed()) discard;
          vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
          float th = (c.x + c.y * 2.0 - 2.0 * c.x * c.y * 1.0) * 0.25 + 0.125;
          if (fade > th) discard;
          float d = dot(normalize(vN), light);
          vec3 col = d > steps.x ? cols[2] : d > steps.y ? cols[1] : cols[0];
          gl_FragColor = vec4(mix(col, tint, tintAmount), 1.0);
        }`,
    })
    this.ramp = ramp.map(color)
    this.level(2)
  }
  level(n: number): void {
    const c = this.uniforms.cols.value as THREE.Color[]
    for (let i = 0; i < 3; i++) c[i].copy(this.ramp[n + i])
  }
  tint(c: THREE.Color, amount: number): void {
    ;(this.uniforms.tint.value as THREE.Color).copy(c)
    this.uniforms.tintAmount.value = amount
  }
  get fade(): number { return this.uniforms.fade.value as number }
  set fade(v: number) { this.uniforms.fade.value = v }
}

/** 角のある形でも輪郭線が割れないように、同じ場所の面の向きをならして持たせる */
export function soften(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (g.getAttribute('soft')) return g
  const p = g.getAttribute('position')
  const n = g.getAttribute('normal')
  const at = new Map<string, THREE.Vector3[]>()
  const keys: string[] = []
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((c) => Math.round(c * 100)).join()
    keys.push(key)
    v.fromBufferAttribute(n, i)
    const list = at.get(key) ?? []
    if (!list.some((o) => o.dot(v) > 0.99)) list.push(v.clone())
    at.set(key, list)
  }
  const out = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    v.set(0, 0, 0)
    for (const o of at.get(keys[i])!) v.add(o)
    v.normalize().toArray(out, i * 3)
  }
  g.setAttribute('soft', new THREE.BufferAttribute(out, 3))
  return g
}

/** 影の倒れ方。[x, z]: どこでも同じ向き(月)。高さ1あたりのずれ / lamp: 火の場所から外へ倒れる。max は高さ1あたりのずれの上限 */
export type Slant = [number, number] | { lamp: THREE.Vector3; max: number }

/** 地面に落ちる影。形を光の向きに押しつぶして描く。重なっても濃くならない */
export class CastShadow extends THREE.ShaderMaterial {
  constructor(c: THREE.Color, opacity: number, slant: Slant) {
    super({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
      uniforms: {
        col: { value: c.clone() }, opacity: { value: opacity },
        slant: { value: Array.isArray(slant) ? new THREE.Vector2(...slant) : new THREE.Vector2() },
        lamp: { value: Array.isArray(slant) ? new THREE.Vector4(0, 0, 0, 0) : new THREE.Vector4(...slant.lamp.toArray(), slant.max) },
      },
      vertexShader: `uniform vec2 slant; uniform vec4 lamp;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vec2 s = slant;
          // 火から遠いほど、影は長く倒れる
          if (lamp.w > 0.0) { vec2 away = w.xz - lamp.xz; float far = length(away); s = away / max(far, 1.0) * min(far / lamp.y, lamp.w); }
          w.xz += s * max(w.y, 0.0);
          w.y = 0.0;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `uniform vec3 col; uniform float opacity; void main(){ gl_FragColor = vec4(col, opacity); }`,
    })
  }
}

/** 裏面を少し膨らませて描く輪郭線。1単位 = 1画素。形は soften を通しておく */
export class Outline extends THREE.ShaderMaterial {
  constructor(holes: Holes) {
    super({
      side: THREE.BackSide,
      uniforms: { holes: { value: holes.list }, col: { value: new THREE.Color() }, width: { value: 1.2 } },
      vertexShader: `uniform float width; attribute vec3 soft;
        void main(){
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          p.xyz += normalize(normalMatrix * soft) * width;
          p.z -= 5.0;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `uniform vec3 col;
        ${HOLE_GLSL}
        void main(){ if (holed()) discard; gl_FragColor = vec4(col, 1.0); }`,
    })
  }
  set(c: THREE.Color, width: number): void {
    ;(this.uniforms.col.value as THREE.Color).copy(c)
    this.uniforms.width.value = width
  }
}

export const overlay = (c: THREE.Color | string, opacity = 1, through = false): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ color: c, opacity, transparent: true, depthWrite: false, depthTest: !through, side: THREE.DoubleSide })

export const lineMat = (c: THREE.Color | string, opacity = 1): THREE.LineBasicMaterial =>
  new THREE.LineBasicMaterial({ color: c, opacity, transparent: true, depthWrite: false })
