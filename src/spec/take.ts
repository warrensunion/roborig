// What a person's files and answers do to the robot on the bench. Reading a file or making a part takes a moment, and they
// can do other things meanwhile, so each of these starts from the bench as it is now.
import { boardOf } from '../app/build/robot.ts'
import { TASKS } from '../app/examples.ts'
import type { Session } from '../app/session.ts'
import { bring } from './compare.ts'
import { planFor, withSource, type Source, type Spec } from './spec.ts'

/** Puts a spec's robot on the bench, or with `add`, adds to the one that's there. Returns anything a person should know about it. */
export function take(session: Session, sources: readonly Source[], add: boolean): string | null {
  if (!sources.length) return null
  const { library, robot, custom, spec: was, sketch, example } = session.get()
  const onto = add ? was : null
  const next = sources.reduce<Spec | null>(withSource, onto)!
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
  // The same code as before is no reason to lose what they've done to it since.
  if (plan.sketch === null || plan.sketch === before.sketch) return null
  const theirs = sketch !== plan.sketch && sketch !== (before.sketch ?? example.sketch)
  session.openSketch(plan.sketch)
  // The same as when it comes with the spec.
  if (boardOf(brought, library)) void session.upload(false)
  return theirs ? 'Your changes to the program were replaced by the one in your file. Undo brings them back.' : null
}

/** `old` is the library from before a part was made for this answer. Its name alone could match the line now. */
export function takeAnswer(session: Session, key: string, value: string, old = session.get().library): void {
  const { spec, library, robot } = session.get()
  if (!spec) return
  const answers = { ...spec.answers, [key]: value }
  // The front it had before may point up now.
  if (key === 'cad up') delete answers['cad front']
  const before = planFor(spec.sources, old, TASKS, spec.answers).plan
  const after = planFor(spec.sources, library, TASKS, answers).plan
  session.setSpec({ ...spec, answers }, { robot: bring(robot, before.robot, after.robot, library) })
}
