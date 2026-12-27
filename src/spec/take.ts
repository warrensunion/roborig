// What a person's files and answers do to the robot on the bench. Reading a file or making a part takes a moment, and they
// can do other things meanwhile, so each of these starts from the bench as it is now.
import { boardOf } from '../app/build/robot.ts'
import { TASKS } from '../app/examples.ts'
import type { Session } from '../app/session.ts'
import { bring, wentWith } from './compare.ts'
import { planFor, withSources, type Source } from './spec.ts'
import { listOf } from './words.ts'
import type { PartLibrary } from '../core/assembly.ts'
import type { RobotFile } from '../core/format.ts'
import { nameOf } from '../cad/import/mount.ts'

/** Puts a spec's robot on the bench, or with `add`, adds to the one that's there. Returns anything a person should know about it. */
export function take(session: Session, sources: readonly Source[], add: boolean): string | null {
  if (!sources.length) return null
  const { library, robot, custom, spec: was, sketch, example } = session.get()
  const onto = add ? was : null
  const next = withSources(onto, sources, library, TASKS)
  const { plan } = planFor(next.sources, library, TASKS, next.answers)
  if (!onto) {
    if (!plan.findings.length) throw new Error('That’s only a sketch. Open it together with the spec it goes with, or on its own with “Open a file” in Build')
    const used = new Set(Object.values(plan.robot.parts).map((p) => p.part))
    void session.openProject({ robot: plan.robot, parts: custom.filter((p) => used.has(p.id)), task: plan.task, sketch: plan.sketch }, next)
    return null
  }
  const before = planFor(onto.sources, library, TASKS, onto.answers).plan
  const brought = bring(robot, before.robot, plan.robot, library)
  session.setSpec(next, { robot: brought, task: plan.task !== before.task ? plan.task : null })
  const lost = sayLost(robot, before.robot, plan.robot, brought, library)
  // The same code as before is no reason to lose what they've done to it since.
  if (plan.sketch === null || plan.sketch === before.sketch) return lost && `${lost} ${UNDO}`
  const theirs = sketch !== plan.sketch && sketch !== (before.sketch ?? example.sketch)
  session.openSketch(plan.sketch)
  // The same as when it comes with the spec.
  if (boardOf(brought, library)) void session.upload(false)
  const said = [lost, theirs ? 'Your changes to the program were replaced by the one in your file.' : null].filter(Boolean)
  return said.length ? `${said.join(' ')} ${UNDO}` : null
}
const UNDO = 'Undo brings them back.'

/** What a person had added by hand that's gone, because what it was on is. */
function sayLost(robot: RobotFile, was: RobotFile, next: RobotFile, brought: RobotFile, library: PartLibrary): string | null {
  const { parts, wires } = wentWith(robot, was, next, brought)
  const names = parts.map((i) => nameOf(robot, library, i))
  const lost = [...names, ...(wires ? [`${wires} ${wires === 1 ? 'wire' : 'wires'}`] : [])]
  return lost.length ? `What you’d added yourself went with the parts it was on: ${listOf(lost, 6)}.` : null
}

/** `old` is the library from before a part was made for this answer. Its name alone could match the line now. */
export function takeAnswer(session: Session, key: string, value: string, old = session.get().library): string | null {
  const { spec, library, robot } = session.get()
  if (!spec) return null
  const answers = { ...spec.answers, [key]: value }
  // The front it had before may point up now.
  if (key === 'cad up') delete answers['cad front']
  const before = planFor(spec.sources, old, TASKS, spec.answers).plan
  const after = planFor(spec.sources, library, TASKS, answers).plan
  const brought = bring(robot, before.robot, after.robot, library)
  session.setSpec({ ...spec, answers }, { robot: brought })
  const lost = sayLost(robot, before.robot, after.robot, brought, library)
  return lost && `${lost} ${UNDO}`
}
