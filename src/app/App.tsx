import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Boundary } from './Boundary.tsx'
import { BuildPanel } from './build/BuildPanel.tsx'
import { openMemory } from './build/keep.ts'
import { boardOf, instanceOf, isEmpty } from './build/robot.ts'
import { useBuild } from './build/useBuild.ts'
import { Editor } from './Editor.tsx'
import { EXAMPLES } from './examples.ts'
import { Hands } from './Hands.tsx'
import { PANELS } from './panels.ts'
import { PartCard } from './PartCard.tsx'
import { Scope } from './Scope.tsx'
import { Session, type State } from './session.ts'
import { Stage } from './Stage.tsx'
import type { StageScene } from './stage/scene.ts'
import { Sure } from './Sure.tsx'
import { standIns } from './world/things.ts'

const RATES = [0.1, 0.25, 1]
/** Right and up. */
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
const TABS = PANELS.map((p) => ({ ...p, Body: lazy(p.load) }))
const SpecPanel = lazy(() => import('../spec/SpecPanel.tsx'))

const FULL = 'This browser has no room to keep any more of your work. Save your robot to a file.'
const LOST = 'The robots kept in this browser couldn’t be opened. They’re still there, but nothing you do now is kept, so save your robot to a file.'
const FORGETS = 'This browser won’t keep your work after you close the page. Save your robot to a file.'

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [unkept, setUnkept] = useState<string | null>(null)
  useEffect(() => {
    let mine: Session | null = null
    let gone = false
    const keep = () => mine?.keepNow()
    void openMemory(() => setUnkept(FULL)).then((memory) => {
      if (gone) return
      if (!memory) setUnkept(FORGETS)
      try {
        mine = new Session(memory)
      } catch (e) {
        console.error(e)
        setUnkept(LOST)
        mine = new Session()
      }
      setSession(mine)
    })
    addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      gone = true
      removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
      mine?.dispose()
    }
  }, [])
  return session && <Boundary instead={<Broken />}><Workbench session={session} unkept={unkept} /></Boundary>
}

/** Instead of an empty page. Each link starts the page again on a robot that's known to work. */
function Broken() {
  return (
    <main className="broken">
      <h1>RoboRig</h1>
      <p role="alert">Something went wrong, and that’s our fault. Your work is still kept in this browser. Start again with one of ours:</p>
      <ul>{EXAMPLES.map((e) => <li key={e.id}><a href={`?example=${e.id}`}>{e.name}</a></li>)}</ul>
    </main>
  )
}

