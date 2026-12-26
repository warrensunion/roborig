import { useEffect, useMemo, useRef, useState } from 'react'
import { nameOf } from '../cad/import/mount.ts'
import { instanceOf, isEmpty } from '../app/build/robot.ts'
import { pinName } from '../app/build/wires.ts'
import type { Build } from '../app/build/useBuild.ts'
import { TASKS } from '../app/examples.ts'
import type { Session, State } from '../app/session.ts'
import type { StageScene } from '../app/stage/scene.ts'
import { compare, openPins, putAllBack, putBack, type Compared, type Mark } from './compare.ts'
import { canMake } from './job.ts'
import { becomes } from './say.ts'
import { MAKE, NEAR, type Choice, type Finding, type Question } from './settle.ts'
import { planFor, type Spec } from './spec.ts'
import { Pick } from './Start.tsx'

const SECTIONS: [Finding['kind'], string][] = [['stand', 'Which way it faces'], ['part', 'Parts'], ['place', 'Where things go'], ['wire', 'Wiring'], ['test', 'Test'], ['lost', 'Not used']]
type Shown = 'fine' | 'check' | 'ask' | 'waits' | 'out' | 'changed'
const SAID: Record<Shown, string> = { fine: 'On the robot', check: 'Worth checking', ask: 'Needs an answer', waits: 'Waiting', out: 'Left out', changed: 'Not as written' }
const SIGN: Record<Shown, string> = { fine: '✓', check: '!', ask: '?', waits: '…', out: '–', changed: '≠' }
type Filter = 'all' | 'ask' | 'check' | 'changed'

const wording = (f: Finding) => `${f.text} ${f.note}`
/** A line nothing on the robot came from, for now. */
const unused = (f: Finding) => f.state === 'check' && f.kind !== 'stand' && !f.wire && !f.instances.length && !f.task
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

interface Props {
  session: Session; state: State; spec: Spec; build: Build; scene: StageScene | null; busy: boolean
  onAnswer: (key: string, value: string, piece: number | null, name: string) => void
  onFiles: (files: File[]) => void; onAnother: () => void; onSentences: (file: string) => void; onProblem: (what: string | null) => void; onSketch: () => void
}

