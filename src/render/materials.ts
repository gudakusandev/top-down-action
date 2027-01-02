import * as THREE from 'three'
import { LIGHT_GLSL, LIGHTS } from './lights.ts'

// 色はデータの値をそのまま画面に出す(自動の色変換は切る)
THREE.ColorManagement.enabled = false

export const color = (hex: string): THREE.Color => new THREE.Color(hex)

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
        }
        // 体を薄くする間引き。体と輪郭線で同じ画素を抜き、抜けた所に線の色が出ないようにする。0.25 で4画素に1つ
        bool thinned(float fade){
          vec2 i = floor(gl_FragCoord.xy), a = mod(i, 2.0), b = mod(floor(i / 2.0), 2.0);
          return fade > ((2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y) * 4.0 + 2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y + 0.5) / 16.0;
        }`

/** 体に使う材質の約束。気力、被弾の光り、回避中の透けを同じように受け取る */
export interface Skin extends THREE.Material {
  /** 5色のうち使う3色を、0〜2で明るい側へずらす */
  level(n: number): void
  /** c へ amount だけ寄せる。被弾の光りと、大技の赤い点滅 */
  tint(c: THREE.Color, amount: number): void
  /** 0〜1。画素の間引き */
  fade: number
}

/** 輪郭線に使う形。元の形の点をそのまま使い、2回重ねて描けるようにする */
export function soften(g: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  if (!g.getAttribute('soft')) smooth(g)
  const out = new THREE.InstancedBufferGeometry()
  out.setIndex(g.index)
  for (const k of ['position', 'soft']) out.setAttribute(k, g.getAttribute(k))
  out.instanceCount = 1
  return out
}

/** 角のある形でも輪郭線が割れないように、同じ場所の面の向きをならして持たせる */
function smooth(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position')
  const n = g.getAttribute('normal')
  const at = new Map<number, THREE.Vector3[]>()
  const lists: THREE.Vector3[][] = []
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    // 場所を100分の1の細かさで数え、3つの数を1つの鍵にまとめる(±655 まで重ならない)
    const key = ((Math.round(p.getX(i) * 100) + 65536) * 131072 + Math.round(p.getY(i) * 100) + 65536) * 131072 + Math.round(p.getZ(i) * 100) + 65536
    let list = at.get(key)
    if (!list) at.set(key, list = [])
    lists.push(list)
    v.fromBufferAttribute(n, i)
    if (!list.some((o) => o.dot(v) > 0.99)) list.push(v.clone())
  }
  const out = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    v.set(0, 0, 0)
    for (const o of lists[i]) v.add(o)
    v.normalize().toArray(out, i * 3)
  }
  g.setAttribute('soft', new THREE.BufferAttribute(out, 3))
}

/** 地面に落ちる影。灯りから外へ、形を押しつぶして描く。重なっても濃くならない。max は、高さ1あたりのずれの上限。
 * rooted: いくつもの物を1つにまとめた形。物ごとの置き場所を root に持たせ、物ごとに影の向きを決める */
export class CastShadow extends THREE.ShaderMaterial {
  constructor(c: THREE.Color, opacity: number, max: number, rooted = false) {
    super({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.GreaterStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
      uniforms: {
        col: { value: c.clone() }, opacity: { value: opacity },
        most: { value: max }, ...LIGHTS.uniforms,
      },
      vertexShader: `uniform float most; ${rooted ? 'attribute vec2 root;' : ''} ${LIGHT_GLSL}
        void main(){
          vec4 lamp = mixed(${rooted ? 'root' : 'modelMatrix[3].xz'});
          vec4 w = modelMatrix * vec4(position, 1.0);
          // 火から遠いほど、影は長く倒れる。高さ26(中型の頭)より上の影は詰める。高く上げた手の影が体から離れると、地面の穴に見える
          float h = max(w.y, 0.0);
          vec2 away = w.xz - lamp.xz; float far = length(away);
          w.xz += away / max(far, 1.0) * min(far / lamp.y, most) * (min(h, 26.0) + max(h - 26.0, 0.0) * 0.3);
          w.y = 0.0;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `uniform vec3 col; uniform float opacity; void main(){ gl_FragColor = vec4(col, opacity); }`,
    })
  }
}

/**
 * 裏面を少し膨らませて描く輪郭線。1単位 = 1画素。形は soften を通しておく。
 * 2つ目に描く分は縁。描くのは、狙われている時、大技中、打たれた時だけ。暗い縁を線の外に置き、色の線を、同じ色の足元の輪から離す。
 * 大技の間だけは、敵味方の色の縁を線の内に置く。線が危険色になっても、だれの体かが分かる。
 */
export class Outline extends THREE.ShaderMaterial {
  constructor(holes: Holes, ink: THREE.Color) {
    super({
      side: THREE.BackSide,
      uniforms: { holes: { value: holes.list }, col: { value: new THREE.Color() }, width: { value: 1.2 }, ink: { value: ink }, side: { value: new THREE.Color() }, inside: { value: false }, fade: { value: 0 } },
      vertexShader: `uniform float width; uniform bool inside; uniform vec3 col; uniform vec3 ink; uniform vec3 side; attribute vec3 soft; varying vec3 vC;
        void main(){
          bool rim = gl_InstanceID == 1;
          vC = rim ? (inside ? side : ink) : col;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          p.xyz += normalize(normalMatrix * soft) * (!rim ? width : inside ? 1.2 : width + 1.4);
          // 同じ画素にある地面の奥行き。縁は地面のすぐ上に置き、体にも線にも重ねず、地面の印だけを隠す
          vec3 up = viewMatrix[1].xyz, o = viewMatrix[3].xyz;
          float ground = o.z - dot(up.xy, p.xy - o.xy) / up.z;
          p.z = !rim ? max(p.z - 5.0, ground + 0.6) : inside ? max(p.z - 4.0, ground + 0.9) : ground + 0.3;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `varying vec3 vC; uniform float fade;
        ${HOLE_GLSL}
        void main(){ if (holed() || thinned(fade)) discard; gl_FragColor = vec4(vC, 1.0); }`,
    })
  }
  set(c: THREE.Color, width: number, inside: boolean): void {
    ;(this.uniforms.col.value as THREE.Color).copy(c)
    this.uniforms.width.value = width
    this.uniforms.inside.value = inside
  }
}

export const overlay = (c: THREE.Color | string, opacity = 1, through = false): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ color: c, opacity, transparent: true, depthWrite: false, depthTest: !through, side: THREE.DoubleSide, forceSinglePass: true })

/** 型抜きの番号。0: 地面 / 1: 影 / 2以上: 体(番号は体ごと)と足元 */
export const FOOT = 255
/** 足元の輪の下地。ほかの線が通らない所にする */
export const footing = <T extends THREE.Material>(m: T): T =>
  Object.assign(m, { stencilWrite: true, stencilRef: FOOT, stencilZPass: THREE.ReplaceStencilOp })
/** 足元を避けて描く。射程の線が輪の中を横切り、気力と混ざらないようにする */
export const around = <T extends THREE.Material>(m: T): T =>
  Object.assign(m, { stencilWrite: true, stencilRef: 2, stencilFunc: THREE.GreaterStencilFunc })

export const lineMat = (c: THREE.Color | string, opacity = 1): THREE.LineBasicMaterial =>
  new THREE.LineBasicMaterial({ color: c, opacity, transparent: true, depthWrite: false })
