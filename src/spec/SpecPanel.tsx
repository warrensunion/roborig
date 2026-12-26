// A person's build spec, beside the robot it describes. They open one here, and then see every line of it next to what it
// became, with a question wherever the spec didn't say enough.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Material } from '../core/format.ts'
import type { Session, State } from '../app/session.ts'
import type { StageScene } from '../app/stage/scene.ts'
import type { Build } from '../app/build/useBuild.ts'
import { boardOf } from '../app/build/robot.ts'
import { TASKS } from '../app/examples.ts'
import { bring } from './compare.ts'
import { makeFrom, openFile } from './job.ts'
import { Lines } from './Lines.tsx'
import { askClaude, readText, type Read } from './open.ts'
import { MAKE } from './settle.ts'
import { planFor, withSource, type Source, type Spec } from './spec.ts'
import { Start } from './Start.tsx'
import { the } from './words.ts'
import '../app/steps.css'
import './spec.css'

interface Props { session: Session; state: State; build: Build; scene: StageScene | null; open: boolean; onSketch: () => void }
type Prose = Extract<Read, { kind: 'prose' }>

export default function SpecPanel({ session, state, build, scene, open, onSketch }: Props) {
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [prose, setProse] = useState<Prose | null>(null)
  const [over, setOver] = useState(false)
  /** Whether they asked for another spec while one is open. */
  const [again, setAgain] = useState(false)
  const { id } = state.example
  const spec = again ? null : state.spec
  const now = useRef(id)
  now.current = id
  useEffect(() => {
    setProblem(null)
    setAgain(false)
  }, [id])

  /** Puts a spec's robot on the bench, or adds to the one that's there. */
  const take = useCallback((sources: readonly Source[], onto: Spec | null) => {
    if (!sources.length) return
    const next = sources.reduce<Spec | null>(withSource, onto)!
    const { library, robot, custom } = session.get()
    const { plan } = planFor(next.sources, library, TASKS, next.answers)
    if (onto) {
      const before = planFor(onto.sources, library, TASKS, onto.answers).plan
      const brought = bring(robot, before.robot, plan.robot, library)
      session.setSpec(next, { robot: brought, task: plan.task !== before.task ? plan.task : null })
      const sketch = sources.find((s) => s.kind === 'written' && s.draft.sketch)
      if (sketch?.kind === 'written') {
        session.openSketch(sketch.draft.sketch!)
        // The same as when it comes with the spec.
        if (boardOf(brought, library)) void session.upload(false)
      }
      return
    }
    if (!plan.findings.length) throw new Error('That’s only a sketch. Open it together with the spec it goes with, or on its own with “Open a file” in Build')
    const used = new Set(Object.values(plan.robot.parts).map((p) => p.part))
    void session.openProject({ robot: plan.robot, parts: custom.filter((p) => used.has(p.id)), task: plan.task, sketch: plan.sketch }, next)
  }, [session])

  const tried = useCallback(async (what: string, how: () => Promise<void> | void) => {
    setProblem(null)
    setBusy(what)
    try {
      await how()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }, [])

  const read = (files: readonly File[]) => {
    if (!files.length || busy) return
    const [started, onto] = [id, spec]
    void tried(`Reading ${files.length > 1 ? `${files.length} files` : files[0]!.name}…`, async () => {
      const got: Source[] = []
      setProse(null)
      for (const f of files) {
        const r = await openFile(f)
        if (r.kind === 'prose') setProse(r)
        else got.push(r)
      }
      // They may have opened another robot while it was being read.
      if (now.current === started) take(got, onto)
    })
  }
  const paste = (text: string) => void tried('Reading…', () => {
    const r = readText(text)
    if (r.kind === 'written') take([r], spec)
    else if (r.kind === 'prose') setProse(r)
  })

  const answer = (key: string, value: string, piece: number | null, name: string) => {
    const from = state.spec
    if (!from || busy) return
    /** `old` is the library from before a part was made for this. Its name alone could match the line now. */
    const settleOn = (value: string, old = session.get().library) => {
      const { library, robot } = session.get()
      const answers = { ...from.answers, [key]: value }
      // The front it had before may point up now.
      if (key === 'cad up') delete answers['cad front']
      const before = planFor(from.sources, old, TASKS, from.answers).plan
      const after = planFor(from.sources, library, TASKS, answers).plan
      const brought = bring(robot, before.robot, after.robot, library)
      session.setSpec({ ...from, answers }, { robot: brought })
    }
    if (!value.startsWith(MAKE)) return void tried('Working…', () => settleOn(value))
    const cad = from.sources.find((s) => s.kind === 'cad')
    void tried(`Making ${the(name)}…`, async () => {
      const started = id
      const { library } = session.get()
      const { stand } = planFor(from.sources, library, TASKS, from.answers)
      if (!cad || piece === null || !stand) return
      const { part } = await makeFrom(cad.file, piece, stand, name, value.slice(MAKE.length) as Material, library)
      if (now.current !== started) return
      session.addPart(part)
      settleOn(part.id, library)
    })
  }

  // A file dropped just outside the panel would otherwise make the browser leave the page to show it.
  useEffect(() => {
    if (!open) return
    const ignore = (e: DragEvent) => e.preventDefault()
    addEventListener('dragover', ignore)
    addEventListener('drop', ignore)
    return () => {
      removeEventListener('dragover', ignore)
      removeEventListener('drop', ignore)
    }
  }, [open])

  return (
    <section
      className="panel spec" aria-label="Build spec" hidden={!open} data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        read([...e.dataTransfer.files])
      }}
    >
      <p className="spec-busy" role="status">{busy}</p>
      {problem && <p className="import-error" role="alert">{/[.?!]$/.test(problem) ? problem : `${problem}.`}</p>}
      {prose && <Prose prose={prose} onClose={() => setProse(null)} />}
      {spec ? <Lines key={id} session={session} state={state} spec={spec} build={build} scene={scene} busy={!!busy} onAnswer={answer} onFiles={read} onAnother={() => setAgain(true)} onSentences={(file) => setProse({ kind: 'prose', file, what: 'partly written in sentences' })} onProblem={setProblem} onSketch={onSketch} />
        : <Start onFiles={read} onText={paste} busy={!!busy} onBack={again ? () => setAgain(false) : null} />}
    </section>
  )
}

/** For a spec only a person or a model could read. */
function Prose({ prose: { file, what }, onClose }: { prose: Prose; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = askClaude(file)
  return (
    <section className="spec-prose" aria-label="Ask Claude Code">
      <header><h2>This one needs Claude Code</h2><button type="button" className="plain" aria-label="Close" onClick={onClose}>×</button></header>
      <p>{file === 'what you pasted' ? 'That' : file} is {what}, and RoboRig only reads lists and tables by itself. Claude Code can copy it into RoboRig’s layout on your own plan. Start it in the RoboRig folder, where it finds the tools for this, and give it this request:</p>
      <pre tabIndex={0}>{text}</pre>
      <p><button type="button" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copied' : 'Copy the request'}</button> Then open the file it writes here, and check it against your own.</p>
    </section>
  )
}