export function Lines({ session, state, spec, build, scene, busy, onAnswer, onFiles, onAnother, onSentences, onProblem, onSketch }: Props) {
  const { robot, library, task } = state
  const [filter, setFilter] = useState<Filter | null>(null)
  const { draft, plan } = useMemo(() => planFor(spec.sources, library, TASKS, spec.answers), [spec, library])
  const { marks, extra } = useMemo((): Compared => {
    try {
      return compare(plan, robot, library)
    } catch {
      return { marks: new Map(), extra: { parts: [], wires: [] } }
    }
  }, [plan, robot, library])
  const agreed = useMemo(() => new Set(spec.agreed), [spec.agreed])
  const shownAs = (f: Finding): Shown => {
    if (f.state === 'ask' || f.state === 'waits' || f.state === 'out') return f.state
    if ((marks.get(f.row) ?? 'there') !== 'there') return 'changed'
    if (f.state !== 'check') return 'fine'
    return !agreed.has(wording(f)) ? 'check' : unused(f) ? 'out' : 'fine'
  }
  const lines = plan.findings.map((f) => ({ f, as: shownAs(f), mark: marks.get(f.row) ?? 'there' as Mark }))
  const how = (as: Shown) => lines.filter((l) => l.as === as).length
  const [asks, checks, changed, waits, out] = [how('ask'), how('check'), how('changed'), how('waits'), how('out')]
  const gaps = useMemo(() => openPins(plan, robot, library), [plan, robot, library]).filter((g) => !agreed.has(g.pin))
  const need = asks + gaps.length
  // Questions first. Once they're answered, everything.
  const showing = filter && (filter === 'all' || (filter === 'ask' ? need : how(filter))) ? filter : need ? 'ask' : 'all'
  const cad = spec.sources.find((s) => s.kind === 'cad')
  const pieceOf = (f: Finding) => {
    const row = draft.rows.find((r) => r.id === f.row)
    return row?.kind === 'part' ? { piece: row.piece, name: row.ref } : { piece: null, name: '' }
  }
  const pick = (f: Finding) => {
    if (f.wire && robot.wires.some((w) => w.from === f.wire!.from && w.to === f.wire!.to)) return build.tapWire(f.wire)
    const there = f.instances.find((i) => robot.parts[i])
    if (!there) return
    build.pick(there)
    scene?.lookAt(there)
  }
  const chosen = (f: Finding) => (build.wire ? !!f.wire && f.wire.from === build.wire.from && f.wire.to === build.wire.to : !!build.picked && f.kind !== 'wire' && f.instances.includes(build.picked))
  const restore = (f: Finding) => {
    try {
      onProblem(null)
      session.setRobot(putBack(robot, plan, f, library))
    } catch (e) {
      onProblem((e as Error).message)
    }
  }
  const sentences = lines.filter((l) => l.as === 'check' && unused(l.f) && l.f.text.split(/\s+/).length > 7)
  const writer = spec.sources.find((s) => s.kind === 'written' && sentences.some(({ f }) => s.draft.rows.some((r) => r.text === f.text)))
  // An answered question goes away, and the keyboard's place on the page would go with it.
  const top = useRef<HTMLDivElement>(null)
  const acted = useRef(false)
  useEffect(() => {
    if (acted.current && (!document.activeElement || document.activeElement === document.body)) top.current?.focus({ preventScroll: true })
    acted.current = false
  }, [spec, robot])
  const extras = extra.parts.length + extra.wires.length
  const list = new Intl.ListFormat('en')

  return (
    <div className="spec-whole" onClickCapture={() => (acted.current = true)} onChangeCapture={() => (acted.current = true)}>
      <header className="spec-head">
        <h2>{robot.name}</h2>
        <p>From {list.format(spec.sources.map((s) => s.file))}</p>
        <div className="builder-actions">
          <Pick onFiles={onFiles} busy={busy}>Add a file</Pick>
          <button type="button" onClick={onAnother}>Open another spec</button>
        </div>
      </header>

      <div className="spec-state" role="status" ref={top} tabIndex={-1}>
        <p><strong>{verdict({ asks, gaps: gaps.length, checks, unused: lines.filter((l) => l.as === 'check' && unused(l.f)).length, changed, out, extras, empty: isEmpty(robot) })}</strong>{waits > 0 && ` ${count(waits, 'line is', 'lines are')} waiting for ${asks === 1 ? 'that answer' : 'those answers'}.`}</p>
        <div className="spec-bar" aria-hidden="true">{lines.map(({ f, as }) => <i key={f.row} data-as={as} />)}</div>
      </div>

      {writer && sentences.length > 1 && <p className="spec-all">{sentences.length} lines are whole sentences, which RoboRig can’t read. <button type="button" className="link" onClick={() => onSentences(writer.file)}>Have Claude Code read them</button></p>}
      <div className="spec-filter" role="group" aria-label="Lines to show">
        {([['all', 'Every line', lines.length], ['ask', 'Needs you', need], ['check', 'To check', checks], ['changed', 'Not as written', changed]] as const).map(([id, title, n]) => (
          (id === 'all' || n > 0) && <button key={id} type="button" aria-pressed={showing === id} onClick={() => setFilter(id)}>{title} <span>{n}</span></button>
        ))}
      </div>

      {showing === 'check' && checks > 1 && <p className="spec-all">Look each one over, or <button type="button" className="link" onClick={() => session.setSpec({ ...spec, agreed: [...spec.agreed, ...lines.filter((l) => l.as === 'check').map((l) => wording(l.f))] })}>say they’re all right</button>.</p>}
      {showing === 'changed' && changed > 1 && <p className="spec-all">These aren’t on the robot the way your spec has them. <button type="button" className="link" onClick={() => session.setRobot(putAllBack(robot, plan, lines.filter((l) => l.as === 'changed').map((l) => l.f), library))}>Do them all as written</button></p>}
      {build.problem && <p className="import-error" role="alert">{build.problem}.</p>}
      {(showing !== 'ask' || asks > 0) && <div className="spec-columns" aria-hidden="true"><span>Your spec</span><span>On the robot</span></div>}
      {SECTIONS.map(([kind, title]) => {
        const rows = lines.filter(({ f, as }) => f.kind === kind && (showing === 'all' || as === showing))
        return rows.length > 0 && (
          <section key={kind} aria-label={title}>
            <h3>{title}</h3>
            <ul className="spec-lines">
              {rows.map(({ f, as, mark }) => (
                <Line key={f.row} f={f} as={as} chosen={chosen(f)} busy={busy} becomes={becomes(f, mark, robot, library, task)}
                  missing={mark === 'missing'} shapes={!!cad && canMake(cad.file)} answer={f.question ? spec.answers[f.question.key] ?? null : null}
                  onPick={() => pick(f)}
                  onAnswer={(value) => onAnswer(f.question!.key, value, pieceOf(f).piece, pieceOf(f).name)}
                  onAgree={() => session.setSpec({ ...spec, agreed: [...spec.agreed, wording(f)] })}
                  onRestore={() => restore(f)} />
              ))}
            </ul>
          </section>
        )
      })}

      {(showing === 'all' || showing === 'ask') && gaps.length > 0 && (
        <section aria-label="Pins with no wire">
          <h3>Pins your spec has no wire for</h3>
          <ul className="spec-lines">
            {gaps.map(({ pin, name }) => (
              <li key={pin} data-as="ask" className="spec-gap">
                <button type="button" className="spec-line" onClick={() => {
                  build.pick(instanceOf(pin))
                  scene?.lookAt(pin)
                }}><i aria-hidden="true">{SIGN.ask}</i><code>{name}</code></button>
                <PinList label={`Join ${name} to`} robot={robot} library={library} not={instanceOf(pin)} onPick={(to) => (to ? build.join(pin, to) : session.setSpec({ ...spec, agreed: [...spec.agreed, pin] }))} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {showing === 'all' && extras > 0 && (
        <section className="spec-more" aria-label="Not in the spec">
          <h3>On the robot, but not in your spec</h3>
          <ul>
            {extra.parts.map((i) => <li key={i}><button type="button" className="link" onClick={() => build.pick(i)}>{nameOf(robot, library, i)}</button></li>)}
            {extra.wires.map((w) => <li key={`${w.from} ${w.to}`}><button type="button" className="link" onClick={() => build.tapWire(w)}>{pinName(robot, library, w.from)} to {pinName(robot, library, w.to)}</button></li>)}
          </ul>
        </section>
      )}
      {(showing === 'all' || !need) && build.problems.length > 0 && (
        <section className="spec-more" aria-label="Before you run it">
          <h3>Wiring to look at before you run it</h3>
          <ul>{build.problems.map((p) => <li key={p.message + p.pins.join()} className={p.severity}><button type="button" className="link" onClick={() => {
            build.pick(instanceOf(p.pins[0]!))
            scene?.lookAt(p.pins[0]!)
          }}>{p.message}</button></li>)}</ul>
        </section>
      )}
      {!need && !waits && !plan.task && !isEmpty(robot) && (
        <label className="choice spec-test"><span>Your spec doesn’t say what to test it on</span>
          <select value={task.id} onChange={(e) => session.chooseTask(TASKS.find((t) => t.id === e.target.value)!)}>
            {TASKS.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
      )}
      {!need && !waits && !state.uploaded && state.build.state !== 'building' && !isEmpty(robot) && <p className="spec-next">It has no program yet, so nothing will move. <button type="button" className="link" onClick={onSketch}>Write one</button></p>}
    </div>
  )
}

function verdict({ asks, gaps, checks, unused, changed, out, extras, empty }: Record<'asks' | 'gaps' | 'checks' | 'unused' | 'changed' | 'out' | 'extras', number> & { empty: boolean }): string {
  const bare = count(gaps, 'pin has', 'pins have')
  if (asks) return `${count(asks, 'line needs', 'lines need')} an answer from you${gaps ? `, and ${bare} no wire` : ''}.`
  if (empty) return 'There was nothing in it to build.'
  if (changed) return `${count(changed, 'line isn’t', 'lines aren’t')} the way your spec has ${changed === 1 ? 'it' : 'them'}.`
  const all = out ? `Your spec is on the robot, apart from ${count(out, 'line', 'lines')} left out` : 'Every line of your spec is on the robot'
  if (gaps) return `${all}, but ${bare} no wire in it.`
  if (unused) return `${count(unused, 'line of your spec wasn’t', 'lines of your spec weren’t')} used.`
  if (checks) return `${all}, with ${count(checks, 'line', 'lines')} worth checking.`
  return extras ? `${all}. The robot also has ${count(extras, 'thing', 'things')} your spec doesn’t.` : out ? `${all}.` : 'The robot matches every line of your spec.'
}

/** Every pin something can be joined to, the board's first. The answer is empty if it's to be left alone. */
function PinList({ label, robot, library, not, onPick }: { label: string; robot: State['robot']; library: State['library']; not: string; onPick: (pin: string) => void }) {
  const others = Object.entries(robot.parts).filter(([i]) => i !== not).map(([i, { part }]) => ({ i, part: library.get(part)! })).filter(({ part }) => part.pins.length)
  others.sort((a, b) => Number(b.part.category === 'board') - Number(a.part.category === 'board'))
  return (
    <select aria-label={label} value="?" onChange={(e) => onPick(e.target.value)}>
      <option value="?" disabled>Join it to…</option>
      <option value="">Nothing, it doesn’t need a wire</option>
      {others.map(({ i, part }) => <optgroup key={i} label={nameOf(robot, library, i)}>{part.pins.map((p) => <option key={p.id} value={`${i}.${p.id}`}>{p.id}</option>)}</optgroup>)}
    </select>
  )
}

function Line({ f, as, becomes, chosen, busy, missing, shapes, answer, onPick, onAnswer, onAgree, onRestore }: {
  f: Finding; as: Shown; becomes: string | null; chosen: boolean; busy: boolean; missing: boolean; shapes: boolean; answer: string | null
  onPick: () => void; onAnswer: (value: string) => void; onAgree: () => void; onRestore: () => void
}) {
  const [changing, setChanging] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (chosen) row.current?.scrollIntoView({ block: 'nearest' })
  }, [chosen])
  // One with a couple of answers doesn't need opening up first.
  const quick = as === 'check' && !!f.question && f.question.choices.every((c) => c.group === NEAR)
  const asking = as === 'ask' || quick || (changing && f.question)
  const more = !!f.note || asking || as === 'changed' || (as === 'check' && !!f.question)
  return (
    <li ref={row} data-as={as} data-chosen={chosen || undefined}>
      <button type="button" className="spec-line" title={f.at} onClick={onPick}>
        <i aria-hidden="true">{SIGN[as]}</i>
        <code>{f.text.replace(/\s{2,}|\t/g, '  ')}</code>
        <span>{as === 'ask' || as === 'waits' ? SAID[as] : unused(f) ? 'Not used' : becomes}<em className="unseen">, {f.at}, {SAID[as]}</em></span>
      </button>
      {more && (
        <div className="spec-note">
          {f.note && as !== 'changed' && <p>{f.note}</p>}
          {asking && f.question && <Ask question={f.question} shapes={shapes} answer={answer} busy={busy} onAnswer={(v) => {
            setChanging(false)
            onAnswer(v)
          }} />}
          <div className="spec-do">
            {as === 'check' && !quick && <button type="button" onClick={onAgree}>{unused(f) ? 'Go without it' : 'That’s right'}</button>}
            {as === 'changed' && <button type="button" onClick={onRestore}>{missing ? 'Put it on' : 'Put it back'}</button>}
            {as !== 'ask' && as !== 'waits' && as !== 'changed' && f.question && !changing && !quick && <button type="button" className="link" onClick={() => setChanging(true)}>Change it</button>}
            {changing && as !== 'ask' && <button type="button" className="link" onClick={() => setChanging(false)}>Leave it</button>}
          </div>
        </div>
      )}
    </li>
  )
}

/** The likeliest answers as buttons, and the rest in a list. */
function Ask({ question: { ask, choices }, shapes, answer, busy, onAnswer }: { question: Question; shapes: boolean; answer: string | null; busy: boolean; onAnswer: (value: string) => void }) {
  const usable = choices.filter((c) => shapes || !c.value.startsWith(MAKE))
  const few = usable.length <= 5 && usable.every((c) => !c.group)
  const near = few ? usable : usable.filter((c) => c.group === NEAR).slice(0, 3)
  const leave = few ? undefined : usable.find((c) => !c.value)
  const rest = usable.filter((c) => !near.includes(c) && c !== leave)
  const groups = [...new Set(rest.map((c) => c.group))]
  const button = (c: Choice) => <button key={c.value} type="button" disabled={busy} aria-pressed={answer === c.value} onClick={() => onAnswer(c.value)}>{c.label}</button>
  const option = (c: (typeof rest)[number]) => <option key={c.value} value={c.value}>{c.label}</option>
  return (
    <div className="spec-ask" role="group" aria-label={ask}>
      <p>{ask}</p>
      {near.length > 0 && <div className="spec-near">{near.map(button)}</div>}
      {(rest.length > 0 || leave) && <div className="spec-near">
        {rest.length > 0 && <select aria-label={ask} disabled={busy} value={answer !== null && rest.some((c) => c.value === answer) ? answer : '?'} onChange={(e) => onAnswer(e.target.value)}>
          <option value="?" disabled>{near.length ? 'Something else…' : 'Choose…'}</option>
          {groups.map((g) => (g ? <optgroup key={g} label={g}>{rest.filter((c) => c.group === g).map(option)}</optgroup> : rest.filter((c) => !c.group).map(option)))}
        </select>}
        {leave && button(leave)}
      </div>}
      {!shapes && choices.some((c) => c.value.startsWith(MAKE)) && <p>To use its own shape, open the CAD file again with “Add a file”.</p>}
    </div>
  )
}
