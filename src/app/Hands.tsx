import type { Control } from '../core/device.ts'
import type { Session, State } from './session.ts'

/** Buttons and knobs on the robot, for a person's hand to work while it runs. */
export function Hands({ session, state }: { session: Session; state: State }) {
  if (!state.controls.length) return null
  const nameOf = ({ id, label }: Control) => {
    const at = state.robot.parts[id.slice(0, id.indexOf('.'))]
    const name = at?.label ?? state.library.get(at?.part ?? '')?.name.replace(/, .*/, '') ?? id
    // Someone may have called it "Knob" already.
    return !label || name.toLowerCase().includes(label) ? name : `${name} ${label}`
  }
  return (
    <div className="hands" role="group" aria-label="By hand">
      <h2>By hand</h2>
      {state.controls.map((c) => (c.kind === 'press' ? <Press key={c.id} name={nameOf(c)} down={c.value > 0} onPress={(down) => session.work(c.id, down ? 1 : 0)} />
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

/** Down for as long as it's held, by mouse, finger or key. */
function Press({ name, down, onPress }: { name: string; down: boolean; onPress: (down: boolean) => void }) {
  const press = () => !down && onPress(true)
  const letGo = () => down && onPress(false)
  const isPress = (key: string) => key === ' ' || key === 'Enter'
  return (
    <button type="button" aria-pressed={down} title="Hold it down" onPointerDown={(e) => {
      if (e.button) return
      // Stays down when the pointer slides off, until it's let go.
      e.currentTarget.setPointerCapture(e.pointerId)
      press()
    }} onPointerUp={letGo} onLostPointerCapture={letGo} onBlur={letGo} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => isPress(e.key) && press()} onKeyUp={(e) => isPress(e.key) && letGo()}>{name}</button>
  )
}
