import * as THREE from 'three'

/** 灯籠など、置かれた灯りの数の上限。最後の1つは、火種が連れて歩く灯り */
export const POSTS = 4
const LAMPS = POSTS + 1
/** 石灯籠の火が届く広さ。距離の2乗がこれと同じ所で、明るさが半分になる */
export const WIDE = 31000
/** 石灯籠の火の、地面からの高さ */
export const FLAME_Y = 92

/** 場にある灯り。地面、庭、体、影のすべてで、この同じ灯りを使う */
class Lights {
  /** xyz: 火の場所 / w: いまの強さ。0 なら灯っていない */
  readonly lamps = { value: Array.from({ length: LAMPS }, () => new THREE.Vector4(0, FLAME_Y, 0, 0)) }
  readonly wide = { value: Array<number>(LAMPS).fill(WIDE) }

  get uniforms(): Record<string, THREE.IUniform> { return { lamps: this.lamps, wide: this.wide } }
  /** 灯りを全部消す。場所を作り直すときに呼ぶ */
  clear(): void { for (const l of this.lamps.value) l.w = 0; this.wide.value.fill(WIDE) }
  get carried(): THREE.Vector4 { return this.lamps.value[POSTS] }
  set carry(wide: number) { this.wide.value[POSTS] = wide }

  /** その場所をいちばん照らす灯りのほうへの向き。GLSL の mixed と同じ混ぜ方 */
  toward(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 0)
    this.lamps.value.forEach((l, i) => {
      const g = l.w / (1 + ((l.x - x) ** 2 + (l.z - z) ** 2) / this.wide.value[i])
      const k = g ** 6
      out.x += (l.x - x) * k
      out.z += (l.z - z) * k
    })
    return out.lengthSq() > 0 ? out.normalize() : out
  }
}
export const LIGHTS = new Lights()

/** 火の明るさ。地面、庭、体で同じ減り方にして、1つの光に見せる */
export const LIGHT_GLSL = `
  #define LAMPS ${LAMPS}
  #define POSTS ${POSTS}
  uniform vec4 lamps[LAMPS]; uniform float wide[LAMPS];
  // 月は右の奥の低い空。灯りと反対側の縁だけを、弱く起こす
  const vec3 MOON = vec3(0.56, 0.58, -0.59);
  // light で選んだ灯り。post は、灯籠など置かれた灯りなら 1
  vec4 flame = vec4(0.0); float span = ${WIDE.toFixed(1)}; float post = 1.0;
  // 1: 火の真下 / 0: 届かない。r は地面での距離
  float glow(float r){ return flame.w / (1.0 + r * r / span); }
  // その場所をいちばん明るく照らす灯りを選ぶ
  void light(vec2 p){
    float most = -1.0;
    for (int i = 0; i < LAMPS; i++) {
      vec2 o = lamps[i].xz - p; float g = lamps[i].w / (1.0 + dot(o, o) / wide[i]);
      if (g > most) { most = g; flame = lamps[i]; span = wide[i]; post = i < POSTS ? 1.0 : 0.0; }
    }
  }
  // 近くの灯りを、届く明るさで重みをつけて1つにまとめた灯り。xyz: 場所 / w: 届いた明るさ。
  // 体や影の向きに使う。1つを選ぶと、境目をまたいだ時に向きが急に変わる
  vec4 mixed(vec2 p){
    vec3 at = vec3(0.0); float sum = 1e-20, most = 0.0;
    for (int i = 0; i < LAMPS; i++) {
      vec2 o = lamps[i].xz - p; float g = lamps[i].w / (1.0 + dot(o, o) / wide[i]), k = g * g * g; k *= k;
      at += lamps[i].xyz * k; sum += k; most = max(most, g);
    }
    return vec4(at / sum, most);
  }`
