import { useEffect, useRef } from 'react'
import type { Wire } from './build/robot.ts'
import type { Session } from './session.ts'
import type { Building } from './stage/building.ts'
import { StageScene } from './stage/scene.ts'

interface Props {
  session: Session
  picked: string | null
  wire: Wire | null
  /** Set while the robot can be changed by hand. */
  building: Building | null
  onPick: (instance: string | null) => void
  onPickWire: (wire: Wire) => void
  /** Hands over the view, for looking at things and carrying parts in. */
  onScene: (scene: StageScene | null) => void
}

export function Stage({ session, picked, wire, building, onPick, onPickWire, onScene }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<StageScene | null>(null)

  useEffect(() => {
    const s = (scene.current = new StageScene(host.current!))
    s.onPick = onPick
    s.onPickWire = onPickWire
    session.onLoaded = (loaded) => s.load(loaded)
    session.onPoses = (poses, traces) => {
      s.setPoses(poses)
      const sonar = traces.probes.findIndex((p) => p.id.endsWith('.distance'))
      if (sonar >= 0) s.setSonar(traces.latest(sonar) ?? 0)
      traces.probes.forEach(({ id }, i) => id.endsWith('.light') && s.setLight(id.slice(0, id.indexOf('.')), traces.latest(i) ?? 0))
    }
    session.onArrange = (arranging) => s.arrange(arranging)
    s.arrange(session.arranging)
    session.replayLoaded()
    onScene(s)
    return () => {
      session.onLoaded = session.onPoses = session.onArrange = null
      onScene(null)
      s.dispose()
    }
  }, [session, onPick, onPickWire, onScene])

  useEffect(() => scene.current?.select(picked), [picked])
  useEffect(() => scene.current?.selectWire(wire), [wire])
  useEffect(() => scene.current?.build(building), [building])

  return <div className="stage-view" ref={host} />
}
