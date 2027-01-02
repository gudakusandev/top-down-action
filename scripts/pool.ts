// 自動対戦を、手の空いたスレッドに順に配る。scripts/autobattle.ts から使う
import { availableParallelism } from 'node:os'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import type { GameData } from '../src/sim/types.ts'
import { loadData } from '../src/sim/data.ts'
import { type Jam, type Result, type Team, run, runSwarm } from '../src/sim/run.ts'
import { teamBattle } from '../src/sim/teams.ts'

/** --set=forms.iwakura.stats.hp=200,moves.swat.power=10 のように、ファイルを書き換えずに値を試す */
const PATCH = process.argv.find((v) => v.startsWith('--set='))?.slice(6) ?? ''

/** データを読み、--set の値を上書きする */
export function patchedData(patch = PATCH): GameData {
  const data = loadData()
  for (const one of patch.split(',').filter(Boolean)) {
    const [path, value] = one.split('=')
    const keys = path.split('.')
    const last = keys.pop()!
    // 道をたどるだけなので、型は付けない
    const at = keys.reduce((o: any, k) => o?.[k], data)
    if (at?.[last] === undefined) throw new Error(`--set: ${path} がありません`)
    at[last] = JSON.parse(value)
  }
  return data
}

/** swarm のときは b が全員同時に出る */
export interface Job { a: Team; b: Team; n: number; seed?: number; swarm?: boolean }
export interface Scene extends Jam { seed: number }
export interface Tally {
  n: number
  win: number
  lose: number
  draw: number
  sec: number
  idle: number
  /** 削った割合の平均。編成では合計コストで重みを付ける */
  dealt: number
  taken: number
  dmg: Record<string, number>
  // 群れのときだけ
  scenes: Scene[]
  tight: number
  attackers: number
  bigs: number
  friendly: number
  multi: number
}

/** その側の、失った体力の割合。控えは満タンとして数える */
function lost(data: GameData, r: Result, team: number): number {
  const b = r.battle
  let all = 0
  let left = 0
  for (const u of b.units) if (u.team === team) { const f = b.form(u); all += f.cost; left += (f.cost * u.hp) / f.stats.hp }
  for (const id of b.reserves[team]) { all += data.forms[id].cost; left += data.forms[id].cost }
  return 1 - left / all
}

function work(data: GameData, j: Job): Tally {
  const t: Tally = { n: j.n, win: 0, lose: 0, draw: 0, sec: 0, idle: 0, dealt: 0, taken: 0, dmg: {}, scenes: [], tight: 0, attackers: 0, bigs: 0, friendly: 0, multi: 0 }
  for (let i = 0; i < j.n; i++) {
    const seed = (j.seed ?? 0) + i
    // 左右を入れ替えて、置き場所の差を消す。群れは左右で形が違うので、そのまま
    const swap = !j.swarm && i % 2 === 1
    let r: Result
    if (j.swarm) {
      const s = runSwarm(data, j.a, j.b, seed)
      for (const v of s.jams) t.scenes.push({ ...v, seed })
      t.tight += s.tight / j.n
      t.attackers = Math.max(t.attackers, s.attackers)
      t.bigs = Math.max(t.bigs, s.bigs)
      t.friendly += s.friendly / j.n
      t.multi += s.multi / j.n
      r = s
    } else {
      const [p, q] = swap ? [j.b, j.a] : [j.a, j.b]
      r = run(data, teamBattle(data, p.team, q.team), [p.ai, q.ai], seed)
    }
    const me = swap ? 1 : 0
    if (r.winner === null) t.draw++
    else if (r.winner === me) t.win++
    else t.lose++
    t.sec += r.ticks / 60 / j.n
    t.idle += r.idleShare / j.n
    t.dealt += lost(data, r, 1 - me) / j.n
    t.taken += lost(data, r, me) / j.n
    for (const [k, v] of Object.entries(r.damageByMove)) t.dmg[k] = (t.dmg[k] ?? 0) + v / j.n
  }
  return t
}

// 別のスクリプトの働き手から読み込まれたときは、何もしない
if (!isMainThread && workerData?.file === import.meta.filename) {
  const data = patchedData(workerData.patch as string)
  serve((job: Job) => work(data, job))
}

/** 働き手の側。頼まれた仕事を1つずつ片づけて返す */
export function serve<J, T>(run: (job: J) => T): void {
  parentPort!.on('message', ({ i, job }: { i: number; job: J }) => parentPort!.postMessage({ i, t: run(job) }))
}

/** file を働き手として立ち上げ、仕事を手の空いた順に配る。頼んだ順に返す */
export async function spread<J, T>(file: string, jobs: J[]): Promise<T[]> {
  const out: T[] = []
  let next = 0
  const lane = (): Promise<void> => new Promise((done, fail) => {
    const w = new Worker(file, { argv: process.argv.slice(2), workerData: { file, patch: PATCH } })
    const give = (): void => {
      if (next >= jobs.length) { void w.terminate(); done(); return }
      const i = next++
      w.postMessage({ i, job: jobs[i] })
    }
    w.on('message', ({ i, t }: { i: number; t: T }) => { out[i] = t; give() })
    w.on('error', fail)
    give()
  })
  await Promise.all(Array.from({ length: Math.min(jobs.length, availableParallelism()) }, lane))
  return out
}

/** 全部の対戦を済ませて、頼んだ順に返す */
export const battles = (jobs: Job[]): Promise<Tally[]> => spread<Job, Tally>(import.meta.filename, jobs)
