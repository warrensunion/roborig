// Building by hand in the 3D view: dragging parts from place to place, and running wires from pin to pin.
import * as THREE from 'three'
import { goesThrough } from '../../cad/import/clash.ts'
import { branch, nameOf, posesOf } from '../../cad/import/mount.ts'
import type { WiringProblem } from '../../circuits/check.ts'
import { assemble, type Assembly, type PartLibrary } from '../../core/assembly.ts'
import type { PartFile, RobotFile, Vec3 } from '../../core/format.ts'
import { compose, invert, type Pose } from '../../core/math.ts'
import { addPart, emptyRobot, isEmpty, movePart, type Spot } from '../build/robot.ts'
import { needs, seatsFor } from '../build/seats.ts'
import { pinName, wiresAt } from '../build/wires.ts'
import { Marks } from './marks.ts'
import { Pins } from './pins.ts'
import { aim, hold, toScreen, type Place, type Pointer } from './snap.ts'
import type { Shapes } from './solids.ts'
import { Cable, type Wires } from './wires.ts'

/** What the page wants from the view while someone builds, and what it wants to hear. */
export interface Building {
  /** Parts only move while the robot waits at the start. */
  movable: boolean
  /** The pin a new wire starts from. */
  from: string | null
  problems: readonly WiringProblem[]
  onPin: (ref: string) => void
  onJoin: (from: string, to: string) => void
  /** With nothing to sit on, it's the first part. */
  onAdd: (part: PartFile, spot: Spot | null) => void
  onMove: (instance: string, spot: Spot) => void
  /** Dropped on the parts drawer. */
  onReturn: (instance: string) => void
}

/** The robot as it's drawn. */
export interface Drawn {
  id: string
  robot: RobotFile
  library: PartLibrary
  assembly: Assembly
  bodies: ReadonlyMap<string, THREE.Object3D>
  root: THREE.Object3D | null
  wires: Wires
  /** The colour each wire is drawn in. */
  colors: readonly string[]
}

/** What building needs from the 3D view. */
export interface Ground {
  readonly host: HTMLElement
  readonly canvas: HTMLCanvasElement
  readonly camera: THREE.PerspectiveCamera
  readonly overlay: THREE.Group
  readonly shapes: Shapes
  /** What the camera turns about. */
  readonly middle: THREE.Vector3
  /** The robot part under the pointer, and exactly where. */
  partAt: (e: { clientX: number; clientY: number }) => { instance: string; at: THREE.Vector3 } | null
  /** Whether something solid is between the camera and there. */
  hidden: (point: THREE.Vector3) => boolean
  /** Whether dragging turns the view. */
  turning: (on: boolean) => void
  /** Where a new part's bodies are as they're let go, so they carry on from there. */
  arrive: (from: ReadonlyMap<string, Pose>) => void
  /** Lowers the bench this far, in metres, to show what goes under the robot. */
  sink: (by: number) => void
  redraw: () => void
}

/** How far the pointer has to go before it's a drag, in pixels. */
const DRAG = 4
const NEAR_PIN = 13
/** How far a mark stands off its pin, how big it is, and the room its words take, in pixels. */
const STEM = 24
const MARK = 20
const WORDS = 235
/** Pixels at the top of the view that the names of the robots cover. */
const MASTHEAD = 56
const calm = matchMedia('(prefers-reduced-motion: reduce)')

interface Carried {
  part: PartFile
  /** Null for one that isn't on the robot yet. */
  instance: string | null
  /** What moves, and where each piece is from the first one. */
  pieces: { object: THREE.Object3D; name: string; from: THREE.Matrix4; /** The space it takes, from its own middle. */ box: THREE.Box3 }[]
  /** Where it's held, from its first body. */
  grab: THREE.Vector3
  places: Place[]
  turn: number
  under: boolean
  spot: Spot | null
  /** Where each piece was, to go back to. */
  home: Map<THREE.Object3D, THREE.Matrix4>
  goal: Map<THREE.Object3D, THREE.Matrix4>
  /** Holds a new part's pieces. */
  ghost: THREE.Group | null
  pointerId: number
}
type Drag =
  | { kind: 'pressed'; instance: string; at: THREE.Vector3; x: number; y: number; pointerId: number }
  | ({ kind: 'part' } & Carried)
  | { kind: 'wire'; from: string; x: number; y: number; far: boolean; pointerId: number }

