// 地域の手応えを、表示なしで測る。野生の居る場所の地形のまま、人の代役に挑ませる。
// 使い方: npm run region -- [1組あたりの回数] [--only=場所 / 群れ / 調整] [--who=rookie,learner,player] [--level=場所:強さ,…] [--team=場所:型+型,…] [--set=パス=値,…]
// 場所: 単体の野生13か所のうち、1体で挑む所。全部の型で挑む
// 群れ: 編成で挑む所。上限いっぱいの編成を全部試す
// 調整: 付け替えと配分で、元の型よりどれだけ強くなれるか(約10分)。配分: 配分だけを見る(約2分)
import { isMainThread, workerData } from 'node:worker_threads'
import { BOTS } from '../src/sim/bots.ts'
import { checkData } from '../src/sim/data.ts'
import { Field, fresh } from '../src/sim/field.ts'
import { loadRegion } from '../src/sim/region.ts'
import { STATS, type Stat, type Swap, derive, fairShift, loadGrowth, noShift, wrongSwaps } from '../src/sim/roster.ts'
import { run } from '../src/sim/run.ts'
import { Crew } from '../src/sim/squad.ts'
import { Ai } from '../src/sim/ai.ts'
import { fullTeams, teamBattle } from '../src/sim/teams.ts'
import { type Band, BANDS, type Input, type Kind, NO_INPUT } from '../src/sim/types.ts'
import { patchedData, serve, spread } from './pool.ts'

interface Meet { do: 'meet'; spot: string; team: string[]; who: string; n: number }
interface Build { do: 'build'; form: string; swaps: Swap[]; shift: Record<Stat, number>; foes: string[]; ai: string; n: number }
type Job = Meet | Build
interface Out { win: number; draw: number; sec: number; out: number; stuck: number; hp: number }

const data = patchedData(isMainThread ? undefined : (workerData.patch as string))
const growth = loadGrowth()
const region = loadRegion()
// ファイルを書き換えずに、場所の強さや顔ぶれを試す
const option = (key: string): string[][] => (process.argv.find((v) => v.startsWith(`--${key}=`))?.split('=')[1] ?? '').split(',').filter(Boolean).map((v) => v.split(':'))
for (const [id, level] of option('level')) region.spots.find((s) => s.id === id)!.level = level as never
for (const [id, team] of option('team')) region.spots.find((s) => s.id === id)!.team = team.split('+').map((form) => ({ form }))
const touched = [...option('level'), ...option('team')].map(([id]) => id)

/** その場所で、編成 team が who の腕前で挑む */
function meet(j: Meet): Out {
  const o: Out = { win: 0, draw: 0, sec: 0, out: 0, stuck: 0, hp: 0 }
  const spot = region.spots.find((s) => s.id === j.spot)!
  for (let seed = 0; seed < j.n; seed++) {
    const p = fresh(data, region)
    p.clock = seed * 977
    Object.assign(p.roster, { yomori: j.team.map((form, i) => ({ id: `y${i}`, form, name: '', swaps: [], shift: noShift(), fights: 0 })), party: j.team.map((_, i) => `y${i}`), lead: 'y0', next: 9 })
    const f = new Field(data, growth, region, p)
    // 挑む向きは毎回変える。地形のせいで立てない向きは、少しずつ回して探す
    for (let k = 0; k < 24; k++) {
      const a = ((seed * 7 + k) / 24) * Math.PI * 2
      const x = spot.x + Math.cos(a) * 110
      const z = spot.z + Math.sin(a) * 110
      if (f.ground.room(x, z) > f.form.radius + 2 && f.ground.clear(x, z, spot.x, spot.z, 3)) { p.x = x; p.z = z; break }
    }
    f.assemble()
    f.challenge(spot.id)
    while (!f.fight) f.step(NO_INPUT)
    const b = f.fight
    const crew = new Crew(0, (u) => BOTS[j.who]?.(f.data, seed * 2 + u.slot * 1_000_003) ?? new Ai(data.ai[j.who], seed * 2 + u.slot * 1_000_003))
    const inputs: Input[] = []
    const limit = data.rules.maxTicks * ((j.team.length + spot.team.length) / 2)
    let still = 0
    let px = 0
    while (!b.over && b.tick < limit) {
      crew.think(b, inputs)
      const mine = inputs[b.lead(0).id] ?? NO_INPUT
      const me = b.lead(0)
      // 動こうとしているのに、ほとんど進んでいない。地形に引っかかっている
      if (Math.hypot(mine.mx, mine.mz) > 0.5 && me.action.type === 'move' === false && Math.hypot(me.x - px, me.z - me.pz) < 0.05) still++
      px = me.x
      f.step(mine)
    }
    if (b.winner === 0) o.win++
    else if (b.winner === null) o.draw++
    o.sec += b.tick / 60 / j.n
    o.stuck += still / b.tick / j.n
    o.hp += b.lead(0).hp / b.lead(0).maxHp / j.n
  }
  return o
}

