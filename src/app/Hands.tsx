import type { KeyboardEvent } from 'react'
import type { Control } from '../core/device.ts'
import type { Session, State } from './session.ts'

const partOf = ({ id }: Control) => id.slice(0, id.indexOf('.'))

/** Buttons and knobs on the robot, for a person's hand to work while it runs. */
export function Hands({ session, state }: { session: Session; state: State }) {
  // A part that was just taken off can still have its knob here for a moment.
  const controls = state.controls.filter((c) => Object.hasOwn(state.robot.parts, partOf(c)))
  if (!controls.length) return null
  const nameOf = (c: Control) => {
    const [at, label] = [state.robot.parts[partOf(c)]!, c.label]
    const name = at.label ?? state.library.get(at.part)!.name.replace(/, .*/, '')
    // Someone may have called it "Knob" already.
    return !label || name.toLowerCase().includes(label) ? name : `${name} ${label}`
  }
  return (
    <div className="hands" role="group" aria-label="By hand">
      <h2>By hand</h2>
      {controls.map((c) => (c.kind === 'press' ? <Press key={c.id} name={nameOf(c)} down={c.value > 0} onPress={(down) => session.work(c.id, down ? 1 : 0)} />
        : (
          <label key={c.id}>
            {nameOf(c)}
            <input type="range" min={0} max={100} value={c.value} onChange={(e) => session.work(c.id, e.target.valueAsNumber)} />
            <output>{Math.round(c.value)}%</output>
          </label>
        )))}
    </div>
  )
}

/** How long a tap from a screen reader or a voice command holds it down, in milliseconds. */
const TAP = 250

/** Down for as long as it's held, by mouse, finger or key. */
function Press({ name, down, onPress }: { name: string; down: boolean; onPress: (down: boolean) => void }) {
  const press = () => !down && onPress(true)
  const letGo = () => down && onPress(false)
  /** For the two keys that press a button. The browser would add a click of its own. */
  const onKey = (what: () => void) => (e: KeyboardEvent) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    e.preventDefault()
    what()
  }
  return (
    <button type="button" aria-pressed={down} title="Hold it down" onPointerDown={(e) => {
      if (e.button) return
      // Stays down when the pointer slides off, until it's let go.
      e.currentTarget.setPointerCapture(e.pointerId)
      press()
    }} onPointerUp={letGo} onLostPointerCapture={letGo} onBlur={letGo} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={onKey(press)} onKeyUp={onKey(letGo)} onClick={(e) => {
        // A mouse or a finger has pressed it already.
        if (e.detail) return
        onPress(true)
        setTimeout(() => onPress(false), TAP)
      }}>{name}</button>
  )
}
