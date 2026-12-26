// Draws each wire as a tube between the two pins it joins, and keeps it there when a part moves.
import * as THREE from 'three'
import type { Assembly } from '../../core/assembly.ts'
import type { Wire } from '../build/robot.ts'
import { material } from './solids.ts'

interface End { body: string; point: THREE.Vector3; out: THREE.Vector3 }
export interface Ends { from: THREE.Vector3; fromOut: THREE.Vector3; to: THREE.Vector3; toOut: THREE.Vector3 }

const ALONG = 28
const ROUND = 7
const RADIUS = 0.00085
const CHOSEN = '#ffb01f'
/** A pin leaves a mark where it's drawn, and wires keep off it. */
export const PIN_MARK = 1

/** Where a pin is on its body, and which way a wire leaves it. */
export function endAt(assembly: Assembly, ref: string): End | null {
  const dot = ref.indexOf('.')
  const instance = ref.slice(0, dot)
  const pin = assembly.parts.get(instance)?.pins.find((p) => p.id === ref.slice(dot + 1))
  const body = assembly.bodies.find((b) => b.instance === instance)
  if (!pin?.pos || !body) return null
  const point = new THREE.Vector3(...pin.pos)
  // Header pins point up from a flat board. On anything else, leave by the nearest side.
  const size = new THREE.Box3()
  for (const s of body.body.shapes) {
    const half = s.type === 'box' ? new THREE.Vector3(...s.size).multiplyScalar(0.5) : new THREE.Vector3().setScalar(s.type === 'mesh' ? 0.01 : s.radius)
    const centre = new THREE.Vector3(...s.pos)
    size.expandByPoint(centre.clone().sub(half)).expandByPoint(centre.clone().add(half))
  }
  const rel = point.clone().sub(size.getCenter(new THREE.Vector3())).divide(size.getSize(new THREE.Vector3()))
  const axis = isFlat(size) ? 'z' : (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(rel[b]) > Math.abs(rel[a]) ? b : a))
  const out = new THREE.Vector3()
  out[axis] = Math.sign(rel[axis]) || 1
  return { body: body.name, point, out }
}

const isFlat = (box: THREE.Box3) => {
  const s = box.getSize(new THREE.Vector3())
  return s.z < 0.35 * Math.min(s.x, s.y)
}

/** The same look as the parts, but never drawn over a pin. */
const looks = new Map<string, THREE.MeshStandardMaterial>()
function lookOf(color: string, chosen: boolean): THREE.MeshStandardMaterial {
  const key = `${color} ${chosen}`
  let m = looks.get(key)
  if (!m) {
    m = (material(color, 'plastic') as THREE.MeshStandardMaterial).clone()
    m.stencilWrite = true
    m.stencilRef = PIN_MARK
    m.stencilFunc = THREE.NotEqualStencilFunc
    if (chosen) m.emissive.set(CHOSEN).multiplyScalar(0.45)
    looks.set(key, m)
  }
  return m
}
const plugShape = new THREE.CylinderGeometry(0.0012, 0.0012, 0.007, 8)
const UP = new THREE.Vector3(0, 1, 0)

/** One wire. Its tube is bent again in place, which is cheap enough to do on every frame. */
export class Cable {
  readonly group = new THREE.Group()
  /** Points along its middle, for telling what the pointer is on. */
  readonly middle = Array.from({ length: ALONG + 1 }, () => new THREE.Vector3())
  private readonly tube: THREE.Mesh<THREE.BufferGeometry, THREE.Material>
  private readonly plugs: THREE.Mesh[]
  private readonly spread: number
  private color: string
  private chosen = false
  private last: Ends | null = null