/** 調整した1体が、調整していない相手と戦う */
function build(j: Build): Out {
  const o: Out = { win: 0, draw: 0, sec: 0, out: 0, stuck: 0, hp: 0 }
  const own = { ...data, forms: { ...data.forms, own: derive(data, data.forms[j.form], j.swaps, j.shift) } }
  const n = j.n * j.foes.length
  for (const foe of j.foes) for (let seed = 0; seed < j.n; seed++) {
    const flip = seed % 2
    const r = run(own, teamBattle(own, [flip ? foe : 'own'], [flip ? 'own' : foe]), [j.ai, j.ai], seed)
    if (r.winner === flip) o.win += 1 / n
    else if (r.winner === null) o.win += 0.5 / n
    o.sec += r.ticks / 60 / n
  }
  return o
}

if (!isMainThread) serve((j: Job) => (j.do === 'meet' ? meet(j) : build(j)))
else await main()

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const N = Number(args.find((v) => /^\d+$/.test(v)) ?? 20)
  const only = args.find((v) => v.startsWith('--only='))?.slice(7)
  const WHO = (args.find((v) => v.startsWith('--who='))?.slice(6) ?? 'rookie,learner,player').split(',')
  const problems = checkData(data)
  if (problems.length) throw new Error(problems.join('\n'))
  const pick = args.find((v) => v.startsWith('--forms='))?.slice(8).split(',')
  const FORMS = Object.keys(data.forms)
  const name = (id: string): string => data.forms[id].name
  const pct = (v: number): string => `${Math.round(v * 100)}%`
  const head = (title: string, ...cols: string[]): void => console.log(`\n### ${title}\n\n| ${cols.join(' | ')} |\n|${'---|'.repeat(cols.length)}`)
  const jobs = <J extends Job>(list: J[]): Promise<Out[]> => spread<Job, Out>(import.meta.filename, list)

  if (!only || only === '場所') {
    const spots = region.spots.filter((s) => s.team.length === 1 && (!touched.length || touched.includes(s.id)))
    for (const who of WHO) {
      const list = spots.flatMap((s) => FORMS.map((f): Meet => ({ do: 'meet', spot: s.id, team: [f], who, n: N })))
      const res = await jobs(list)
      head(`単体の野生に、1体で挑む(${who})。勝率`, '場所', '相手', '強さ', ...FORMS.map((f) => name(f).slice(0, 3)), '5割以上の型', '秒', '時間切れ', '止まる')
      spots.forEach((s, i) => {
        const row = res.slice(i * FORMS.length, (i + 1) * FORMS.length)
        const mean = (g: (o: Out) => number): number => row.reduce((v, o) => v + g(o), 0) / row.length
        console.log(`| ${s.id} | ${name(s.team[0].form)}${data.forms[s.team[0].form].cost} | ${s.level} | ${row.map((o) => pct(o.win / N)).join(' | ')} | ${row.filter((o) => o.win / N >= 0.5).length} | ${mean((o) => o.sec).toFixed(0)} | ${pct(mean((o) => o.draw / N))} | ${pct(mean((o) => o.stuck))} |`)
      })
    }
  }

  if (!only || only === '群れ') {
    const packs = region.spots.filter((s) => s.team.length > 1 && (!touched.length || touched.includes(s.id)))
    const teams = fullTeams(data, growth.limit).filter((t) => t.length > 1)
    for (const who of WHO) {
      const res = await jobs(packs.flatMap((s) => teams.map((team): Meet => ({ do: 'meet', spot: s.id, team, who, n: N }))))
      head(`群れに、上限${growth.limit}の編成${teams.length}通りで挑む(${who})`, '場所', '相手', '平均', '5割以上の編成', 'よく勝つ編成', '勝てない編成', '秒', '時間切れ')
      packs.forEach((s, i) => {
        const row = res.slice(i * teams.length, (i + 1) * teams.length).map((o, k) => ({ o, team: teams[k] })).sort((a, b) => b.o.win - a.o.win)
        const mean = (g: (o: Out) => number): number => row.reduce((v, r) => v + g(r.o), 0) / row.length
        const show = (r: { o: Out; team: string[] }): string => `${r.team.map(name).join('→')} ${pct(r.o.win / N)}`
        console.log(`| ${s.id} | ${s.team.map((m) => name(m.form)).join('+')} ${s.level} | ${pct(mean((o) => o.win / N))} | ${row.filter((r) => r.o.win / N >= 0.5).length} | ${row.slice(0, 4).map(show).join('、')} | ${row.slice(-3).map(show).join('、')} | ${mean((o) => o.sec).toFixed(0)} | ${pct(mean((o) => o.draw / N))} |`)
      })
    }
  }

  if (!only || only === '調整' || only === '配分') await builds()

  /** まず1枠ずつ付け替え、よかったものどうしを組み合わせ、配分も足す。全部の組み合わせは多すぎるので、良い方から順にたどる */
  async function builds(): Promise<void> {
    const ai = 'strong'
    const MINE = pick ?? FORMS
    const known: [Band, Kind, string][] = []
    for (const f of Object.values(data.forms)) for (const band of BANDS) for (const kind of ['normal', 'big'] as Kind[]) {
      const m = f.moves[band][kind]
      if (m && !data.moves[m].unique && !known.some(([b, , id]) => b === band && id === m)) known.push([band, kind, m])
    }
    for (const s of region.spots) for (const m of s.team) for (const w of m.swaps ?? []) if (!known.some(([b, , id]) => b === w.band && id === w.move)) known.push([w.band, w.kind, w.move])
    const shifts = STATS.flatMap((up) => STATS.filter((down) => down !== up).map((down) => ({ ...noShift(), [up]: growth.shift.max, [down]: -growth.shift.max }))).filter((s) => fairShift(growth, s))
    const say = (b: { swaps: Swap[]; shift: Record<Stat, number> }): string => [...b.swaps.map((s) => `${{ near: '近', mid: '中', far: '遠' }[s.band]}${data.moves[s.move].name}`), ...STATS.filter((k) => b.shift[k]).map((k) => `${{ hp: '体力', speed: '速さ', power: '威力', regen: '回復' }[k]}${b.shift[k] > 0 ? '+' : ''}${b.shift[k]}`)].join('・')
    type Plan = { form: string; swaps: Swap[]; shift: Record<Stat, number> }
    const rate = async (plans: Plan[], n: number, seeds = ai): Promise<number[]> => (await jobs(plans.map((p): Build => ({ do: 'build', ...p, foes: FORMS.filter((f) => f !== p.form), ai: seeds, n })))).map((o) => o.win)
    const base = await rate(MINE.map((form) => ({ form, swaps: [], shift: noShift() })), N * 2)
    const one = MINE.flatMap((form) => known.map(([band, kind, move]): Plan => ({ form, swaps: [{ band, kind, move }], shift: noShift() })).filter((p) => !wrongSwaps(data, growth, data.forms[form], p.swaps)))
    const r1 = only === '配分' ? [] : await rate(one, N)
    const sh = MINE.flatMap((form) => shifts.map((shift): Plan => ({ form, swaps: [], shift })))
    const r2 = await rate(sh, N)
    head('配分だけを変えた伸び(全部の型の平均と、いちばん伸びた型)', '配分', '平均', 'いちばん')
    shifts.map((shift, k) => ({ shift, gain: MINE.map((form, i) => ({ form, v: r2[i * shifts.length + k] - base[i] })).sort((a, b) => b.v - a.v) }))
      .map((o) => ({ ...o, mean: o.gain.reduce((v, g) => v + g.v, 0) / MINE.length })).sort((a, b) => b.mean - a.mean)
      .forEach((o) => console.log(`| ${say({ swaps: [], shift: o.shift })} | ${Math.round(o.mean * 100)} | ${name(o.gain[0].form)} ${Math.round(o.gain[0].v * 100)} |`))
    if (only === '配分') return
    const top = (list: Plan[], r: number[], form: string, n: number): Plan[] => list.map((p, i) => ({ p, v: r[i] })).filter((o) => o.p.form === form).sort((a, b) => b.v - a.v).slice(0, n).map((o) => o.p)
    const mix = MINE.flatMap((form) => {
      const s = top(one, r1, form, 6)
      const two = s.flatMap((a, i) => s.slice(i + 1).map((b) => [...a.swaps, ...b.swaps])).filter((w) => !wrongSwaps(data, growth, data.forms[form], w))
      return [...two, ...s.slice(0, 3).map((a) => a.swaps)].flatMap((swaps) => [noShift(), ...top(sh, r2, form, 2).map((p) => p.shift)].map((shift): Plan => ({ form, swaps, shift })))
    })
    const r3 = await rate(mix, N)
    // 良かった物だけ、別の種で測り直す。たまたま良かった分を引く
    const last = MINE.flatMap((form) => top([...one, ...sh, ...mix], [...r1, ...r2, ...r3], form, 4))
    const sure = await rate(last, N * 4)
    const soft = await rate(last, N * 2, 'standard')
    const base2 = await rate(MINE.map((form) => ({ form, swaps: [], shift: noShift() })), N * 2, 'standard')
    head(`調整でどれだけ強くなるか(手強い同士、1対1の平均勝率)。調べた組み合わせ ${one.length + sh.length + mix.length}`, '型', 'コスト', '元', 'いちばん強い調整', '勝率', '伸び', 'ふつう同士での伸び', '負け越す相手')
    const bests = MINE.map((form) => last.map((p, k) => ({ p, v: sure[k], w: soft[k] })).filter((o) => o.p.form === form).sort((a, b) => b.v - a.v)[0])
    // 何にでも勝つようになっていないか。相手ごとに分けて、負け越す相手を数える
    const each = await jobs(bests.flatMap(({ p }) => FORMS.filter((f) => f !== p.form).map((foe): Build => ({ do: 'build', ...p, foes: [foe], ai, n: N * 4 }))))
    MINE.forEach((form, i) => {
      const b = bests[i]
      const loses = FORMS.filter((f) => f !== form).map((f, k) => ({ f, v: each[i * (FORMS.length - 1) + k].win })).filter((o) => o.v < 0.5).sort((a, c) => a.v - c.v)
      console.log(`| ${name(form)} | ${data.forms[form].cost} | ${pct(base[i])} | ${say(b.p)} | ${pct(b.v)} | ${Math.round((b.v - base[i]) * 100)} | ${Math.round((b.w - base2[i]) * 100)} | ${loses.length} ${loses.slice(0, 3).map((o) => `${name(o.f)}${pct(o.v)}`).join('、')} |`)
    })
    head('1枠の付け替えで、よく伸びるもの(上から20)', '型', '付け替え', '伸び')
    one.map((p, i) => ({ p, v: r1[i] - base[MINE.indexOf(p.form)] })).sort((a, b) => b.v - a.v).slice(0, 20).forEach((o) => console.log(`| ${name(o.p.form)} | ${say(o.p)} | ${Math.round(o.v * 100)} |`))
  }
}
