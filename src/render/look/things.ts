import * as THREE from 'three'
import type things from '../../../data/things.json'
import { clamp } from '../../sim/math.ts'
import type { ThingSpec } from '../../sim/types.ts'
import type { Kit } from '../figure.ts'
import { CastShadow, Outline } from '../materials.ts'
import type { Palette } from './look.ts'
import { type V3, onlyRim } from './parts.ts'
import { aim, ball, blade, merge, place, prism, rock } from './shapes.ts'

// 場に残る物の形。通れない物は立てて、後ろを隠す。通れる物は低く敷いて、体も地面の印も隠さない

export type ThingKind = keyof typeof things

/** 物の今の様子。時間は秒 */
export interface Mood {
  time: number
  /** 置かれてからの長さ */
  age: number
  /** 狙う向き */
  aim: number
  /** 0〜1。次に撃つまでの溜め。撃たない間は0 */
  charge: number
  /** 1から0へ。撃った反動 */
  kick: number
  /** 0〜1。使い終わって、しおれた */
  worn: number
  /** 0〜1。中で足を取られた相手が、動いている */
  stir: number
}

/** parts: 壊れた時に、1つずつ飛び散る部品 / low: 体や印に踏まれる、低い物 */
export interface ThingFigure { parts: THREE.Object3D[]; low?: boolean; pose(q: Mood): void }

/** 体の色と飾りの色。どちらも4種の5色から取る。欠片の色も同じ */
const TONES: Record<ThingKind, (p: Palette['species']) => [string[], string[]]> = {
  rock: (p) => [p.stone, p.stone],
  thorns: (p) => [p.grass, p.stone],
  bush: (p) => [p.grass, p.grass],
  vine: (p) => [p.grass, p.grass],
  flower: (p) => [p.moon, p.grass],
  decoy: (p) => [p.moon, p.moon],
}
export const tonesOf = (p: Palette, kind: string): [string[], string[]] => TONES[kind as ThingKind](p.species)

/** main: 体の色。暗い順の5色 */
interface Draft { k: Kit; spec: ThingSpec; main: string[]; text: string }
const TAU = Math.PI * 2
const around = (n: number, turn = 0): number[] => Array.from({ length: n }, (_, i) => turn + (i / n) * TAU)
/** 葉。対戦の途中で作るので、体の葉より粗くして、作る時間を縮める */
const leaf = (long: number, wide: number, thick: number, bend = 0, belly = 0.4): THREE.BufferGeometry => blade(long, wide, thick, bend, belly, 5)
/** 0から1へ、少し行き過ぎて戻る */
const spring = (t: number): number => { const q = clamp(t, 0, 1) - 1; return 1 + 2.7 * q ** 3 + 1.7 * q ** 2 }

/** 岩。空から落ちてきて、地面にめりこむ。面を大きく取り、平らな飛び石と違って見える高さを出す */
function rockFigure({ k, spec }: Draft): ThingFigure {
  k.main.level(0)
  k.sub.level(1)
  // 大きい2つの合わせ目が、割れそうなひびに見える。壊れると、ここから分かれる
  const lumps: [V3, V3, THREE.Material][] = [
    [[-5, 7, -3], [16, 14, 16.5], k.sub], [[11, 4, -2], [11.5, 10, 13], k.sub],
    [[3, 1, 12], [10, 7, 8], k.main], [[-14, 1, 8], [6, 5, 6], k.main],
  ]
  const parts = lumps.map(([at, size, mat], i) => {
    const j = k.joint(at)
    k.add(place(rock(1, 3 + i * 5, 0, 0.1), [0, 0, 0], [0.2, i * 1.3, 0.1], size), mat, [0, 0, 0], { parent: j })
    return j
  })
  const fit = spec.radius / 22
  return {
    parts,
    pose({ age }) {
      const land = age - 0.07
      const flat = land < 0 ? -0.15 : 0.22 * Math.exp(-land * 16) * Math.cos(land * 38)
      k.root.position.y = Math.max(0, -land / 0.07) * 70
      k.root.scale.set(1 + flat * 0.4, 1 - flat, 1 + flat * 0.4).multiplyScalar(fit)
    },
  }
}

