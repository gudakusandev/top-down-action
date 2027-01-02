import * as THREE from 'three'
import { ORDER, STONES, leafSpots, soil } from '../../garden.ts'
import { CastShadow, color } from '../../materials.ts'
import type { Palette } from '../look.ts'
import { SLANT } from './clay.ts'
import { tint } from './cut.ts'
import { lump } from './sculpt.ts'

/** 縁の幅と高さ、台の側面の見える厚み */
const RIM = { wide: 8, high: 5, side: 7 }

const HEAD = `
  const vec2 FALL = vec2(${SLANT.map((v) => v.toFixed(3)).join()});
  uniform float dim;
  float corner(float i, float j){ return (j + 0.55 * hash(vec2(i * 3.1 + 1.0, j))) * 0.8976; }
  // いちばん近い飛び石の、縁からの距離(中が負)と番号。edge には、いちばん近い辺の外向き
  vec2 slab(vec2 p, out vec2 edge){
    vec2 best = vec2(1e4, 0.0); bool inner = length(p) < R;
    for (int i = 0; i < ${STONES.length}; i++) {
      vec2 q = p - stone[i].xy; if (dot(q, q) > 8100.0 || (length(stone[i].xy) < R) != inner) continue;
      float c = cos(stoneRot[i]), s = sin(stoneRot[i]);
      q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y) / stone[i].zw;
      float e = -9.0, sum = 0.0; vec2 n = vec2(1.0, 0.0);
      for (int j = 0; j < 7; j++) {
        float a = corner(float(i), float(j)); vec2 m = vec2(cos(a), sin(a));
        float o = dot(q, m) - 0.93; sum += exp(o * 22.0); if (o > e) { e = o; n = m; }
      }
      float o = log(sum) / 22.0 * min(stone[i].z, stone[i].w);
      if (o < best.x) { best = vec2(o, float(i)); n = normalize(n / stone[i].zw); edge = vec2(c * n.x - s * n.y, s * n.x + c * n.y); }
    }
    return best;
  }
  // 斜めの面の色。face: 面の向きが影の倒れる向きにどれだけ沿うか(-1: 月の側 / 1: 反対側)
  int bevel(float face, int lit, int flat_, int dark){ return face < -0.3 ? lit : face < 0.3 ? flat_ : dark; }`

// 戦場は、浅い縁の付いた丸い盆。縁の外側の面取りは月の側が、内側の面取りは反対側が光るので、どこにいても光の来る方が分かる
const BODY = `
  vec2 r = snap(p, 1.0);
  vec2 f = normalize(FALL);
  float side = dot(normalize(p), f);
  // 高さのある縁は、そのぶん画面の上へずれて見える
  float rim = length(r + vec2(0.0, ${(RIM.high * 0.7).toFixed(2)})) - R;
  if (rim >= 0.0 && rim < ${RIM.wide.toFixed(1)}) k = rim > 5.5 ? bevel(side, 7, 6, 4) : rim > 2.0 ? 6 : bevel(-side, 7, 6, 4);
  else if (rim < 0.0) {
    k = d > 0.0 ? 2 : 4;
    vec2 c = floor(r / 34.0);
    vec2 o = r - (c + 0.25 + 0.5 * vec2(hash(c + 3.0), hash(c + 17.0))) * 34.0;
    float size = 1.5 + 2.0 * hash(c + 31.0);
    if (hash(c) < 0.3) k += length(o) < size ? 1 : length(o - FALL * 2.0) < size ? -2 : 0;
    if (length(r - FALL * ${RIM.high.toFixed(1)}) > R) k = 2;
  } else {
    k = d + noise(snap(p, 2.0) / 30.0) * 70.0 > 190.0 ? 1 : 2;
    float wide = R + ${RIM.wide.toFixed(1)};
    if (length(r - FALL * 15.0) < wide) k = 0;
    if (length(r - vec2(0.0, ${RIM.side.toFixed(1)})) < wide) k = side < -0.2 ? 2 : 1;
  }
  // 飛び石。角張った厚板。盆の縁で切れて、外へはみ出さない。戦場の中では、間合いの細い線と競わないように面取りの光を弱める
  vec2 edge; vec2 s = slab(r, edge);
  vec2 other; vec2 under = slab(r - FALL * 8.0, other);
  if (s.x >= 0.0 && under.x < 0.0 && (rim < 0.0 || rim > 8.0)) k = max(0, k - (k > 3 ? 2 : 1));
  if (s.x < 0.0 && (rim < 0.0 || rim > 8.0)) k = s.x < -3.0 ? 5 : rim < 0.0 ? bevel(dot(edge, f), 6, 5, 4) : bevel(dot(edge, f), 7, 6, 4);
  if (dim > 0.5) k = d < 9.0 ? max(1, k - (k > 3 ? 2 : 1)) : max(0, k - 2);`

/**
 * 地面と、庭の物が落とす影。影は色を混ぜず、地面をもう1回、暗い番号で描いて作る。
 * 影の中でも背景8色だけで済み、飛び石や縁の形が残る。戦場の中の影は外より淡くして、穴に見えないようにする。
 */
export function ground(p: Palette, R: number, cast: THREE.BufferGeometry): THREE.Mesh[] {
  const lit = soil(p, R, BODY, { dim: { value: 0 } }, HEAD)
  // 影になる所に印だけを付ける。体の影と同じ印なので、使い終わったら消す
  const mark = new THREE.Mesh(cast, new CastShadow(color(p.ground[0]), 1, SLANT))
  Object.assign(mark.material, { transparent: false, colorWrite: false, depthTest: false })
  mark.renderOrder = ORDER.soil + 1
  const dark = soil(p, R, BODY, { dim: { value: 1 } }, HEAD)
  Object.assign(dark.material, { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.ZeroStencilOp })
  dark.renderOrder = ORDER.soil + 2
  return [lit, mark, dark]
}

/** 地面に貼りつく落ち葉。両端がとがり、真ん中の折れ目で明るい側と暗い側に分かれる。戦いのじゃまにならないよう、端の方にだけ置く */
export function fallen(R: number): THREE.BufferGeometry {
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
        shade.push(...(k * Math.cos(a) - 0.4 * Math.sin(a) > 0 ? [1, 1] : [0, 0]))
        if (i < 5) { const o = from + i * 2; index.push(...(k > 0 ? [o, o + 1, o + 2, o + 1, o + 3, o + 2] : [o, o + 2, o + 1, o + 1, o + 2, o + 3])) }
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
    g.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
    g.setIndex(index)
    return tint(g.rotateY(a).translate(x, 0, z), 5)
  }))
}