  constructor(color: string, order: number, plugs = true) {
    this.color = color
    // A little spread, so a bundle reads as separate wires.
    this.spread = ((order * 7) % 5) / 5
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ALONG + 1) * ROUND * 3), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((ALONG + 1) * ROUND * 3), 3))
    const index: number[] = []
    for (let i = 0; i < ALONG; i++) for (let k = 0; k < ROUND; k++) {
      const [a, b] = [i * ROUND + k, i * ROUND + ((k + 1) % ROUND)]
      index.push(a, b, a + ROUND, b, b + ROUND, a + ROUND)
    }
    g.setIndex(index)
    this.tube = new THREE.Mesh(g, lookOf(color, false))
    this.tube.castShadow = true
    // It changes shape all the time, so the box round it would always be out of date.
    this.tube.frustumCulled = false
    this.plugs = plugs ? [0, 1].map(() => new THREE.Mesh(plugShape, lookOf('#17181a', false))) : []
    for (const p of this.plugs) p.castShadow = true
    this.group.add(this.tube, ...this.plugs)
    for (const o of this.group.children) {
      o.renderOrder = 2
      // Too thin to hit. What's clicked is worked out from where it runs on the screen.
      o.raycast = () => {}
    }
  }

  look(color: string, chosen: boolean): void {
    if (color === this.color && chosen === this.chosen) return
    this.color = color
    this.tube.material = lookOf(color, chosen)
    if (chosen !== this.chosen) {
      this.chosen = chosen
      if (this.last) this.bend(this.last)
    }
  }

  /** False if its ends are where they were. */
  update(ends: Ends): boolean {
    const l = this.last
    if (l && l.from.distanceToSquared(ends.from) + l.to.distanceToSquared(ends.to) + l.fromOut.distanceToSquared(ends.fromOut) + l.toOut.distanceToSquared(ends.toOut) < 1e-12) return false
    this.last = ends
    this.bend(ends)
    return true
  }

  private bend({ from, fromOut, to, toOut }: Ends): void {
    const span = from.distanceTo(to)
    const reach = 0.012 + span * (0.22 + 0.12 * this.spread)
    const curve = new THREE.CubicBezierCurve3(from, from.clone().addScaledVector(fromOut, reach), to.clone().addScaledVector(toOut, reach), to)
    const [position, normal] = [this.tube.geometry.attributes.position!, this.tube.geometry.attributes.normal!]
    const radius = RADIUS * (this.chosen ? 1.7 : 1)
    const across = new THREE.Vector3()
    const [way, other, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    for (let i = 0; i <= ALONG; i++) {
      const p = curve.getPoint(i / ALONG, this.middle[i])
      curve.getTangent(i / ALONG, way)
      if (!i) across.set(...(Math.abs(way.x) < 0.9 ? [1, 0, 0] : [0, 1, 0]) as [number, number, number])
      // Carried along from the last ring, so the tube never twists.
      across.addScaledVector(way, -across.dot(way)).normalize()
      other.crossVectors(way, across)
      for (let k = 0; k < ROUND; k++) {
        const a = (k / ROUND) * Math.PI * 2
        n.copy(across).multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a))
        normal.setXYZ(i * ROUND + k, n.x, n.y, n.z)
        position.setXYZ(i * ROUND + k, p.x + n.x * radius, p.y + n.y * radius, p.z + n.z * radius)
      }
    }
    position.needsUpdate = normal.needsUpdate = true
    ;[[from, fromOut], [to, toOut]].forEach(([at, out], i) => {
      this.plugs[i]?.position.copy(at!).addScaledVector(out!, 0.003)
      this.plugs[i]?.quaternion.setFromUnitVectors(UP, out!)
    })
  }

  dispose(): void {
    this.tube.geometry.dispose()
  }
}

/** Every wire on the robot. They go about with its first body, so driving moves them all at once. */
export class Wires {
  readonly group = new THREE.Group()
  /** `nth` is its place among the robot's wires: one to a pin that isn't drawn has no cable. */
  readonly cables: { wire: Wire; nth: number; cable: Cable; ends: [End, End] }[]
  private readonly root: THREE.Object3D | null
  private readonly bodies: ReadonlyMap<string, THREE.Object3D>

  constructor(assembly: Assembly, bodies: ReadonlyMap<string, THREE.Object3D>, root: THREE.Object3D | null, colors: readonly string[]) {
    this.root = root
    this.bodies = bodies
    this.cables = assembly.robot.wires.flatMap((wire, i) => {
      const [a, b] = [endAt(assembly, wire.from), endAt(assembly, wire.to)]
      return a && b ? [{ wire, nth: i, cable: new Cable(colors[i]!, i), ends: [a, b] as [End, End] }] : []
    })
    for (const { cable } of this.cables) this.group.add(cable.group)
    this.update()
  }

  /** Bends every wire whose ends have moved against each other. */
  update(): void {
    if (!this.root) return
    this.root.updateWorldMatrix(true, false)
    this.group.position.copy(this.root.position)
    this.group.quaternion.copy(this.root.quaternion)
    const toRoot = this.root.matrixWorld.clone().invert()
    const at = new Map<string, THREE.Matrix4>()
    const place = ({ body, point, out }: End) => {
      let m = at.get(body)
      if (!m) {
        const o = this.bodies.get(body)!
        o.updateWorldMatrix(true, false)
        at.set(body, (m = toRoot.clone().multiply(o.matrixWorld)))
      }
      return [point.clone().applyMatrix4(m), out.clone().transformDirection(m)] as const
    }
    for (const { cable, ends } of this.cables) {
      const [[from, fromOut], [to, toOut]] = [place(ends[0]), place(ends[1])]
      cable.update({ from, fromOut, to, toOut })
    }
  }

  choose(chosen: Wire | null, colors: readonly string[]): void {
    this.cables.forEach(({ wire, nth, cable }) => cable.look(colors[nth]!, chosen !== null && wire.from === chosen.from && wire.to === chosen.to))
  }

  dispose(): void {
    for (const { cable } of this.cables) cable.dispose()
  }
}
