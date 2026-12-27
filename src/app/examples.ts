import type { Spec } from '../spec/spec.ts'
import { ExampleFile, RobotFile, TaskFile } from '../core/format.ts'

export interface Example {
  id: string
  name: string
  robot: RobotFile
  task: TaskFile
  /** The board the sketch is for. */
  board: string
  sketch: string
  /** The sketch already compiled, so the example runs without the Arduino toolchain. */
  hex: string
  /** The build spec it was made from, for a robot of the person's own. */
  spec?: Spec | undefined
}

const json = import.meta.glob<unknown>(['../../examples/*/*.json', '../../tasks/*.json'], { eager: true, import: 'default' })
const text = import.meta.glob<string>(['../../examples/*/*.ino', '../../examples/*/*.hex'], { eager: true, import: 'default', query: '?raw' })

function need<T>(files: Record<string, T>, path: string): T {
  const found = files[`../../${path}`]
  if (found === undefined) throw new Error(`There is no ${path}`)
  return found
}

/** The worlds a robot can be tried in. The one with nothing in it comes first. */
export const TASKS: TaskFile[] = Object.keys(json).filter((path) => /\/tasks\//.test(path)).map((path) => TaskFile.parse(json[path]))
  .sort((a, b) => a.goals.length - b.goals.length || a.title.localeCompare(b.title))

/** Every folder in examples/ that has an example.json, so adding one needs no change here. */
export const EXAMPLES: Example[] = Object.keys(json)
  .flatMap((path) => /examples\/([^/]+)\/example\.json$/.exec(path)?.[1] ?? [])
  .map((id) => {
    const { name, task, order } = ExampleFile.parse(need(json, `examples/${id}/example.json`))
    const robot = RobotFile.parse(need(json, `examples/${id}/robot.json`))
    const [board, sketch] = Object.entries(robot.firmware)[0] ?? []
    if (!board || !sketch) throw new Error(`${id} has no sketch, and an example needs one`)
    return {
      order, id, name, robot, board, task: TaskFile.parse(need(json, `tasks/${task}.json`)),
      sketch: need(text, `examples/${id}/${sketch}`).replaceAll('\r\n', '\n'), hex: need(text, `examples/${id}/${sketch.replace(/\.ino$/, '.hex')}`),
    }
  })
  .sort((a, b) => a.order - b.order)
