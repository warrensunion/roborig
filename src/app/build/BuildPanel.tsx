// Putting a robot together by hand: parts to add, what's on the robot, and everything about whichever piece is chosen.
import { useEffect, useMemo, useRef, useState } from 'react'
import { goesThrough } from '../../cad/import/clash.ts'
import { branch, nameOf } from '../../cad/import/mount.ts'
import type { PartFile } from '../../core/format.ts'
import { LIBRARY } from '../../parts/library.ts'
import { TASKS } from '../examples.ts'
import { Facts } from '../Facts.tsx'
import { NumberField } from '../NumberField.tsx'
import type { Session, State } from '../session.ts'
import type { StageScene } from '../stage/scene.ts'
import { fileName, readProject, writeProject } from './file.ts'
import { findParts } from './find.ts'
import { usePicture } from './pictures.ts'
import { baseOn, boardOf, colorWire, instanceOf, isEmpty, portOf, renamePart, swapPart, swapsFor, type Wire } from './robot.ts'
import { needs, seatsFor } from './seats.ts'
import { pinsOf, type Build } from './useBuild.ts'
import { CARRIES, colorsOf, pinName } from './wires.ts'
import '../steps.css'
import './build.css'

const GROUPS: [string, PartFile['category'][]][] = [
  ['Frames', ['structure']], ['Boards and drivers', ['board', 'driver']], ['Motors and servos', ['motor', 'servo', 'transmission']],
  ['Wheels', ['wheel']], ['Power', ['power']], ['Sensors', ['sensor']], ['Lights and small parts', ['electronics']], ['Grippers', ['gripper']],
]
const COLORS = [[CARRIES.ground, 'Black'], [CARRIES.supply, 'Red'], [CARRIES.board, 'Orange'], ['#e3c23f', 'Yellow'], ['#4f9d69', 'Green'], ['#3f7fc4', 'Blue'], ['#8e6bbf', 'Purple'], ['#c9ccd1', 'Grey']] as const
const DRAG = 4

const portWords = (port: string) => port.replace(/([A-Z])/g, ' $1').toLowerCase()
const chipId = (pin: string) => `chip ${pin}`
const mm = (metres: number) => +(metres * 1000).toFixed(3)

interface Props { session: Session; state: State; build: Build; scene: StageScene | null; /** What to say about keeping work, if this browser can't. */ unkept: string | null; /** Opens the sketch. */ onSketch: () => void; onSpec: () => void }

export function BuildPanel({ session, state, build, scene, unkept, onSketch, onSpec }: Props) {
  const { robot, library } = state
  return (
    <section className="builder" aria-label="Build" onFocus={(e) => (lastFocus = e.target)}>
      <Head session={session} state={state} onSketch={onSketch} />
      {unkept && <p className="step-warning" role="status">{unkept}</p>}
      {!build.movable && <p className="builder-note">The robot isn’t at the start, so it can’t be dragged about. <button type="button" className="link" onClick={() => session.restart()}>Back to start</button></p>}
      {build.problem && <p className="import-error" role="alert">{/[.?!]$/.test(build.problem) ? build.problem : `${build.problem}.`}</p>}
      <Problems state={state} build={build} scene={scene} />
      {boardOf(robot, library) && !state.uploaded && <p className="builder-note">There’s no program on the chip yet, so nothing will move. <button type="button" className="link" onClick={onSketch}>Write one</button></p>}
      {isEmpty(robot) && <p className="builder-note">Is your robot written down already, or in a CAD file? <button type="button" className="link" onClick={onSpec}>Open its build spec</button></p>}
      <Drawer key={state.example.id} session={session} state={state} build={build} scene={scene} />
      <div className="builder-below">
        {build.wire ? <WireFields key={`${build.wire.from} ${build.wire.to}`} session={session} state={state} build={build} wire={build.wire} />
          : build.picked ? <PartFields key={build.picked} state={state} build={build} scene={scene} instance={build.picked} library={library} />
          : <OnRobot state={state} build={build} />}
        {/* Last, so starting a wire doesn't move the pins it could go to. */}
        {build.from && <Joining key={build.from} state={state} build={build} from={build.from} />}
      </div>
    </section>
  )
}

