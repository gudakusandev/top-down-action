// 相手を見ない連打のうち、どれだけ勝てるものがあるかを探す。
// 使い方: npm run hunt -- [1組あたりの秒数] [--ai=standard] [--pairs=kachiage:kachiage,mochizuki:shigeri]
// 組は「連打する型:相手の型」。型は data/forms.json の名前
// 押す順番・速さ・歩く向き・押し始める距離をでたらめに作り、勝てたものを少しずつ変えて伸ばし、上位を新しい500回で測り直す
import { spawn } from 'node:child_process'
import { loadData } from '../src/sim/data.ts'
import { makeRng } from '../src/sim/math.ts'
import { runDuel } from '../src/sim/run.ts'
import { BOTS, Tapper } from '../src/sim/bots.ts'

const args = process.argv.slice(2)
const option = (k: string): string | undefined => args.find((v) => v.startsWith(`--${k}=`))?.split('=')[1]
const seconds = Number(args.find((v) => /^\d+$/.test(v)) ?? 200)
const ai = option('ai') ?? 'standard'
const pair = option('pair')
/** 大きさと得意な距離が偏らない6つの型の、同じ型どうし。型の相性が混ざらず、連打そのものの強さが出る */
const PAIRS = ['iwakura', 'ochizuki', 'shigeri', 'mochizuki', 'kachiage', 'tsurubane'].map((id) => `${id}:${id}`)

interface Style { keys: string; hz: number; angle: number; from?: number }
interface Trial { s: Style; w: number; n: number }

function hunt(pair: string): void {
  const data = loadData()
  const [mine, theirs] = pair.split(':')
  for (const id of [mine, theirs]) if (!data.forms[id]) throw new Error(`型 ${id} がない。組は --pairs=iwakura:ochizuki のように書く`)
  const rng = makeRng([...pair].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_003, 0))
  const among = (a: string): string => a[Math.floor(rng() * a.length)]
  let seed = 1_000_000
  const run = (t: Trial, n: number): Trial => {
    BOTS.hunt = (_, s) => new Tapper(s, t.s)
    const me = { form: mine, ai: 'hunt' }
    const foe = { form: theirs, ai }
    for (let i = 0; i < n; i++, seed++) {
      const r = i % 2 ? runDuel(data, foe, me, seed) : runDuel(data, me, foe, seed)
      if (r.winner === i % 2) t.w++
    }
    t.n += n
    return t
  }
  // 回数が少ないうちの高い勝率を、割り引いて比べる
  const score = (t: Trial): number => (t.w + 10) / (t.n + 40)
  const known = new Set<string>()
  const fresh = (s: Style): boolean => {
    const id = JSON.stringify(s)
    return !/^_*$/.test(s.keys) && !known.has(id) && !!known.add(id)
  }
  const invent = (): Style => {
    const slow = rng() < 0.6
    let keys = among('NBD*?A')
    for (let i = Math.floor(rng() * 7); i > 0; i--) keys += among(slow ? 'NNNNDD___BA' : 'NNNBBDD__?*A')
    const s: Style = { keys, hz: Math.round((slow ? 1.5 + rng() * 4 : 1 + rng() * 9) * 10) / 10, angle: Math.round(rng() * (rng() < 0.4 ? 9 : 36)) * 5 }
    if (rng() < 0.15) s.from = 50 + Math.floor(rng() * 12) * 5
    return s
  }
  const change = (base: Style): Style => {
    const s = { ...base }
    for (let t = rng() < 0.5 ? 1 : 2; t > 0; t--) {
      const r = rng()
      const i = Math.floor(rng() * s.keys.length)
      if (r < 0.2) s.keys = s.keys.slice(0, i) + among('NNBDA__?*') + s.keys.slice(i + 1)
      else if (r < 0.3 && s.keys.length < 7) s.keys = s.keys.slice(0, i) + among('NNBDA__?*') + s.keys.slice(i)
      else if (r < 0.4 && s.keys.length > 1) s.keys = s.keys.slice(0, i) + s.keys.slice(i + 1)
      else if (r < 0.7) s.hz = Math.min(10, Math.max(1, Math.round(s.hz * Math.exp((rng() - 0.5) * 0.6) * 10) / 10))
      else if (r < 0.95 || s.from === undefined) s.angle = Math.min(180, Math.max(0, s.angle + Math.round((rng() - 0.5) * 14) * 5))
      else s.from = Math.max(40, s.from + Math.round((rng() - 0.5) * 8) * 5)
    }
    return s
  }
  // 前に見つかった、よく勝てる打ち方からも始める
  const pool = ([['N', 7, 0], ['N', 7, 175], ['NND', 4, 5], ['NN_D', 3.3, 0], ['NN__DN', 5, 0], ['N_D', 3.3, 5], ['__DN', 4.4, 0], ['DNNN_B', 6.4, 10], ['A', 9.3, 155], ['A__NNN', 4.3, 80], ['BNDDNNN', 4.9, 0]] as const)
    .map(([keys, hz, angle]) => run({ s: { keys, hz, angle }, w: 0, n: 0 }, 120))
  let tried = pool.length
  const half = performance.now() + seconds * 450
  while (performance.now() < half) {
    const s = invent()
    if (!fresh(s)) continue
    tried++
    const t = run({ s, w: 0, n: 0 }, 10)
    if (t.w < 2 || run(t, 20).w < 8) continue
    pool.push(run(t, 60))
  }
  const end = performance.now() + seconds * 550
  while (performance.now() < end) {
    pool.sort((a, b) => score(b) - score(a))
    pool.length = Math.min(pool.length, 28)
    const s = change(pool[Math.floor(rng() ** 2 * pool.length)].s)
    if (!fresh(s)) continue
    tried++
    const t: Trial = { s, w: 0, n: 0 }
    for (const n of [40, 80, 160]) if (score(run(t, n)) < score(pool[Math.min(13, pool.length - 1)])) break
    pool.push(t)
  }
  pool.sort((a, b) => score(b) - score(a))
  const top = pool.slice(0, 12).map((t) => run({ s: t.s, w: 0, n: 0 }, 500)).sort((a, b) => b.w - a.w).slice(0, 5)
  console.log([`\n### ${data.forms[mine].name}(連打) → ${data.forms[theirs].name}(${ai})  ${tried}通り`, ...top.map(({ s, w }) => `- ${Math.round(w / 5)}% ${s.keys} 1秒に${s.hz}回 ${s.angle}度${s.from ? ` 距離${s.from}から` : ''}`)].join('\n'))
}

if (pair) hunt(pair)
else for (const p of option('pairs')?.split(',') ?? PAIRS) spawn(process.execPath, [import.meta.filename, String(seconds), `--ai=${ai}`, `--pair=${p}`], { stdio: 'inherit' })
