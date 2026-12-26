import type { PartFile, Quantity } from '../core/format.ts'

const words = (name: string) => name.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase())

/** What a part weighs and what it's rated for, each with where the number came from. */
export function Facts({ part }: { part: PartFile }) {
  const mass = part.bodies.reduce((sum, b) => sum + b.mass.value, 0)
  const rows: [string, Quantity][] = Object.entries(part.model?.params ?? {})
  return (
    <table className="facts">
      <tbody>
        <tr><th scope="row">Mass</th><td>{(mass * 1000).toFixed(mass < 0.01 ? 1 : 0)} g</td><td /></tr>
        {rows.map(([name, q]) => {
          const source = part.sources[q.source]
          return (
            <tr key={name} title={q.note}>
              <th scope="row">{words(name)}</th>
              <td>{q.as ?? +q.value.toPrecision(4)}</td>
              <td>{source ? <a href={source.url} target="_blank" rel="noreferrer" title={source.title}>source</a> : <span className="estimate">{q.source}</span>}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