/** いばら。からんだつるの列から、白いとげが突き出す。とげの先だけを明るくして、触れない物に見せる */
function thornsFigure({ k, spec }: Draft): ThingFigure {
  const [r, h] = [spec.radius, spec.halfLength ?? 0]
  k.main.level(0)
  k.sub.level(2)
  const n = Math.max(2, Math.round((h * 2) / 13))
  const step = (h * 2) / n
  const parts = Array.from({ length: n }, (_, i) => {
    const d = i % 2 ? 1 : -1
    const j = k.joint([-h + (i + 0.5) * step, 0, 0])
    const arch = new THREE.CatmullRomCurve3([[-step * 0.95, -1, 3 * d], [-step * 0.4, 6, 1.5 * d], [step * 0.2, 7.5, -1.5 * d], [step * 0.95, -1, -3.5 * d]].map((v) => new THREE.Vector3(...v)))
    k.add(merge([new THREE.TubeGeometry(arch, 6, 2.6, 5), place(leaf(8, 5.5, 2, -1), [0, 5, -2 * d], [0, d * 1.9, 0.1])]), k.main, [0, 0, 0], { parent: j })
    // 見る側へまっすぐ向いたとげは点につぶれるので、上か横へ寝かせる
    const spike = (long: number, wide: number, at: V3, dir: V3): THREE.BufferGeometry => aim(prism(0, wide, long, 5).rotateZ(-Math.PI / 2).translate(long / 2, 0, 0), at, dir)
    k.add(merge([
      spike(18, 3.3, [-step * 0.15, 3, 0], [0.3 * d, 1, 0]), spike(12, 3, [step * 0.35, 3, -d], [-0.35 * d, 1, -0.2]),
      spike(7, 2.6, [step * 0.1, 3, 0.5 * d], [0.5, 0.25, d]),
    ]), k.sub, [0, 0, 0], { parent: j })
    return j
  })
  return {
    parts,
    // 真ん中から両端へ、順に突き出る
    pose({ age, time }) {
      parts.forEach((j, i) => {
        const far = Math.abs(j.position.x) / Math.max(1, h)
        const up = spring((age - far * 0.09) / 0.16)
        j.scale.set(0.6 + 0.4 * up, Math.max(0.05, up), (0.6 + 0.4 * up) * (r / 7))
        j.rotation.z = Math.sin(time * 1.7 + i) * 0.03
      })
    },
  }
}

/** 奥の葉から順に並べる。低い物は深さを書かないので、後に描いた葉が上に重なる */
const byDepth = (list: [V3, THREE.BufferGeometry][]): THREE.BufferGeometry => merge(list.sort((a, b) => a[0][2] - b[0][2]).map(([at, g]) => g.translate(...at)))

/** 茂み。丸い葉を重ねた、柔らかい固まり。とがらせない */
function bushFigure({ k, spec, main }: Draft): ThingFigure {
  k.main.level(0)
  const top = k.skin(main)
  top.level(1)
  const tuft = (a: number, far: number, y: number, long: number, wide: number, up: number): [V3, THREE.BufferGeometry] =>
    [[Math.cos(a) * far, y, Math.sin(a) * far], leaf(long, wide, 5, -2, 0.58).rotateZ(up).rotateY(-a)]
  const skirt = k.joint()
  const crown = k.joint()
  k.add(byDepth(around(10).map((a, i) => tuft(a, 6, 3, 14 - (i % 2) * 2, 11, 0.15))), k.main, [0, 0, 0], { parent: skirt })
  k.add(byDepth([...around(6, 0.4).map((a) => tuft(a, 2.5, 8, 11, 9, 0.35)), [[0, 7, 0], ball(7, 8, 6).scale(1, 0.75, 1)]]), top, [0, 0, 0], { parent: crown })
  const fit = spec.radius / 20
  return {
    low: true,
    parts: [skirt, crown],
    pose({ age, time, stir }) {
      k.root.scale.setScalar(fit * spring(age / 0.18))
      crown.position.x = Math.sin(time * 1.9) * 0.7 + Math.sin(time * 34) * 1.3 * stir
      crown.rotation.y = Math.sin(time * 1.3) * 0.05 + Math.sin(time * 27) * 0.1 * stir
    },
  }
}

/** つる。地面をはう渦巻き。間から地面が見えるので、茂みと違って平らだと分かる */
function vineFigure({ k, spec }: Draft): ThingFigure {
  k.main.level(0)
  k.sub.level(1)
  const coil = (a: number, i: number): THREE.BufferGeometry => {
    const size = [1, 0.84, 1.04, 0.9, 1.08][i % 5]
    const pts = Array.from({ length: 14 }, (_, n) => {
      // 外へ伸びてから、先で丸く巻く
      const t = n / 13
      const c = Math.max(0, t - 0.45) * 9.5
      const far = size * (Math.min(t, 0.45) * 27 + Math.sin(c) * 4.5)
      const turn = a + Math.min(t, 0.45) * 0.9 + ((1 - Math.cos(c)) * 4.5) / 13
      return new THREE.Vector3(Math.cos(turn) * far, 1.5, Math.sin(turn) * far)
    })
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 1.5, 4)
  }
  k.add(merge(around(5).map(coil)), k.main, [0, 0, 0], { cast: false })
  const leaves = around(5, 0.25).flatMap((a): [V3, THREE.BufferGeometry][] => [
    [[Math.cos(a) * 8, 3, Math.sin(a) * 8], leaf(9, 6, 2).rotateY(-a - 0.9)],
    [[Math.cos(a + 0.5) * 13, 3, Math.sin(a + 0.5) * 13], leaf(7, 5, 2).rotateY(-a + 0.6)],
  ])
  k.add(byDepth(leaves), k.sub, [0, 0, 0], { cast: false })
  const fit = spec.radius / 20
  return {
    low: true,
    parts: [k.root],
    pose({ age, time, stir }) {
      const out = 0.25 + 0.75 * spring(age / 0.2)
      k.root.scale.set(fit * out, fit, fit * out)
      k.root.rotation.y = (1 - Math.min(1, age / 0.2)) * 1.2 + Math.sin(time * 22) * 0.07 * stir
    },
  }
}

