import * as THREE from 'three'
import { HOLE_GLSL, type Holes, type Skin, color } from '../../materials.ts'

/** 月影の倒れ方。高さ1あたり、右手前へこれだけずれる */
export const SLANT: [number, number] = [0.8, 0.5]

/** 月の向き(カメラから見た向き)。影と食い違わないよう、倒れ方から求める */
export const MOON = ((): THREE.Vector3 => {
  const p = (55 * Math.PI) / 180
  const [x, y, z] = [-SLANT[0], 1, -SLANT[1]]
  return new THREE.Vector3(x, y * Math.cos(p) - z * Math.sin(p), y * Math.sin(p) + z * Math.cos(p)).normalize()
})()

/** 体の粘土。3段の陰に、くぼみだけもう1段暗い色を足す */
export class Clay extends THREE.ShaderMaterial implements Skin {
  private ramp: THREE.Color[]
  constructor(ramp: readonly string[], holes: Holes) {
    super({
      uniforms: {
        holes: { value: holes.list },
        cols: { value: Array.from({ length: 4 }, () => new THREE.Color()) },
        light: { value: MOON },
        tint: { value: new THREE.Color() },
        tintAmount: { value: 0 },
        fade: { value: 0 },
      },
      vertexShader: `attribute float shade; varying vec3 vN; varying float vS;
        void main(){ vN = normalize(normalMatrix * normal); vS = shade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 cols[4]; uniform vec3 light; uniform vec3 tint; uniform float tintAmount; uniform float fade; varying vec3 vN; varying float vS;
        ${HOLE_GLSL}
        void main(){
          if (holed()) discard;
          vec2 c = mod(floor(gl_FragCoord.xy), 2.0);
          if (fade > (c.x + c.y * 2.0 - 2.0 * c.x * c.y) * 0.25 + 0.125) discard;
          float d = dot(normalize(vN), light) - vS * 0.55;
          vec3 col = d > 0.42 ? cols[3] : d > -0.12 ? cols[2] : d > -0.62 ? cols[1] : cols[0];
          gl_FragColor = vec4(mix(col, tint, tintAmount), 1.0);
        }`,
    })
    this.ramp = ramp.map(color)
    this.level(2)
  }
  level(n: number): void {
    const c = this.uniforms.cols.value as THREE.Color[]
    for (let i = 0; i < 4; i++) c[i].copy(this.ramp[Math.max(0, n + i - 1)])
  }
  tint(c: THREE.Color, amount: number): void {
    ;(this.uniforms.tint.value as THREE.Color).copy(c)
    this.uniforms.tintAmount.value = amount
  }
  get fade(): number { return this.uniforms.fade.value as number }
  set fade(v: number) { this.uniforms.fade.value = v }
}
