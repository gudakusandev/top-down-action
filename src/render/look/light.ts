import * as THREE from 'three'
import { LIGHT_GLSL, LIGHTS } from '../lights.ts'
import { color, HOLE_GLSL, type Holes, type Skin } from '../materials.ts'
import type { ShadowStyle } from './look.ts'

/** 影の倒れ方と濃さ。体と道具で同じにする */
export const SHADE: ShadowStyle = { max: 1.8, cast: 0.62, contact: 0.5 }

/** 体の材質。陰影を3段に区切る。画素ごとに火への向きを求めるので、同じ体でも居る場所で明るい面が変わる */
export class LampSkin extends THREE.ShaderMaterial implements Skin {
  private ramp: THREE.Color[]
  constructor(ramp: readonly string[], holes: Holes) {
    super({
      uniforms: {
        ...LIGHTS.uniforms, holes: { value: holes.list },
        cols: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
        tint: { value: new THREE.Color() }, tintAmount: { value: 0 }, fade: { value: 0 },
      },
      vertexShader: `varying vec3 vN; varying vec3 vW; varying vec4 vL; ${LIGHT_GLSL}
        void main(){
          // 灯りは部品ごとに決める。1つの部品の途中で、照らされる向きが変わらないように
          vL = mixed(modelMatrix[3].xz);
          vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
          vN = (vec4(normalMatrix * normal, 0.0) * viewMatrix).xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `uniform vec3 cols[3]; uniform vec3 tint; uniform float tintAmount; uniform float fade; varying vec3 vN; varying vec3 vW; varying vec4 vL;
        ${LIGHT_GLSL} ${HOLE_GLSL}
        void main(){
          if (holed()) discard;
          if (thinned(fade)) discard;
          vec3 n = normalize(vN);
          vec3 l = vL.xyz - vW;
          float far = length(l.xz);
          float g = vL.w;
          // 遠いほど光は真横から来るが、そのままだと上から見える面が全部暗くなるので、少し持ち上げる
          l.y = max(l.y, far * 0.5); l.z += far * 0.22;
          l = normalize(l);
          // 体の向こうから照らされる所でも、カメラを向いた面は暗い段に落とさない。顔と種の色が地面に沈むため
          const vec3 EYE = vec3(0.0, 0.819, 0.574);
          l += EYE * max(0.0, 0.42 - dot(l, EYE));
          float d = dot(n, normalize(l));
          int k = d > mix(0.84, 0.5, g) ? 2 : d > mix(0.22, -0.04, g) ? 1 : 0;
          // 月明かり。暗い側の縁が地面に沈まないようにする
          if (k == 0 && dot(n, EYE) < 0.5 && dot(n, MOON) > 0.3) k = 1;
          vec3 col = k == 2 ? cols[2] : k == 1 ? cols[1] : cols[0];
          // 白い光りや赤い点滅の中でも、暗い側には種の色を残す。1色に塗りつぶすと、型も向きも分からなくなる
          gl_FragColor = vec4(mix(col, tint, tintAmount * (k == 2 ? 1.0 : k == 1 ? 0.76 : 0.5)), 1.0);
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
