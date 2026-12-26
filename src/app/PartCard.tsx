import type { PartLibrary } from '../core/assembly.ts'
import type { RobotFile } from '../core/format.ts'
import { swapsFor } from './build/robot.ts'
import { Facts } from './Facts.tsx'

export function PartCard({ robot, library, instance, onSwap, onClose }: { robot: RobotFile; library: PartLibrary; instance: string; onSwap: (part: string) => void; onClose: () => void }) {
  const entry = robot.parts[instance]
  const part = entry && library.get(entry.part)
  if (!part) return null
  const swaps = swapsFor(robot, library, instance)
  return (
    <aside className="card part-card" aria-label={part.name}>
      <header>
        <h2>{entry.label ?? part.name}</h2>
        <button type="button" className="plain" onClick={onClose} aria-label="Close">×</button>
      </header>
      {entry.label && <p className="part-name">{part.name}</p>}
      <p>{part.summary}</p>
      {swaps.length > 0 && (
        <label className="swap">
          Swap for another
          <select value={part.id} onChange={(e) => onSwap(e.target.value)}>
            {[part, ...swaps].map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <Facts part={part} />
    </aside>
  )
}