/** What had the keyboard's focus last in this panel. */
let lastFocus: Element | null = null

/** Takes the keyboard's focus if the button it was on has just gone, so the next Tab carries on from here. */
function useFocusLeft<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (document.activeElement === document.body && lastFocus && !lastFocus.isConnected) ref.current?.focus({ preventScroll: true })
  }, [])
  return ref
}

function Head({ session, state, onSketch }: { session: Session; state: State; onSketch: () => void }) {
  const { robot, task, example } = state
  const [problem, setProblem] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => setProblem(null), [example])
  const save = () => {
    const url = URL.createObjectURL(new Blob([writeProject(session.project)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: fileName(robot.name) }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  const open = async (file: File | undefined) => {
    if (!file) return
    try {
      if (/\.(ino|cpp)$/i.test(file.name)) {
        if (file.size > 1_000_000) throw new Error('That sketch is too big to fit on any board')
        session.openSketch((await file.text()).replaceAll('\r\n', '\n'))
        return onSketch()
      }
      await session.openProject(readProject(await file.text()))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
  }
  const own = !TASKS.includes(example.task) || example.id.startsWith('my-')
  return (
    <header className="builder-head">
      <input className="builder-name" aria-label="Name of the robot" value={robot.name} maxLength={60} onChange={(e) => session.nudge({ ...robot, name: e.target.value }, 'name')} onBlur={() => !robot.name.trim() && session.nudge({ ...robot, name: example.name || 'My robot' }, 'name')} />
      <div className="builder-actions">
        <button type="button" disabled={!state.canUndo} onClick={() => session.undo()} title="Ctrl+Z">Undo</button>
        <button type="button" disabled={!state.canRedo} onClick={() => session.redo()} title="Ctrl+Shift+Z">Redo</button>
        <button type="button" disabled={isEmpty(robot)} onClick={save}>Save to a file</button>
        <button type="button" title="A robot saved from here, or an Arduino sketch (.ino) for this one" onClick={() => picker.current!.click()}>Open a file</button>
        <input ref={picker} type="file" accept=".json,application/json,.ino,.cpp" hidden onChange={(e) => {
          void open(e.target.files?.[0])
          // So the same file can be opened again.
          e.target.value = ''
        }} />
      </div>
      {own && (
        <label className="choice"><span>Test it on</span>
          <select value={TASKS.find((t) => t.id === task.id)?.id ?? ''} onChange={(e) => session.chooseTask(TASKS.find((t) => t.id === e.target.value)!)}>
            {!TASKS.some((t) => t.id === task.id) && <option value="">{task.title}</option>}
            {TASKS.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
      )}
      {problem && <p className="import-error" role="alert">{problem}</p>}
    </header>
  )
}

/** What the wiring check has to say, read out as it changes. */
function Problems({ state: { robot, library }, build, scene }: { state: State; build: Build; scene: StageScene | null }) {
  const { problems, bare } = build
  const list = new Intl.ListFormat('en')
  const names = bare.map((i) => nameOf(robot, library, i))
  const waiting = names.length > 0 && <p className="builder-note">Not wired yet: {list.format(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)}.</p>
  return (
    <div className="builder-check" role="status">
      {problems.length > 0 && <Wrong build={build} scene={scene} />}
      {robot.wires.length > 0 && !problems.length && !bare.length && <p className="builder-ok">No wiring mistakes found. It looks for the common ones, so check a real robot yourself too.</p>}
      {robot.wires.length > 0 && waiting}
    </div>
  )
}

function Wrong({ build, scene }: { build: Build; scene: StageScene | null }) {
  return (
    <section className="builder-problems" aria-label="Before you run it">
      <h2>Before you run it</h2>
      <ul>
        {build.problems.map((p) => (
          <li key={p.message + p.pins.join()} className={p.severity}>
            <button type="button" onClick={() => {
              build.pick(instanceOf(p.pins[0]!))
              scene?.lookAt(p.pins[0]!)
            }}>{p.message}</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Drawer({ session, state, build, scene }: { session: Session; state: State; build: Build; scene: StageScene | null }) {
  const { robot, library } = state
  const [search, setSearch] = useState('')
  const all = useMemo(() => [...library.values()], [library])
  /** Why a part can't go on now, for the ones that can't. */
  const stuck = useMemo(() => new Map(isEmpty(robot) ? [] : all.flatMap((p): [string, string][] => {
    if (p.category === 'board' && boardOf(robot, library)) return [[p.id, 'One board so far']]
    return seatsFor(robot, library, p, null).length ? [] : [[p.id, needs(robot, library, p)]]
  })), [robot, library, all])
  const found = findParts(all, search)
  const own = found.filter((p) => !LIBRARY.has(p.id))
  const sorted: [string, PartFile[]][] = [
    ['Yours', own],
    ...GROUPS.map(([name, of]): [string, PartFile[]] => [name, found.filter((p) => !own.includes(p) && of.includes(p.category))]),
    ['Other', found.filter((p) => !own.includes(p) && !GROUPS.some(([, of]) => of.includes(p.category)))],
  ]
  const groups = sorted.filter(([, parts]) => parts.length)

  const carry = (part: PartFile, e: PointerEvent) => {
    if (build.movable) return scene?.carry(part, e)
    // It can only go on at the start, and the view hears about that a moment later.
    session.restart()
    requestAnimationFrame(() => scene?.carry(part, e))
  }
  return (
    <section className="drawer" aria-label="Parts">
      <div className="drawer-search">
        <input id="find-part" type="search" aria-keyshortcuts="/" title="Press / to come back here" placeholder="Search parts" aria-label="Search parts" value={search} onChange={(e) => setSearch(e.target.value)} />
        <p>
          {isEmpty(robot) ? 'Start with a frame. Everything else hangs from the first part.' : <span className="by-mouse">Drag a part onto the robot, or click it to put it in the best free place.</span>}
          {/* The bench and the drawer aren't on the screen together here, so there's nowhere to drag to. */}
          <span className="by-touch"> Tap a part and it goes in the best free place. Building is easier on a bigger screen.</span>
        </p>
        <p className="drawer-added" role="status">{build.added && <>{build.added} <button type="button" className="link" onClick={() => document.querySelector('.stage')?.scrollIntoView({ block: 'start' })}>Show me</button></>}</p>
      </div>
      <div className="drawer-parts">
        {groups.map(([name, parts]) => (
          <section key={name} aria-label={name}>
            <h3>{name}</h3>
            <ul>{parts.map((p) => <li key={p.id}><Card part={p} stuck={stuck.get(p.id)} onAdd={() => build.add(p)} onCarry={(e) => carry(p, e)} /></li>)}</ul>
          </section>
        ))}
        {!groups.length && <p className="drawer-none">No part matches “{search}”. You can draw one in Shapes, or bring one in with Import.</p>}
      </div>
    </section>
  )
}

function Card({ part, stuck, onAdd, onCarry }: { part: PartFile; stuck: string | undefined; onAdd: () => void; onCarry: (e: PointerEvent) => void }) {
  const picture = usePicture(part)
  const press = useRef<{ x: number; y: number; id: number } | null>(null)
  const carried = useRef(false)
  return (
    <button
      type="button" className="part-tile" data-stuck={stuck ? '' : undefined} title={part.summary}
      onPointerDown={(e) => {
        carried.current = false
        if (e.button === 0) press.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
        // Otherwise a finger keeps hold of the tile and the view never hears where it goes.
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const p = press.current
        if (!p || p.id !== e.pointerId || !e.buttons || Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG) return
        press.current = null
        carried.current = true
        onCarry(e.nativeEvent)
      }}
      onPointerLeave={(e) => {
        // A quick drag can leave before it's seen to move.
        const p = press.current
        press.current = null
        if (!p || !e.buttons) return
        carried.current = true
        onCarry(e.nativeEvent)
      }}
      onPointerUp={() => (press.current = null)}
      onClick={() => !carried.current && onAdd()}
    >
      {picture ? <img src={picture} alt="" draggable={false} /> : <span className="part-blank" />}
      <strong>{part.name}</strong>
      {stuck && <em>{stuck}</em>}
    </button>
  )
}

/** Shown while a wire has one end in the hand. */
function Joining({ state, build, from }: { state: State; build: Build; from: string }) {
  // Joined by the button, because the arrow keys choose every pin they pass.
  const [to, setTo] = useState('')
  const onto = to && nameOf(state.robot, state.library, instanceOf(to))
  // Back to the pin it started at, where the part's other pins are one Tab away.
  useEffect(() => () => {
    if (document.activeElement === document.body) document.getElementById(chipId(from))?.focus()
  }, [from])
  const join = () => {
    if (to && build.join(from, to) && document.getElementById(chipId(from))) build.pick(instanceOf(from))
  }
  return (
    <form className="joining" onSubmit={(e) => {
      e.preventDefault()
      join()
    }}>
      <label className="choice"><span>Wire from <strong>{pinName(state.robot, state.library, from)}</strong> to{onto && <> <strong>{onto}</strong></>}</span>
        <select autoFocus value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => {
          if (e.key !== 'Enter' || !to) return
          e.preventDefault()
          join()
        }}>
          <option value="" disabled>Click a pin, or choose…</option>
          {pinsOf(state, from).map(({ instance, pins }) => (
            <optgroup key={instance} label={nameOf(state.robot, state.library, instance)}>{pins.map((p) => <option key={p.ref} value={p.ref}>{portOf(p.ref)}</option>)}</optgroup>
          ))}
        </select>
      </label>
      <button type="submit" disabled={!to}>Join</button>
      <button type="button" onClick={() => build.pin(null)}>Stop</button>
    </form>
  )
}

function OnRobot({ state, build }: { state: State; build: Build }) {
  const { robot, library } = state
  const colors = useMemo(() => colorsOf(robot, library), [robot, library])
  const focus = useFocusLeft<HTMLHeadingElement>()
  if (isEmpty(robot)) return null
  return (
    <>
      <h2 ref={focus} tabIndex={-1}>On the robot</h2>
      <ul className="steps">
        {Object.entries(robot.parts).map(([instance, { part, label }]) => (
          <li key={instance}><button type="button" className="step-head" onClick={() => build.pick(instance)}><strong>{nameOf(robot, library, instance)}</strong>{label && <span>{library.get(part)!.name}</span>}</button></li>
        ))}
      </ul>
      {robot.wires.length > 0 && (
        <details>
          <summary>{robot.wires.length} {robot.wires.length === 1 ? 'wire' : 'wires'}</summary>
          <ul className="wire-list">{robot.wires.map((w, i) => <li key={`${w.from} ${w.to}`}><WireRow state={state} wire={w} color={colors[i]!} onPick={() => build.tapWire(w)} /></li>)}</ul>
        </details>
      )}
    </>
  )
}

function WireRow({ state: { robot, library }, wire, color, onPick }: { state: State; wire: Wire; color: string; onPick: () => void }) {
  return <button type="button" className="wire-row" onClick={onPick}><i style={{ background: color }} /><span>{pinName(robot, library, wire.from)}</span><span>{pinName(robot, library, wire.to)}</span></button>
}

function PartFields({ state, build, scene, instance, library }: { state: State; build: Build; scene: StageScene | null; instance: string; library: State['library'] }) {
  const { robot } = state
  const entry = robot.parts[instance]!
  const part = library.get(entry.part)!
  const mount = robot.mounts.find((m) => instanceOf(m.port) === instance)
  const { seats, swaps, through } = useMemo(() => ({
    seats: mount ? seatsFor(robot, library, part, instance) : [],
    swaps: swapsFor(robot, library, instance),
    through: goesThrough(robot, library, instance).map((i) => nameOf(robot, library, i)),
  }), [robot, library, part, instance, mount])
  const colors = useMemo(() => colorsOf(robot, library), [robot, library])
  const spot = mount && { port: portOf(mount.port), to: mount.to, offset: mount.offset, turn: mount.turn }
  const room: readonly [number, number] = (mount && library.get(robot.parts[instanceOf(mount.to)]!.part)!.ports.find((p) => p.id === portOf(mount.to))!.area) ?? [0, 0]
  const others = branch(robot, instance).size - 1
  const wires = robot.wires.map((w, i) => ({ w, color: colors[i]! })).filter(({ w }) => instanceOf(w.from) === instance || instanceOf(w.to) === instance)
  const colorAt = (ref: string) => wires.find(({ w }) => w.from === ref || w.to === ref)?.color
  const slide = (k: 0 | 1, v: number) => build.move(instance, { ...spot!, offset: spot!.offset.map((o, i) => (i === k ? v / 1000 : o)) as [number, number] }, `slide ${instance} ${k}`)
  const turn = (degrees: number, merge?: string) => build.move(instance, { ...spot!, turn: ((degrees % 360) + 360) % 360 }, merge)
  const focus = useFocusLeft<HTMLHeadingElement>()
  return (
    <div className="step-fields piece">
      <header>
        <h2 ref={focus} tabIndex={-1}>{nameOf(robot, library, instance)}</h2>
        <button type="button" className="link" onClick={() => scene?.lookAt(instance)}>Look closer</button>
        <button type="button" className="plain" aria-label="Close" onClick={() => build.pick(null)}>×</button>
      </header>
      {through.length > 0 && <p className="step-warning">It goes through the {new Intl.ListFormat('en').format(through)}. A real one wouldn’t fit there.</p>}
      <label className="choice"><span>Called</span><input value={entry.label ?? ''} placeholder={part.name} maxLength={60} onChange={(e) => build.change((r) => renamePart(r, instance, e.target.value), `call ${instance}`)} /></label>
      {spot && <>
        <label className="choice"><span>Sits on</span>
          <select value={spot.to} onChange={(e) => {
            const seat = seats.find((s) => s.to === e.target.value)!
            build.move(instance, { port: seat.port, to: seat.to, offset: [0, 0], turn: 0 })
          }}>
            {[...(seats.some((s) => s.to === spot.to) ? [] : [spot.to]), ...seats.map((s) => s.to)].map((to) => <option key={to} value={to}>{nameOf(robot, library, instanceOf(to))}, {portWords(portOf(to))}</option>)}
          </select>
        </label>
        {room[0] > 0 && <NumberField label="Along" value={mm(spot.offset[0])} min={-mm(room[0])} max={mm(room[0])} onChange={(v) => slide(0, v)} />}
        {room[1] > 0 && <NumberField label="Across" value={mm(spot.offset[1])} min={-mm(room[1])} max={mm(room[1])} onChange={(v) => slide(1, v)} />}
        <div className="turning">
          <NumberField label="Turned" unit="°" value={spot.turn} min={-360} max={360} step={5} onChange={(v) => turn(v, `turn ${instance}`)} />
          <button type="button" aria-label="Turn a quarter to the left" title="Turn a quarter to the left" onClick={() => turn(spot.turn + 90)}>↺</button>
          <button type="button" aria-label="Turn a quarter to the right" title="Turn a quarter to the right" onClick={() => turn(spot.turn - 90)}>↻</button>
        </div>
      </>}
      {swaps.length > 0 && (
        <label className="choice"><span>Swap for</span>
          <select value={part.id} onChange={(e) => build.change((r) => swapPart(r, library, instance, library.get(e.target.value)!))}>
            {[part, ...swaps].map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {part.pins.length > 0 && <>
        <h3>Pins</h3>
        <div className="pin-chips">
          {part.pins.map((p) => {
            const ref = `${instance}.${p.id}`
            const wrong = build.problems.find((x) => x.pins.includes(ref))
            return <button key={p.id} id={chipId(ref)} type="button" aria-pressed={build.from === ref} data-wrong={wrong?.severity} title={wrong?.message ?? (build.from && build.from !== ref ? 'End the wire here' : 'Start a wire here')} onClick={() => build.pin(ref)}><i style={{ background: colorAt(ref) ?? 'transparent' }} />{p.id}</button>
          })}
        </div>
        {wires.length > 0 && <ul className="wire-list">{wires.map(({ w, color }) => <li key={`${w.from} ${w.to}`}><WireRow state={state} wire={w} color={color} onPick={() => build.tapWire(w)} /></li>)}</ul>}
      </>}
      <details><summary>About this part</summary><p>{part.summary}</p><Facts part={part} /></details>
      <div className="piece-actions">
        {spot && (part.category === 'structure' || part.category === 'custom') && <button type="button" className="link" title="The robot stands the way up this part does, and it stays put while the others move" onClick={() => build.change((r) => baseOn(r, library, instance))}>Make this the base</button>}
        <button type="button" onClick={() => build.remove(instance)}>{!spot && others ? 'Clear the bench' : others ? `Take it off, with the ${others === 1 ? 'part' : `${others} parts`} on it` : 'Take it off'}</button>
      </div>
    </div>
  )
}

function WireFields({ session, state, build, wire }: { session: Session; state: State; build: Build; wire: Wire }) {
  const { robot, library, traces } = state
  const color = colorsOf(robot, library)[robot.wires.indexOf(wire)]
  const channel = traces.wire(wire.from)
  const volts = channel < 0 ? null : traces.latest(channel)
  const graphed = build.graphed === wire.from || build.graphed === wire.to
  const end = (ref: string) => <button type="button" className="link" onClick={() => build.pick(instanceOf(ref))}>{pinName(robot, library, ref)}</button>
  const focus = useFocusLeft<HTMLHeadingElement>()
  return (
    <div className="step-fields piece">
      <header>
        <h2 ref={focus} tabIndex={-1}>Wire</h2>
        <button type="button" className="plain" aria-label="Close" onClick={() => build.pickWire(null)}>×</button>
      </header>
      <p>From {end(wire.from)} to {end(wire.to)}.</p>
      <p className="volts">{volts === null ? 'Run the robot to see its voltage.' : Number.isNaN(volts) ? 'Nothing is driving it now.' : <>It’s at <strong>{(Math.abs(volts) < 0.005 ? 0 : volts).toFixed(2)} V</strong>{state.time === 0 && ' at the start'}.</>}</p>
      <div className="swatches" role="group" aria-label="Colour">
        <button type="button" aria-pressed={!wire.color} onClick={() => session.setRobot(colorWire(robot, wire, null))}>By what it carries</button>
        {COLORS.map(([value, name]) => <button key={value} type="button" className="swatch" aria-label={name} title={name} aria-pressed={wire.color === value} style={{ background: value }} data-now={color === value || undefined} onClick={() => session.setRobot(colorWire(robot, wire, value))} />)}
      </div>
      <div className="piece-actions">
        <button type="button" onClick={() => build.graph(graphed ? null : wire.from)}>{graphed ? 'Stop graphing it' : 'Graph its voltage'}</button>
        <button type="button" onClick={() => build.cut(wire)}>Take it out</button>
      </div>
    </div>
  )
}