function Workbench({ session, unkept }: { session: Session; unkept: string | null }) {
  const state = useSyncExternalStore(session.subscribe, session.get)
  const build = useBuild(session, state)
  const { picked, pick: setPicked, wire } = build
  const [scene, setScene] = useState<StageScene | null>(null)
  const [tab, setTab] = useState(() => (session.get().spec ? 'spec' : session.get().example.id.startsWith('my-') ? 'build' : 'firmware'))
  /** A panel loads when first opened, then stays, so its work isn't lost by looking elsewhere. */
  const [opened, setOpened] = useState<string[]>([tab])
  /** Panels that draw over the bench while they're open. */
  const [wide, setWide] = useState<string[]>([])
  const [space, setSpace] = useState<HTMLElement | null>(null)
  const covered = wide.includes(tab)
  const [goTo, setGoTo] = useState<{ line: number; column: number } | null>(null)
  /** Whether the robot can be changed by hand. Beside its spec, that's how anything missing is filled in. */
  const building = tab === 'build' || (tab === 'spec' && !!state.spec)
  const board = boardOf(state.robot, state.library)
  const names = useRef<HTMLElement>(null)
  // On a narrow page the open one's name can be off the end.
  useEffect(() => {
    // In braces, because newer browsers give back a promise, which React would take for a clean-up.
    names.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [state.example.id])
  const show = (id: string) => {
    setTab(id)
    setOpened((ids) => (ids.includes(id) ? ids : [...ids, id]))
  }
  const go = (what: () => void) => {
    setPicked(null)
    what()
  }
  const wants = useMemo(() => Object.fromEntries(TABS.map(({ id }) => [id, (wanted: boolean) => setWide((ids) => (ids.includes(id) === wanted ? ids : wanted ? [...ids, id] : ids.filter((i) => i !== id)))])), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys belong to whatever covers the bench.
      if (covered || !(e.target instanceof Element)) return
      const writing = e.target.closest('input:not([inputmode="decimal"], [type="checkbox"], [type="range"]), textarea, [contenteditable]')
      const typing = writing || e.target.closest('input, select')
      // A number or a choice has no undo of its own worth having.
      if ((e.ctrlKey || e.metaKey) && !writing && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault()
        if (e.code === 'KeyY' || e.shiftKey) session.redo()
        else session.undo()
        return
      }
      if (e.code === 'Escape' && build.from) {
        build.pin(null)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (tab === 'build' && e.key === '/' && !writing) {
        e.preventDefault()
        const find = document.getElementById('find-part') as HTMLInputElement | null
        find?.focus()
        find?.select()
        return
      }
      // A slider only wants the keys that move it.
      if (typing && !(e.target.matches('[type="range"]') && (e.code === 'Space' || e.code === 'KeyR'))) return
      if (building && (e.code === 'Delete' || e.code === 'Backspace')) {
        if (wire) build.cut(wire)
        else if (picked) build.remove(picked)
        return
      }
      if (e.code === 'Escape' && !e.target.closest('dialog, [role="menu"]')) {
        setPicked(null)
        return
      }
      const view = e.target.closest('.stage-view')
      const [x, y] = ARROWS[e.key] ?? [0, 0]
      if ((x || y) && building && picked && build.movable && (view || e.target === document.body)) {
        e.preventDefault()
        build.slide(picked, y, -x, e.shiftKey)
        return
      }
      if (view && scene && (x || y || '+=-_'.includes(e.key))) {
        e.preventDefault()
        if (x || y) scene.look(x * 0.12, -y * 0.1)
        else scene.look(0, 0, '+='.includes(e.key) ? 0.87 : 1.15)
        return
      }
      if (e.code === 'Space') {
        // It presses whatever button has the focus.
        if (e.target.closest('button, a, summary')) return
        e.preventDefault()
        session.toggle()
      } else if (e.code === 'KeyR') session.restart()
      else if (building && e.code === 'Home') scene?.seeAll()
      else if (building && e.code === 'KeyF' && picked) build.flip(picked)
      else if (building && e.code === 'KeyT' && picked) {
        const m = state.robot.mounts.find((m) => instanceOf(m.port) === picked)
        if (m) build.move(picked, { port: m.port.slice(picked.length + 1), to: m.to, offset: m.offset, turn: (m.turn + (e.shiftKey ? 345 : 90)) % 360 })
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [session, covered, tab, building, build, picked, wire, setPicked, scene, state.robot])

  return (
    <div className="app">
      <main className="left" data-covered={covered || undefined}>
        {covered && <div className="space" ref={setSpace}><h1>RoboRig</h1></div>}
        <div className="stage">
          <Stage session={session} picked={picked} wire={wire} building={building ? build.building : null} onPick={setPicked} onPickWire={build.tapWire} onScene={setScene} />
          <div className="masthead">
            <h1>RoboRig</h1>
            <nav aria-label="Examples" ref={names}>
              {EXAMPLES.map((e) => (
                <button key={e.id} type="button" aria-current={e.id === state.example.id ? 'page' : undefined} onClick={() => go(() => session.choose(e.id))}>{e.name}</button>
              ))}
            </nav>
            <MyRobots session={session} state={state} onOpen={(id) => go(() => session.choose(id))} onNew={() => {
              go(() => session.newRobot())
              show('build')
            }} />
            {/* One button for both, so it keeps the keyboard's focus. */}
            {(session.changed || state.canUndo) && <button type="button" className="over" title={session.changed ? 'Puts the robot, its world and its sketch back how they came. Undo brings it all back' : 'Ctrl+Z'} onClick={() => go(() => (session.changed ? session.startOver() : session.undo()))}>{session.changed ? 'Start over' : 'Undo'}</button>}
          </div>
          {(!building || !build.movable) && <Goals state={state} />}
          {building && <div className="build-help"><button type="button" onClick={() => scene?.seeAll()} title="Home">See it all</button></div>}
          {tab === 'build' && isEmpty(state.robot) && <p className="bench-hint"><span className="by-mouse">Drag a part here to start</span><span className="by-touch">Tap a part below to start</span></p>}
          {tab === 'spec' && state.spec && isEmpty(state.robot) && <p className="bench-hint">Your robot goes here once your spec has something to build on</p>}
          {picked && !building && <PartCard robot={state.robot} library={state.library} instance={picked} onSwap={(part) => session.swap(picked, part)} onClose={() => setPicked(null)} />}
          {state.asking ? <Asking session={session} state={state} onLook={(pin) => {
            session.dontRun()
            show('build')
            setPicked(instanceOf(pin))
            // Once the view has come in close to build.
            requestAnimationFrame(() => requestAnimationFrame(() => scene?.lookAt(pin)))
          }} /> : <Events state={state} checked={building && build.movable} />}
        </div>
        <div>
          <Hands session={session} state={state} />
          <Transport session={session} state={state} />
        </div>
        <Scope session={session} state={state} wire={build.graphed} onStop={() => build.graph(null)} />
      </main>
      <div className="right">
        <nav className="tabs" aria-label="Panels">
          {[{ id: 'build', title: 'Build' }, { id: 'spec', title: 'Spec' }, { id: 'firmware', title: 'Firmware' }, ...TABS].map((t) => <button key={t.id} type="button" aria-pressed={t.id === tab} onClick={() => show(t.id)}>{t.title}</button>)}
        </nav>
        {tab === 'build' && <BuildPanel session={session} state={state} build={build} scene={scene} unkept={unkept} onSketch={() => show('firmware')} onSpec={() => show('spec')} />}
        {opened.includes('spec') && <Boundary><Suspense fallback={<p className="panel panel-empty">Loading…</p>}><SpecPanel session={session} state={state} build={build} scene={scene} open={tab === 'spec'} onSketch={() => show('firmware')} /></Suspense></Boundary>}
        {TABS.map(({ id, title, Body }) => opened.includes(id) && (
          <section key={id} className="panel" aria-label={title} hidden={id !== tab}>
            <Boundary onBroken={() => wants[id]!(false)}><Suspense fallback={<p className="panel-empty">Loading…</p>}><Body bench={session} open={id === tab} space={id === tab ? space : null} onSpace={wants[id]!} /></Suspense></Boundary>
          </section>
        ))}
        <section className="firmware" aria-label="Firmware" hidden={tab !== 'firmware'}>
          <header className="code-head">
            <div>
              <h2>{(board && state.robot.firmware[board]) ?? 'Sketch'}</h2>
              <p>{board ? `runs on the ${state.robot.parts[board]!.label ?? state.library.get(state.robot.parts[board]!.part)!.name}` : 'There’s no board on this robot to run it yet'}</p>
            </div>
            <button type="button" className={state.sketch !== state.uploaded ? 'primary' : ''} disabled={state.build.state === 'building' || !board} onClick={() => void session.upload()} title="Compile, put it on the chip and run (Ctrl+Enter)">
              {state.build.state === 'building' ? 'Compiling…' : 'Upload'}
            </button>
          </header>
          <Editor goTo={goTo} text={state.sketch} diagnostics={state.build.state === 'failed' ? state.build.diagnostics : NONE} onChange={(text) => session.edit(text)} onUpload={() => void session.upload()} />
          <BuildLine state={state} onLine={(line, column) => setGoTo({ line, column })} />
          <Serial session={session} text={state.serial} />
        </section>
      </div>
    </div>
  )
}

const NONE: never[] = []

function Goals({ state }: { state: State }) {
  const { goal, task } = state
  // Nothing to pass, so nothing to say.
  if (!task.goals.length && !task.objects.length) return null
  const swapped = standIns(task).map(([was, is]) => `the ${is.replaceAll('-', ' ')} instead of the ${was.replaceAll('-', ' ')}`)
  const verdict = goal?.outcome === 'passed' ? 'Done' : goal?.outcome === 'failed' ? 'Failed' : null
  return (
    <section className="card goals" aria-label="Task">
      <h2>{task.ask}</h2>
      {swapped.length > 0 && <p className="stand-in">With {new Intl.ListFormat('en').format(swapped)}.</p>}
      <ul>
        {goal ? goal.goals.map((g, i) => <li key={i} className={g.met ? 'met' : ''}><span>{g.detail}</span></li>)
          // Holds the space while the robot loads, so the card doesn't jump.
          : task.goals.map((_, i) => <li key={i} aria-hidden="true"><span>&nbsp;</span></li>)}
      </ul>
      {verdict && goal && (
        <p className={`verdict ${goal.outcome}`} role="status">
          <strong>{verdict}</strong> at {goal.time.toFixed(2)} s{goal.outcome === 'failed' && `: ${goal.reason.split(':')[0]!.toLowerCase()}`}
        </p>
      )}
    </section>
  )
}

/** The person's own robots, to open or throw away, and the way to start another. */
function MyRobots({ session, state, onOpen, onNew }: { session: Session; state: State; onOpen: (id: string) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { mine, example } = state
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', away)
    addEventListener('focusin', away)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('focusin', away)
    }
  }, [open])
  const here = mine.find((m) => m.id === example.id)
  return (
    <div className="mine" ref={box} onKeyDown={(e) => {
      if (e.key !== 'Escape' || !open) return
      e.stopPropagation()
      setOpen(false)
      box.current!.querySelector('button')!.focus()
    }}>
      {mine.length > 0 && <button type="button" aria-expanded={open} aria-current={here ? 'page' : undefined} onClick={() => setOpen(!open)}><span>{here?.name || 'My robots'}</span> ▾</button>}
      <button type="button" onClick={() => (setOpen(false), onNew())}>New robot</button>
      {open && mine.length > 0 && (
        <ul className="card" aria-label="My robots">
          {mine.map((m) => (
            <li key={m.id}>
              <button type="button" aria-current={m.id === example.id ? 'page' : undefined} onClick={() => (setOpen(false), onOpen(m.id))}>{m.name || 'No name'}</button>
              <Sure className="over" label="Throw away" ask="For good?" about={`Throw away ${m.name || 'the robot with no name'}`} onSure={() => session.forget(m.id)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Before switching on something that would damage a real robot. */
function Asking({ session, state, onLook }: { session: Session; state: State; onLook: (pin: string) => void }) {
  const faults = state.asking!
  return (
    <section className="card asking" role="alertdialog" aria-labelledby="asking-title" onKeyDown={(e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      session.dontRun()
    }}>
      <h2 id="asking-title">On a real robot, this would do damage</h2>
      <ul>{faults.map((f) => <li key={f.message + f.pins.join()}>{f.message}</li>)}</ul>
      <div>
        <button type="button" className="primary" autoFocus onClick={() => onLook(faults[0]!.pins[0]!)}>Show me where</button>
        <button type="button" onClick={() => session.runAnyway()}>Run it anyway</button>
        <button type="button" onClick={() => session.dontRun()}>Not now</button>
      </div>
    </section>
  )
}

/** The latest messages, with repeats counted instead of listed. */
function Events({ state, checked }: { state: State; /** The Build tab is already saying what's wrong with the wiring. */ checked: boolean }) {
  if (state.phase === 'failed') return <div className="events"><p className="fault" role="alert">{state.error}</p></div>
  if (checked) return null
  const seen = new Map<string, { message: string; severity: string; source: string; time: number; count: number }>()
  for (const e of state.events) {
    const key = `${e.source} ${e.message.replace(/[\d.]+/g, '#')}`
    const before = seen.get(key)
    seen.delete(key)
    seen.set(key, { ...e, count: (before?.count ?? 0) + 1 })
  }
  const shown = [...seen.values()].slice(-3)
  if (!shown.length) return null
  return (
    <div className="events" aria-live="polite">
      {shown.map((e) => (
        <p key={e.source + e.message.replace(/[\d.]+/g, '#')} className={e.severity}>
          <time>{e.time.toFixed(2)} s</time>
          <span>{e.source !== 'sim' && !e.message.includes('Uno') ? `${state.robot.parts[e.source]?.label ?? e.source}: ` : ''}{e.message}</span>
          {e.count > 1 && <b>×{e.count}</b>}
        </p>
      ))}
    </div>
  )
}

function Transport({ session, state }: { session: Session; state: State }) {
  const { playing, goal, speed, rate, seed, time } = state
  // An edit loads in a blink, and saying so each time would only flicker.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (state.phase !== 'loading') return setSlow(false)
    const id = setTimeout(() => setSlow(true), 250)
    return () => clearTimeout(id)
  }, [state.phase])
  const phase = state.phase === 'loading' && !slow ? 'ready' : state.phase
  const over = goal !== null && goal.outcome !== 'running'
  const behind = playing && speed !== null && speed < rate * 0.93
  return (
    <div className="transport" role="group" aria-label="Run controls">
      <button type="button" className="primary run" disabled={phase !== 'ready'} onClick={() => session.toggle()} title={phase === 'empty' ? 'There’s nothing on the bench yet' : 'Space'}>
        {phase === 'loading' ? 'Loading…' : playing ? 'Pause' : over ? 'Run again' : 'Run'}
      </button>
      <button type="button" disabled={phase === 'loading'} onClick={() => session.restart()} title="R">Back to start</button>
      <output className="clock">{time.toFixed(2)} s</output>
      <div className="segments" role="group" aria-label="Speed">
        {RATES.map((r) => <button key={r} type="button" aria-pressed={r === rate} onClick={() => session.setRate(r)}>{r}×</button>)}
      </div>
      <p className={behind ? 'speed behind' : 'speed'} title="Simulated seconds per real second. If this computer can't keep up, time slows down. Nothing is skipped.">
        {speed === null ? '' : behind ? `Running at ${speed.toFixed(2)}×, as fast as this computer can` : rate === 1 ? 'Real time' : `${speed.toFixed(2)}×`}
      </p>
      <label className="seed" title="Shifts where things start. 0 is the standard layout.">
        Layout
        <input type="number" min={0} max={9999} value={seed} onChange={(e) => session.setSeed(e.target.valueAsNumber)} />
      </label>
    </div>
  )
}

function BuildLine({ state, onLine }: { state: State; onLine: (line: number, column: number) => void }) {
  const { build } = state
  const edited = state.sketch !== state.uploaded
  if (build.state === 'failed') {
    return (
      <div className="build failed" role="alert">
        <p>{build.message}{build.diagnostics.length > 0 && (state.uploaded ? ' The robot still has the last program that worked.' : ' The chip is still empty.')}</p>
        {build.diagnostics.slice(0, 20).map((d, i) => (d.line === null ? <p key={i}>{d.message}</p>
          : <button key={i} type="button" onClick={() => onLine(d.line!, d.column ?? 1)}><b>Line {d.line}</b> {d.message}</button>))}
      </div>
    )
  }
  if (build.state === 'building') return <p className="build">Compiling with avr-gcc…</p>
  if (!state.uploaded) return <p className="build">{isEmpty(state.robot) ? 'Build a robot first, then write what it does here.' : 'Nothing on the chip yet. Upload to put this on it.'}</p>
  if (edited) return <p className="build">Edited. Upload to put it on the chip.</p>
  if (build.state === 'built') return <p className="build">On the chip: {build.flashBytes.toLocaleString('en')} of 32,256 bytes of flash, {build.ramBytes.toLocaleString('en')} of 2,048 of memory.</p>
  return <p className="build">On the chip, compiled with avr-gcc.</p>
}

function Serial({ session, text }: { session: Session; text: string }) {
  const out = useRef<HTMLPreElement>(null)
  const pinned = useRef(true)
  const [draft, setDraft] = useState('')
  useEffect(() => {
    if (pinned.current && out.current) out.current.scrollTop = out.current.scrollHeight
  }, [text])
  return (
    <section className="serial" aria-label="Serial monitor">
      <h2>Serial</h2>
      <pre ref={out} tabIndex={0} onScroll={(e) => (pinned.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 24)}>{text || <span className="empty">Whatever the robot prints with Serial.print shows up here.</span>}</pre>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (draft) session.sendSerial(`${draft}\n`)
        setDraft('')
      }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Send to the robot" aria-label="Send to the robot" />
        <button type="submit">Send</button>
      </form>
    </section>
  )
}
