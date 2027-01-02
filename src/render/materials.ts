import * as THREE from 'three'
import colors from '../../data/colors.json' with { type: 'json' }

// 色はデータの値をそのまま画面に出す(自動の色変換は切る)
THREE.ColorManagement.enabled = false

export const COLORS = colors
export const color = (hex: string): THREE.Color => new THREE.Color(hex)

/** 光の向き(カメラから見た向き)。左上の手前から当てる */
const LIGHT = new THREE.Vector3(-0.5, 0.72, 0.48).normalize()

export type Ramp = readonly string[]

const HOLES = 4
/** 透かす場所 [画素x, 画素y, 半径]。大きい体の後ろに隠れた相手を見せる */
export class Holes {
  list = Array.from({ length: HOLES }, () => new THREE.Vector3())
  private n = 0
  clear(): void { this.n = 0; for (const h of this.list) h.z = 0 }
  add(x: number, y: number, r: number): void { if (this.n < HOLES) this.list[this.n++].set(x, y, r) }
}
// 中ほどは1画素おきより粗く抜き、縁へ向かって閉じる
const HOLE_GLSL = `uniform vec3 holes[${HOLES}];
        bool holed(){
          vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
          for (int i = 0; i < ${HOLES}; i++) {
            float d = distance(gl_FragCoord.xy, holes[i].xy);
            if (d < holes[i].z * 0.78 && c.x + c.y > 0.5) return true;
            if (d < holes[i].z && mod(c.x + c.y, 2.0) > 0.5) return true;
          }
          return false;
        }`

/** 陰影を3段に区切る材質。5色のうち使う3色を、level(0〜2)で明るい側へずらす */
export class Toon extends THREE.ShaderMaterial {
  private ramp: THREE.Color[]
  constructor(ramp: Ramp, holes: Holes) {
    super({
      uniforms: {
        holes: { value: holes.list },
        cols: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
        light: { value: LIGHT },
        tint: { value: new THREE.Color() },
        tintAmount: { value: 0 },
        fade: { value: 0 },
      },
      vertexShader: `varying vec3 vN;
        void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      // fade は画素の間引き。半透明にせず、粗い絵のまま薄くする
      fragmentShader: `uniform vec3 cols[3]; uniform vec3 light; uniform vec3 tint; uniform float tintAmount; uniform float fade; varying vec3 vN;
        ${HOLE_GLSL}
        void main(){
          if (holed()) discard;
          vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
          float th = (c.x + c.y * 2.0 - 2.0 * c.x * c.y * 1.0) * 0.25 + 0.125;
          if (fade > th) discard;
          float d = dot(normalize(vN), light);
          vec3 col = d > 0.58 ? cols[2] : d > 0.02 ? cols[1] : cols[0];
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
  set fade(v: number) { this.uniforms.fade.value = v }
}

/** 裏面を少し膨らませて描く輪郭線。1単位 = 1画素 */
export class Outline extends THREE.ShaderMaterial {
  constructor(holes: Holes) {
    super({
      side: THREE.BackSide,
      uniforms: { holes: { value: holes.list }, col: { value: new THREE.Color() }, width: { value: 1.2 } },
      vertexShader: `uniform float width;
        void main(){
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          p.xyz += normalize(normalMatrix * normal) * width;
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

/** 仮の地面。まだらな土と、戦場の外の暗がり */
export function groundMaterial(radius: number): THREE.ShaderMaterial {
  const g = colors.ground.map(color)
  return new THREE.ShaderMaterial({
    depthWrite: false,
    uniforms: { g: { value: g }, r: { value: radius } },
    vertexShader: `varying vec2 vP; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; uniform vec3 g[8]; uniform float r; varying vec2 vP;
      float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 c = floor(vP / vec2(2.0, 2.4)) * vec2(2.0, 2.4) + 500.0;
        float n = noise(c / 46.0) * 0.65 + noise(c / 13.0) * 0.35;
        float speck = hash(c);
        int k = n > 0.56 ? 4 : n > 0.4 ? 3 : 2;
        if (speck > 0.985) k += 1;
        float d = length(vP) - r;
        if (d > -2.0 && d < 2.0) k = 5;
        else if (d >= 2.0) k = d + speck * 26.0 > 44.0 ? 0 : 1;
        vec3 col = g[0];
        for (int i = 1; i < 8; i++) if (i == k) col = g[i];
        gl_FragColor = vec4(col, 1.0);
      }`,
  })
}
