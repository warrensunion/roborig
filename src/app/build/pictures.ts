// A small picture of each part for the drawer, drawn once from the part itself.
import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { assemble } from '../../core/assembly.ts'
import type { PartFile } from '../../core/format.ts'
import { compose, type Pose } from '../../core/math.ts'
import { solid } from '../stage/solids.ts'
import { emptyRobot } from './robot.ts'

const [WIDE, HIGH] = [184, 128]
const FROM = new THREE.Vector3(-0.8, -1, 0.8).normalize()
/** The renderer is let go of after this long with nothing to draw, because a browser only allows so many. */
const REST_MS = 2000

const made = new WeakMap<PartFile, string>()
const waiting = new Map<PartFile, Set<(url: string) => void>>()
let studio: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function open(): NonNullable<typeof studio> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setSize(WIDE, HIGH)
  renderer.toneMapping = THREE.NeutralToneMapping
  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.65
  pmrem.dispose()
  const sun = new THREE.DirectionalLight('#fff4e4', 2.4)
  sun.position.set(-0.6, -0.7, 1.4)
  scene.add(sun)
  const camera = new THREE.PerspectiveCamera(24, WIDE / HIGH, 0.001, 20)
  camera.up.set(0, 0, 1)
  return { renderer, scene, camera }
}

function draw(part: PartFile): string {
  const { renderer, scene, camera } = (studio ??= open())
  const group = new THREE.Group()
  const poses = new Map<string, Pose>()
  for (const b of assemble({ ...emptyRobot('one'), root: 'it', parts: { it: { part: part.id } } }, new Map([[part.id, part]])).bodies) {
    const pose = b.parent ? compose(poses.get(b.parent)!, b.pose) : b.pose
    poses.set(b.name, pose)
    const body = new THREE.Group()
    for (const s of b.body.shapes) body.add(...solid(s))
    body.position.set(...pose.pos)
    body.quaternion.set(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0])
    group.add(body)
  }
  const ball = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere())
  camera.position.copy(ball.center).addScaledVector(FROM, (ball.radius / Math.sin((camera.fov * Math.PI) / 360)) * 0.86)
  camera.lookAt(ball.center)
  scene.add(group)
  renderer.render(scene, camera)
  const url = renderer.domElement.toDataURL()
  scene.remove(group)
  group.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose())
  return url
}

/** One at a time, so the page never waits for all of them. */
function next(): void {
  timer = null
  const [first] = waiting
  if (!first) {
    timer = setTimeout(() => {
      timer = null
      if (waiting.size) return next()
      studio?.renderer.dispose()
      studio?.renderer.forceContextLoss()
      studio = null
    }, REST_MS)
    return
  }
  const [part, tell] = first
  waiting.delete(part)
  try {
    const url = draw(part)
    made.set(part, url)
    for (const t of tell) t(url)
  } catch {
    // The card still has its name.
  }
  timer = setTimeout(next, 0)
}

/** Null until it's drawn. */
export function usePicture(part: PartFile): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const now = made.get(part) ?? null
    setUrl(now)
    if (now) return
    const tell = waiting.get(part) ?? new Set()
    waiting.set(part, tell.add(setUrl))
    if (timer) clearTimeout(timer)
    timer = setTimeout(next, 0)
    return () => void tell.delete(setUrl)
  }, [part])
  return made.get(part) ?? url
}