const poseOf = (o: THREE.Object3D): Pose => ({ pos: o.position.toArray(), quat: [o.quaternion.w, o.quaternion.x, o.quaternion.y, o.quaternion.z] })
const matrixOf = ({ pos, quat }: Pose) => new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion(quat[1], quat[2], quat[3], quat[0]), new THREE.Vector3(1, 1, 1))

/** The space a piece takes, from its own middle, wherever it is now. */
function ownBox(object: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3()
  for (const m of object.children) if (m instanceof THREE.Mesh && !m.userData.beam) {
    const { geometry } = m as THREE.Mesh
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    m.updateMatrix()
    box.union(geometry.boundingBox!.clone().applyMatrix4(m.matrix))
  }
  return box
}
const corners = ({ min, max }: THREE.Box3) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z))
/** How low the part in hand will reach where it's going. */
const lowest = (c: Carried) => Math.min(...c.pieces.map(({ object, box }) => box.clone().applyMatrix4(c.goal.get(object)!).min.z))

export class Builder {
  private readonly ground: Ground
  private readonly marks = new Marks()
  private readonly tip = document.createElement('div')
  private readonly notes = document.createElement('div')
  private set: Building
  private drawn: Drawn | null = null
  private pins: Pins | null = null
  private drag: Drag | null = null
  /** The wire in hand. */
  private loose: Cable | null = null
  private near: string | null = null
  private pointer: { clientX: number; clientY: number } | null = null
  private last = 0

  constructor(ground: Ground, set: Building) {
    this.ground = ground
    this.set = set
    this.tip.className = 'stage-tip'
    this.tip.hidden = true
    this.notes.className = 'pin-notes'
    ground.host.append(this.notes, this.tip)
    ground.overlay.add(this.marks.group)
    addEventListener('pointermove', this.onMove)
    addEventListener('pointerup', this.onUp)
    addEventListener('pointercancel', this.onCancel)
    addEventListener('keydown', this.onKey, { capture: true })
  }

  update(set: Building): void {
    const { from, problems, movable } = this.set
    this.set = set
    if (!set.movable && this.drag) this.cancel()
    if (from !== set.from || movable !== set.movable) this.aimWire()
    if (problems !== set.problems || movable !== set.movable) this.writeNotes()
    this.paint()
  }

  /** Called whenever the robot is drawn afresh. Its parts may be anywhere yet, so `moved` follows. */
  load(drawn: Drawn): void {
    // What was pressed may be gone.
    if (this.drag && this.drag.kind !== 'wire') this.end()
    this.drawn = drawn
    if (this.pins) this.ground.overlay.remove(this.pins.points)
    this.pins?.dispose()
    this.pins = new Pins(drawn.assembly, drawn.bodies)
    this.ground.overlay.add(this.pins.points)
    this.near = null
    this.writeNotes()
    this.aimWire()
    this.paint()
  }
  pinPlace(ref: string): THREE.Vector3 | null {
    return this.pins?.places.find((p) => p.ref === ref)?.at.clone() ?? null
  }
  /** After parts have moved in the view. */
  moved(): void {
    this.pins?.update()
  }

  private paint(): void {
    if (!this.pins || !this.drawn) return
    this.pins.points.visible = this.set.movable && this.drag?.kind !== 'part'
    const wired = new Map<string, string>()
    this.drawn.robot.wires.forEach((w, i) => {
      for (const ref of [w.from, w.to]) wired.set(ref, this.drawn!.colors[i]!)
    })
    const trouble = new Map<string, 'warning' | 'fault'>()
    for (const p of this.set.problems) for (const ref of p.pins) if (trouble.get(ref) !== 'fault') trouble.set(ref, p.severity)
    const from = this.source
    this.pins.paint(wired, trouble, new Set([this.near, from].filter((r) => r !== null)))
    this.ground.redraw()
  }