/** 花。狙う相手へ首を向け、溜めるほど開く。開ききると撃つ。撃ち終わると、しおれる */
function flowerFigure({ k, spec, text }: Draft): ThingFigure {
  k.sub.level(0)
  k.add(merge([...around(4, 0.6).map((a) => place(leaf(10, 6.5, 2, 1), [0, 1.5, 0], [0, -a, 0.15])), place(prism(1.6, 2, 10, 6), [0, 5, 0])]), k.sub, [0, 0, 0])
  const head = k.joint([0, 10, 0])
  head.rotation.order = 'YXZ'
  const cup = k.joint([0, 0, 0], head)
  k.add(merge(around(6).map((a) => place(leaf(11, 8, 2, 4, 0.62), [0, 0, 0], [0, -a, 0.12]))), k.main, [0, 0, 0], { parent: cup })
  const core = k.add(ball(3.6, 10, 8), k.skin(Array<string>(5).fill(text)), [0, 3.5, 0], { parent: head, line: false, cast: false })
  const fit = spec.radius / 9
  return {
    parts: [head],
    pose({ age, time, aim: way, charge, kick, worn }) {
      k.root.scale.setScalar(fit * Math.max(0.05, spring(age / 0.3)))
      head.rotation.set(0, -way, -0.55 + kick * 0.6 - worn * 1.1)
      head.position.y = 10 - worn * 5
      const open = 0.42 + charge * 0.58 + kick * 0.25
      cup.scale.set(open, 1.5 - open * 0.5, open)
      core.scale.setScalar(Math.max(0.01, charge * (1 + Math.sin(time * 30) * 0.1 * charge)))
      k.main.level(charge > 0.45 ? 2 : worn > 0.5 ? 0 : 1)
    },
  }
}

/** おとり。宙に浮いてまたたく、火の形の光。目も手もないので、体とは見間違えない */
function decoyFigure({ k, spec, main, text }: Draft): ThingFigure {
  const flame = (wide: number, high: number): THREE.BufferGeometry => new THREE.LatheGeometry([[0, 0], [0.75, 0.1], [1, 0.3], [0.75, 0.55], [0.3, 0.8], [0, 1]].map(([x, y]) => new THREE.Vector2(x * wide, y * high)), 12)
  const glow = k.skin(Array<string>(5).fill(main[3]))
  const wisp = k.joint([0, 6, 0])
  k.add(flame(6.5, 24), glow, [0, 0, 0], { parent: wisp, cast: false })
  // 芯は、見る側へずらして、外の火の手前に出す
  k.add(flame(3.6, 13), k.skin(Array<string>(5).fill(text)), [0, 7, 5], { parent: wisp, line: false, cast: false })
  const fit = spec.radius / 7
  return {
    parts: [wisp],
    pose({ age, time }) {
      const beat = Math.sin(time * 21)
      k.root.scale.setScalar(fit * Math.max(0.05, spring(age / 0.1)))
      wisp.position.y = 6 + Math.sin(time * 6) * 1.2
      wisp.scale.set(1 - beat * 0.1, 1 + beat * 0.14, 1 - beat * 0.1)
      wisp.rotation.z = Math.sin(time * 13) * 0.14
    },
  }
}

const BUILD: Record<ThingKind, (d: Draft) => ThingFigure> = { rock: rockFigure, thorns: thornsFigure, bush: bushFigure, vine: vineFigure, flower: flowerFigure, decoy: decoyFigure }

export function lampThing(p: Palette, kind: string, spec: ThingSpec, k: Kit): ThingFigure {
  const f = BUILD[kind as ThingKind]({ k, spec, main: tonesOf(p, kind)[0], text: p.text })
  if (f.low) lay(k.root)
  else onlyRim(k.root)
  return f
}

/**
 * 低い物を、地面の絵のすぐ上に敷く。深さを書かず、体や道具より先に描く。
 * 上に立つ体の足元の輪、通っている射程の線、危険色を隠さないため
 */
function lay(root: THREE.Object3D): void {
  let n = 0
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const m = o.material as THREE.Material
    m.depthWrite = false
    if (m instanceof CastShadow) {
      // 透明の組に入れると葉の上にも落ちるので、不透明の組のまま混ぜる
      Object.assign(m, { transparent: false, blending: THREE.CustomBlending })
      o.renderOrder = -4.1
      return
    }
    o.renderOrder = m instanceof Outline ? -4 : -3.9 + n++ * 0.01
    // 自分の影の印を消し、ほかの体の影が葉の上にも落ちるようにする
    Object.assign(m, { stencilWrite: true, stencilRef: 0, stencilZPass: THREE.ReplaceStencilOp })
  })
}