  private at(e: { clientX: number; clientY: number }): Pointer {
    const box = this.ground.canvas.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top, camera: this.ground.camera, wide: box.width, high: box.height }
  }
  private rayAt({ x, y, wide, high, camera }: Pointer): THREE.Ray {
    const caster = new THREE.Raycaster()
    caster.setFromCamera(new THREE.Vector2((x / wide) * 2 - 1, 1 - (y / high) * 2), camera)
    return caster.ray
  }
  private over(e: { clientX: number; clientY: number }): boolean {
    const { x, y, wide, high } = this.at(e)
    return x >= 0 && y >= 0 && x <= wide && y <= high
  }

  /** The pin nearest the pointer, if it's close and can be seen. */
  private pinAt(e: { clientX: number; clientY: number }): string | null {
    if (!this.pins || !this.set.movable) return null
    const pointer = this.at(e)
    const close = this.pins.places.map((p) => {
      const q = toScreen(p.at, pointer)
      return { p, far: q.ahead ? Math.hypot(q.x - pointer.x, q.y - pointer.y) : Infinity }
    }).filter((c) => c.far < NEAR_PIN).sort((a, b) => a.far - b.far)
    return close.slice(0, 5).find(({ p }) => !this.ground.hidden(p.at))?.p.ref ?? null
  }

  /** Whether this piece goes where the pointer says for now, and not where the simulation does. */
  holds(object: THREE.Object3D): boolean {
    return this.drag?.kind === 'part' && this.drag.goal.has(object)
  }

  /** What was pressed, if it was for building. The view shouldn't turn then. */
  press(e: PointerEvent): 'pin' | 'part' | null {
    if (e.button !== 0 || this.drag) return null
    const pin = this.pinAt(e)
    if (pin) {
      this.drag = { kind: 'wire', from: pin, x: e.clientX, y: e.clientY, far: false, pointerId: e.pointerId }
      this.ground.turning(false)
      return 'pin'
    }
    if (!this.set.movable || !this.drawn) return null
    const hit = this.ground.partAt(e)
    // Everything hangs from the first part, so dragging that turns the view like anywhere else.
    if (!hit || hit.instance === this.drawn.robot.root) return null
    this.drag = { kind: 'pressed', instance: hit.instance, at: hit.at, x: e.clientX, y: e.clientY, pointerId: e.pointerId }
    this.ground.turning(false)
    return 'part'
  }

  /** Picks up a part that isn't on the robot yet. */
  carry(part: PartFile, e: PointerEvent): void {
    if (this.drag || !this.set.movable || !this.drawn) return
    const { shapes } = this.ground
    const ghost = new THREE.Group()
    const alone = assemble({ ...emptyRobot('one'), root: 'it', parts: { it: { part: part.id } } }, new Map([[part.id, part]]))
    const poses = new Map<string, Pose>()
    const pieces = alone.bodies.map((b) => {
      const pose = b.parent ? compose(poses.get(b.parent)!, b.pose) : b.pose
      poses.set(b.name, pose)
      const object = new THREE.Group()
      for (const s of b.body.shapes) object.add(...shapes.meshes(s))
      const box = new THREE.Box3().setFromObject(object)
      object.applyMatrix4(matrixOf(pose))
      ghost.add(object)
      return { object, name: b.body.id, from: matrixOf(pose), box }
    })
    const grab = new THREE.Box3().setFromObject(ghost).getCenter(new THREE.Vector3())
    this.ground.overlay.add(ghost)
    this.lift({ part, instance: null, pieces, grab, ghost, pointerId: e.pointerId }, e)
  }

  private lift(c: Pick<Carried, 'part' | 'instance' | 'pieces' | 'grab' | 'ghost' | 'pointerId'>, e: PointerEvent): void {
    const { robot, library, root } = this.drawn!
    const turn = c.instance ? robot.mounts.find((m) => m.port.startsWith(`${c.instance}.`))!.turn : 0
    const places = root ? hold(robot, library, posesOf(robot, library), poseOf(root), c.part, seatsFor(robot, library, c.part, c.instance), c.grab.toArray() as Vec3) : []
    this.drag = { kind: 'part', ...c, places, turn, under: false, spot: null, goal: new Map(), home: new Map(c.pieces.map(({ object }) => [object, object.matrix.clone().compose(object.position, object.quaternion, object.scale)])) }
    this.ground.turning(false)
    this.marks.show(places)
    this.ground.host.dataset.carrying = ''
    this.follow(e)
    this.paint()
  }

  private pickUp({ instance, at, pointerId }: Extract<Drag, { kind: 'pressed' }>, e: PointerEvent): void {
    const { robot, library, assembly, bodies } = this.drawn!
    const own = branch(robot, instance)
    const moving = assembly.bodies.filter((b) => own.has(b.instance))
    const first = bodies.get(moving.find((b) => b.instance === instance)!.name)!
    first.updateWorldMatrix(true, false)
    const back = first.matrixWorld.clone().invert()
    const pieces = moving.map((b) => {
      const object = bodies.get(b.name)!
      object.updateWorldMatrix(true, false)
      return { object, name: b.name, from: back.clone().multiply(object.matrixWorld), box: ownBox(object) }
    })
    this.lift({ part: library.get(robot.parts[instance]!.part)!, instance, pieces, grab: at.clone().applyMatrix4(back), ghost: null, pointerId }, e)
  }

  /** Moves the part in hand to where the pointer is, or to the place it would go. */
  private follow(e: { clientX: number; clientY: number }): void {
    const c = this.drag
    if (c?.kind !== 'part' || !this.drawn) return
    const { robot, library, assembly, root } = this.drawn
    this.pointer = { clientX: e.clientX, clientY: e.clientY }
    const pointer = this.at(e)
    const inside = this.over(e)
    let spot = inside ? aim(c.places, pointer, { turn: c.turn, under: c.under, now: c.spot?.to ?? null }) : null
    let through: string[] = []
    if (spot && root) {
      try {
        const next = c.instance ? { robot: movePart(robot, library, c.instance, spot), instance: c.instance } : addPart(robot, library, c.part, spot)
        const poses = posesOf(next.robot, library)
        // What it hangs from may have changed, so everything is taken from the part that was first before.
        const home = compose(poseOf(root), invert(poses.get(assembly.bodies[0]!.name)!))
        for (const { object, name } of c.pieces) c.goal.set(object, matrixOf(compose(home, poses.get(c.instance ? name : `${next.instance}.${name}`)!)))
        through = goesThrough(next.robot, library, next.instance).map((i) => nameOf(next.robot, library, i))
        this.ground.sink(Math.max(0, 0.008 - lowest(c)))
      } catch {
        spot = null
      }
    }
    if (!spot) {
      this.ground.sink(0)
      const base = new THREE.Matrix4().makeRotationZ((c.turn * Math.PI) / 180)
      if (c.instance) base.extractRotation(c.home.get(c.pieces[0]!.object)!)
      const at = (p: THREE.Vector3) => {
        const m = base.clone().setPosition(p.sub(c.grab.clone().applyMatrix4(base)))
        for (const { object, from } of c.pieces) c.goal.set(object, m.clone().multiply(from))
      }
      at(new THREE.Vector3())
      // Carried a little above the bench, or facing the camera if that would be too far off.
      const { camera, middle } = this.ground
      const ray = this.rayAt(pointer)
      const level = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), lowest(c) - 0.02), new THREE.Vector3())
      const near = level && level.distanceTo(camera.position) < 1.8 * middle.distanceTo(camera.position)
      const p = near ? level : ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), middle), new THREE.Vector3())
      if (p) at(p)
    }
    c.spot = spot
    this.marks.here(spot?.to ?? null)
    this.ground.canvas.style.cursor = 'grabbing'
    this.say(e, ...this.words(c, inside, through))
    this.ground.redraw()
  }

  private words(c: Carried, inside: boolean, through: string[]): [string, string, 'warning' | null] {
    const { robot, library } = this.drawn!
    if (!inside) return c.instance ? ['Drop it on the parts to take it off', 'Esc puts it back', null] : [c.part.name, 'Drag it onto the robot', null]
    if (isEmpty(robot)) return [c.part.name, 'Everything else will hang from this', null]
    if (!c.places.length) return [`No place for the ${c.part.name} yet`, needs(robot, library, c.part), 'warning']
    if (!c.spot) return [c.part.name, 'It fits where the marks are', null]
    const [instance, port] = c.spot.to.split('.') as [string, string]
    const [x, y] = c.spot.offset.map((v) => Math.round(v * 1000))
    const where = `${nameOf(robot, library, instance)}, ${port.replace(/([A-Z])/g, ' $1').toLowerCase()}`
    if (through.length) return [where, `Goes through the ${through[0]}`, 'warning']
    const slides = c.places.some((p) => p.seat.to === c.spot!.to && (p.seat.room[0] || p.seat.room[1]))
    return [where, slides ? `${x} mm along, ${y} across. T turns it, F puts it on the other side` : 'T turns it', null]
  }

  private readonly onMove = (e: PointerEvent) => {
    const d = this.drag
    if (d && e.pointerId !== d.pointerId) return
    if (d?.kind === 'pressed') {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= DRAG) this.pickUp(d, e)
      return
    }
    if (d?.kind === 'part') return this.follow(e)
    this.pointer = { clientX: e.clientX, clientY: e.clientY }
    if (d?.kind === 'wire') d.far ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) >= DRAG
    // Turning the view isn't pointing at anything.
    else if (e.buttons || e.target !== this.ground.canvas) return this.hush()
    const pin = this.pinAt(e)
    if (pin !== this.near) {
      this.near = pin
      this.paint()
    }
    this.ground.canvas.style.cursor = pin || d ? 'crosshair' : ''
    this.aimWire()
    const { robot, library } = this.drawn ?? {}
    if (!robot || !library) return
    if (!pin) return this.source ? this.say(e, `From ${pinName(robot, library, this.source)}`, 'Click the pin it goes to. Esc stops', null) : this.hush()
    if (this.source && pin !== this.source) return this.say(e, pinName(robot, library, pin), d ? 'Let go to join them' : 'Click to join them', null)
    const others = wiresAt(robot, pin).map((w) => pinName(robot, library, w.other))
    const wrong = this.set.problems.find((p) => p.pins.includes(pin))
    this.say(e, pinName(robot, library, pin), wrong?.message ?? (others.length ? `to ${new Intl.ListFormat('en').format(others)}` : 'Nothing on it'), wrong ? 'warning' : null)
  }

  private readonly onUp = (e: PointerEvent) => {
    const d = this.drag
    if (!d || e.pointerId !== d.pointerId) return
    if (d.kind === 'pressed') return this.end()
    if (d.kind === 'wire') {
      const to = this.pinAt(e)
      this.end()
      if (!d.far) this.set.onPin(d.from)
      else if (to && to !== d.from) this.set.onJoin(d.from, to)
      return
    }
    this.follow(e)
    const { spot, part, instance, pieces } = d
    const inside = this.over(e)
    const first = inside && isEmpty(this.drawn!.robot)
    if (instance && spot) {
      this.end()
      this.set.onMove(instance, spot)
    } else if (!instance && (spot || first)) {
      // The page names it, so the view only knows its pieces by body.
      this.ground.arrive(new Map(pieces.map((p) => [p.name, poseOf(p.object)])))
      this.end()
      this.set.onAdd(part, spot)
    } else {
      const returned = instance && !inside && document.elementFromPoint(e.clientX, e.clientY)?.closest('.builder')
      this.cancel()
      if (returned) this.set.onReturn(instance)
    }
  }
  private readonly onCancel = (e: PointerEvent) => {
    if (this.drag?.pointerId === e.pointerId) this.cancel()
  }
  private readonly onKey = (e: KeyboardEvent) => {
    const d = this.drag
    if (!d) return
    // Undoing while something's in the hand only puts that down.
    if (e.code === 'Escape' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ')) this.cancel()
    else if (d.kind === 'part' && e.code === 'KeyT') d.turn = (d.turn + (e.shiftKey ? 345 : 90)) % 360
    else if (d.kind === 'part' && e.code === 'KeyF') d.under = !d.under
    else return
    e.preventDefault()
    e.stopPropagation()
    if (this.pointer) this.follow(this.pointer)
  }

  /** Puts everything back where it was. */
  private cancel(): void {
    const d = this.drag
    if (d?.kind === 'part') for (const [object, m] of d.home) m.decompose(object.position, object.quaternion, object.scale)
    this.end()
    this.drawn?.wires.update()
  }
  private end(): void {
    const d = this.drag
    this.drag = null
    if (d?.kind === 'part' && d.ghost) this.ground.overlay.remove(d.ghost)
    this.ground.sink(0)
    this.marks.clear()
    delete this.ground.host.dataset.carrying
    this.ground.canvas.style.cursor = ''
    this.ground.turning(true)
    this.hush()
    this.aimWire()
    this.paint()
  }

  private get source(): string | null {
    return this.drag?.kind === 'wire' ? this.drag.from : this.set.movable ? this.set.from : null
  }
  /** Runs the wire in hand from its pin to the pointer, or to the pin the pointer is on. */
  private aimWire(): void {
    const from = this.pins?.places.find((p) => p.ref === this.source)
    if (!from || !this.pointer) {
      if (this.loose) this.ground.overlay.remove(this.loose.group)
      this.loose?.dispose()
      this.loose = null
      return this.ground.redraw()
    }
    if (!this.loose) this.ground.overlay.add((this.loose = new Cable('#ffb01f', 2, false)).group)
    const to = this.near === from.ref ? undefined : this.pins!.places.find((p) => p.ref === this.near)
    const out = (p: typeof from) => p.out.clone().transformDirection(p.body.matrixWorld)
    const pointer = this.at(this.pointer)
    const facing = new THREE.Plane().setFromNormalAndCoplanarPoint(this.ground.camera.getWorldDirection(new THREE.Vector3()), from.at)
    const end = to?.at.clone() ?? this.rayAt(pointer).intersectPlane(facing, new THREE.Vector3()) ?? from.at.clone()
    this.loose.update({ from: from.at.clone(), fromOut: out(from), to: end, toOut: to ? out(to) : new THREE.Vector3(0, 0, 1) })
    this.ground.redraw()
  }

  /** Before each picture: brings the part in hand nearer to where it's going, and keeps labels on their pins. */
  tick(now: number): void {
    const d = this.drag
    const k = calm.matches ? 1 : 1 - Math.exp(-Math.min(now - this.last, 100) / 35)
    this.last = now
    if (d?.kind === 'part' && d.goal.size) {
      let far = 0
      const [pos, quat, size] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()]
      for (const [object, m] of d.goal) {
        m.decompose(pos, quat, size)
        far = Math.max(far, object.position.distanceTo(pos), object.quaternion.angleTo(quat) * 0.05)
        object.position.lerp(pos, k)
        object.quaternion.slerp(quat, k)
      }
      if (d.instance) this.drawn?.wires.update()
      if (far > 1e-4) this.ground.redraw()
    }
    const { camera, canvas } = this.ground
    this.pins?.fit(camera, canvas.clientHeight, canvas.width / Math.max(1, canvas.clientWidth))
  }
  /** After each picture. */
  placeNotes(): void {
    if (!this.notes.childElementCount) return
    const view: Pointer = { x: 0, y: 0, camera: this.ground.camera, wide: this.ground.canvas.clientWidth, high: this.ground.canvas.clientHeight }
    const taken: { x: number; y: number }[] = []
    for (const note of this.notes.children as Iterable<HTMLElement>) {
      const pin = this.pins?.places.find((p) => p.ref === note.dataset.pin)
      const q = pin && toScreen(pin.at, view)
      note.hidden = !q?.ahead || this.drag?.kind === 'part'
      if (!pin || !q || note.hidden) continue
      // Out from the middle of its part, so it's off the pins next to it, and further if another mark is there.
      const from = toScreen(pin.body.getWorldPosition(new THREE.Vector3()), view)
      const [dx, dy] = [q.x - from.x, q.y - from.y]
      const long = Math.hypot(dx, dy)
      const [x, y] = long > 4 ? [dx / long, dy / long] : [0, -1]
      let far = STEM
      const spot = () => ({ x: q.x + x * far, y: q.y + y * far })
      while (far < 6 * STEM && taken.some((t) => Math.hypot(t.x - spot().x, t.y - spot().y) < MARK)) far += MARK / 2
      const at = spot()
      taken.push(at)
      note.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`
      note.style.setProperty('--long', `${far.toFixed(1)}px`)
      note.style.setProperty('--turn', `${Math.atan2(-y, -x).toFixed(3)}rad`)
      // Its words open away from the part too, unless they'd run off the picture.
      note.dataset.side = (x > 0 ? at.x + WORDS < view.wide : at.x < WORDS) ? 'right' : 'left'
    }
  }

  /** A mark at each pin something is wrong with. A fault says what at once, and a warning when it's pointed at. */
  private writeNotes(): void {
    this.notes.replaceChildren(...(this.set.movable ? this.set.problems : []).map(({ severity, pins, message }) => {
      const note = document.createElement('div')
      note.className = `pin-note ${severity}`
      note.dataset.pin = pins[0]
      note.append(document.createElement('i'), Object.assign(document.createElement('b'), { textContent: '!' }), Object.assign(document.createElement('span'), { textContent: message }))
      return note
    }))
    this.ground.redraw()
  }

  /** Above the pointer, or it would cover the next pin along. */
  private say(e: { clientX: number; clientY: number }, title: string, more: string, tone: 'warning' | null): void {
    const { x, y, wide, high } = this.at(e)
    this.tip.replaceChildren(Object.assign(document.createElement('strong'), { textContent: title }), Object.assign(document.createElement('span'), { textContent: more }))
    this.tip.classList.toggle('warning', tone === 'warning')
    this.tip.hidden = false
    const { offsetWidth: w, offsetHeight: h } = this.tip
    const above = y - h - 16
    let [left, top] = [x - w / 2, above < MASTHEAD ? y + 18 : above]
    const c = this.drag
    if (c?.kind === 'part') {
      // Beside the part, or it would cover what's being lined up.
      const seen = c.pieces.flatMap(({ object, box }) => corners(box).map((p) => toScreen(p.applyMatrix4(c.goal.get(object)!), this.at(e))))
      const [min, max] = [Math.min(x, ...seen.map((p) => p.x)), Math.max(x, ...seen.map((p) => p.x))]
      left = max + 16 + w < wide ? max + 16 : min - 16 - w
      top = Math.min(...seen.map((p) => p.y)) - h - 12
      if (left < 8) left = x - w / 2
      else top = Math.min(high - h - 8, Math.max(MASTHEAD, y - h / 2))
    }
    this.tip.style.transform = `translate(${Math.round(Math.max(8, Math.min(left, wide - w - 8)))}px, ${Math.round(Math.max(0, top))}px)`
  }
  private hush(): void {
    this.tip.hidden = true
  }

  dispose(): void {
    this.cancel()
    this.pointer = null
    this.aimWire()
    removeEventListener('pointermove', this.onMove)
    removeEventListener('pointerup', this.onUp)
    removeEventListener('pointercancel', this.onCancel)
    removeEventListener('keydown', this.onKey, { capture: true })
    this.tip.remove()
    this.notes.remove()
    if (this.pins) this.ground.overlay.remove(this.pins.points)
    this.pins?.dispose()
    this.ground.overlay.remove(this.marks.group)
    this.marks.dispose()
  }
}
