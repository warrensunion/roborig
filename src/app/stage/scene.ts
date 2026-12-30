// The 3D view. Draws poses sent by the simulation and never changes them.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { assemble } from '../../core/assembly.ts'
import type { PartFile } from '../../core/format.ts'
import type { Pose } from '../../core/math.ts'
import type { Wire } from '../build/robot.ts'
import { colorsOf } from '../build/wires.ts'
import type { Arranging } from '../panel.ts'
import type { Loaded } from '../session.ts'
import { Builder, type Building, type Drawn } from './building.ts'
import { cuttingMat, frontMark } from './mat.ts'
import { Glow } from './glow.ts'
import { material, Shapes } from './solids.ts'
import { toScreen } from './snap.ts'
import { Wires } from './wires.ts'

const SELECTED = new THREE.Color('#ffb01f')
/** Where the camera starts for something low, such as a rover: behind it, looking along its path. */
const LOW_VIEW = { position: [-0.42, -0.74, 0.47], target: [0.13, 0.03, 0.02] } as const
/** Anything taller than this would hide behind the task card in that view, so the camera goes round the front and fits it in. */
const TALL = 0.15
const TALL_VIEW = new THREE.Vector3(0.4, -0.8, 0.42).normalize()
/** Over its shoulder and from higher up, where the pins can be seen. */
const BUILD_VIEW = new THREE.Vector3(-0.42, -0.7, 0.74).normalize()
/** What the view fits in while there's nothing there: about a rover's worth of bench. */
const BENCH = new THREE.Box3(new THREE.Vector3(-0.12, -0.09, 0), new THREE.Vector3(0.12, 0.09, 0.05))
/** Task objects further from the robot than this are left out of the opening view. */
const NEARBY = 0.35
/** Things are dragged in steps of this, in metres. */
const DRAG_STEP = 0.005
/** How long a changed part takes to settle, and the camera to get somewhere, in milliseconds. */
const SETTLE = 170
const FLIGHT = 420
/** How near a wire counts as on it, in pixels. */
const NEAR_WIRE = { mouse: 5, touch: 14 }
const calm = matchMedia('(prefers-reduced-motion: reduce)')
/** Turns this world, with z up, into the one angles are measured in. */
const UPRIGHT = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0))
const ease = (t: number) => 1 - (1 - t) ** 3

interface Shot { position: THREE.Vector3; target: THREE.Vector3; shift: [number, number] }

export class StageScene {
  follow = true
  onPick: ((instance: string | null) => void) | null = null
  onPickWire: ((wire: Wire) => void) | null = null

  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.02, 30)
  private readonly controls: OrbitControls
  private readonly sun = new THREE.DirectionalLight('#fff4e4', 2.6)
  private readonly host: HTMLElement
  private readonly watcher: ResizeObserver
  private world = new THREE.Group()
  private order: THREE.Object3D[] = []
  private readonly overlay = new THREE.Group()
  private readonly shapes = new Shapes()
  private readonly mat: THREE.Group
  private readonly front: THREE.Mesh
  /** How far the bench is lowered, and how far it's going. */
  private sunk = 0
  private sinkTo = 0
  private drawn: Drawn | null = null
  private builder: Builder | null = null
  private wire: Wire | null = null
  /** Parts on their way from where they were to where they are now. */
  private glide: { from: Map<THREE.Object3D, Pose>; began: number } | null = null
  /** Where the pieces of a part that was just let go are, for when it comes back as part of the robot. */
  private arriving: ReadonlyMap<string, Pose> | null = null
  private flight: { from: Shot; to: Shot; began: number } | null = null
  /** Something moved since the last picture. */
  private shifted = false
  private onPin = false
  /** Whether the robot is at the start, to be built on. */
  private waits = false
  /** Whether anything has been drawn yet. Before that there's nowhere to fly from. */
  private seen = false
  private root: THREE.Object3D | null = null
  private sonar: THREE.Mesh | null = null
  /** By the part they're on. */
  private readonly glows = new Map<string, Glow>()
  private poses: Float32Array | null = null
  private outline: THREE.BoxHelper | null = null
  private selected: string | null = null
  private arranging: Arranging | null = null
  /** What's being dragged, where that began, and the level it's dragged at. */
  private drag: { thing: THREE.Object3D; from: THREE.Vector3; held: THREE.Vector3; level: THREE.Plane } | null = null
  private dirty = true
  private raf = 0
  private pressedAt: [number, number] = [0, 0]
  /** The robot and task the opening view was set for, and whether someone has moved the camera since. */
  private viewOf = ''
  private moved = false
  /** Whether the pointer went down on nothing that can be dragged, so it moves the camera. */
  private turning = false
  /** How far the picture is pushed sideways and down to clear the task card, as shares of the view. */
  private shift: [number, number] = [0, 0]
  /** What the opening view has to fit in, for a tall robot. It moves along with the camera. */
  private fit: THREE.Box3 | null = null

  constructor(host: HTMLElement) {
    this.host = host
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    Object.assign(this.renderer.domElement, { tabIndex: 0, role: 'application', ariaLabel: '3D view of the robot. Drag, or use the arrow keys, to look around. Plus comes closer and minus goes back.' })
    host.append(this.renderer.domElement)

    this.renderer.setClearColor(0x000000, 0)
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environmentIntensity = 0.55
    pmrem.dispose()

    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    Object.assign(this.sun.shadow.camera, { left: -0.7, right: 0.7, top: 0.7, bottom: -0.7, near: 0.1, far: 4 })
    this.sun.shadow.radius = 3
    this.sun.shadow.normalBias = 0.0006
    this.mat = cuttingMat(this.renderer.capabilities.getMaxAnisotropy())
    this.front = frontMark(this.renderer.capabilities.getMaxAnisotropy())
    this.front.visible = false
    this.mat.add(this.front)
    this.scene.add(this.sun, this.sun.target, this.mat, this.world, this.overlay)

    this.camera.up.set(0, 0, 1)
    this.camera.position.set(...LOW_VIEW.position)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(...LOW_VIEW.target)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.controls.minDistance = 0.18
    this.controls.maxDistance = 4
    this.controls.addEventListener('change', () => (this.dirty = true))

    const canvas = this.renderer.domElement
    // Before the camera controls hear of it, so grabbing something doesn't turn the view as well.
    canvas.addEventListener('pointerdown', (e) => {
      this.flight = null
      const on = this.builder?.press(e) ?? null
      this.onPin = on === 'pin'
      // A part dragged across the view, from here or from the drawer, doesn't turn it.
      this.turning = !on
      this.grab(e)
    }, { capture: true })
    canvas.addEventListener('pointerdown', (e) => (this.pressedAt = [e.clientX, e.clientY]))
    canvas.addEventListener('wheel', () => {
      this.flight = null
      this.moved = true
    }, { passive: true })
    canvas.addEventListener('dblclick', (e) => {
      const part = this.builder && !this.onPin && this.partAt(e)
      if (part) this.lookAt(part.instance)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (this.drag) this.dragTo(e)
      else if (this.turning && e.buttons && Math.hypot(e.clientX - this.pressedAt[0], e.clientY - this.pressedAt[1]) >= 4) this.moved = true
    })
    canvas.addEventListener('pointercancel', () => {
      this.turning = false
      this.letGo()
    })
    canvas.addEventListener('pointerup', (e) => {
      this.turning = false
      if (this.letGo() || this.onPin) return
      if (Math.hypot(e.clientX - this.pressedAt[0], e.clientY - this.pressedAt[1]) < 4) this.pick(e)
    })
    this.watcher = new ResizeObserver(() => this.resize())
    this.watcher.observe(host)
    this.resize()
    this.raf = requestAnimationFrame(this.draw)
  }

  /** Builds the robot and the task's objects. `bodies` is the order poses arrive in. */
  load({ id, robot, library, task, bodies, poses }: Loaded): void {
    const before = this.drawn
    this.scene.remove(this.world)
    before?.wires.dispose()
    this.sonar?.geometry.dispose()
    for (const g of this.glows.values()) g.dispose()
    this.glows.clear()
    this.world = new THREE.Group()
    this.scene.add(this.world)
    this.drag = null
    this.controls.enabled = true

    const assembly = assemble(robot, library)
    const byName = new Map<string, THREE.Object3D>()
    for (const b of assembly.bodies) {
      const group = new THREE.Group()
      group.userData.instance = b.instance
      for (const s of b.body.shapes) group.add(...this.shapes.meshes(s))
      byName.set(b.name, group)
    }
    for (const o of task.objects) {
      const group = new THREE.Group()
      group.userData.thing = o.id
      for (const s of [o.shape, ...o.more]) group.add(...this.shapes.meshes(s))
      byName.set(o.id, group)
    }
    this.shapes.sweep()
    for (const group of byName.values()) this.world.add(group)
    for (const { part, instance, name, body } of assembly.bodies) {
      const dome = part.model?.type === 'led' && body.shapes.find((s) => s.type === 'sphere')
      if (!dome) continue
      const group = byName.get(name)!
      const glow = new Glow(group, dome.color, new THREE.Vector3(...dome.pos), group.children.filter((m): m is THREE.Mesh => m instanceof THREE.Mesh && m.material === material(dome.color, dome.finish)))
      this.glows.set(instance, glow)
      this.world.add(glow.sprite)
    }
    this.order = bodies.map((name) => byName.get(name)!)
    this.root = assembly.bodies[0] ? byName.get(assembly.bodies[0].name)! : null

    this.glide = null
    this.setPoses(poses)
    const view = `${id}, ${task.id}`
    // While building, what changed is seen to move, so it's clear what a click or an undo did.
    const stayed = view === this.viewOf && before?.root && this.root && before.root.position.distanceTo(this.root.position) < 0.05
    // Going back to the start brings the camera along at once instead of gliding.
    if (view === this.viewOf) this.keepUp()
    if (this.builder && view === this.viewOf && this.root && !this.moved && !this.inView(this.boxOf(this.robotBodies()))) this.seeNew()
    if (this.builder && !calm.matches && (stayed || this.arriving)) this.settle(assembly.bodies.map((b) => ({ name: b.name, id: b.body.id, now: byName.get(b.name)!, was: before?.bodies.get(b.name) })))
    this.arriving = null
    this.world.updateMatrixWorld(true)
    const colors = colorsOf(robot, library)
    const wires = new Wires(assembly, byName, this.root, colors)
    this.world.add(wires.group)
    this.drawn = { id, robot, library, assembly, bodies: byName, root: this.root, wires, colors }
    wires.choose(this.wire, colors)

    if (view !== this.viewOf || (!this.moved && !this.builder)) {
      this.viewOf = view
      this.moved = false
      this.lastRoot = null
      this.flight = null
      this.start()
    }
    this.sonar = this.makeSonar(assembly.bodies.find((b) => b.part.model?.type === 'ultrasonic-ranger')?.name, byName)
    this.keepUp()
    this.builder?.load(this.drawn)
    this.markFront()
    this.mark()
  }
  private lastRoot: THREE.Vector3 | null = null

  /** Whether all of it shows, clear of what's written along the top. */
  private inView({ min, max }: THREE.Box3): boolean {
    this.camera.updateMatrixWorld()
    const top = 1 - 100 / Math.max(this.host.clientHeight, 200)
    return [0, 1, 2, 3, 4, 5, 6, 7].every((i) => {
      const p = new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(this.camera)
      return Math.abs(p.x) < 0.98 && p.y > -0.98 && p.y < top
    })
  }

  /** Starts every changed part from where it was, or a new one from a little above. */
  private settle(bodies: { name: string; id: string; now: THREE.Object3D; was: THREE.Object3D | undefined }[]): void {
    const from = new Map<THREE.Object3D, Pose>()
    let unseen = false
    for (const { id, now, was } of bodies) {
      if (was && was.position.distanceTo(now.position) < 1e-6 && was.quaternion.angleTo(now.quaternion) < 1e-4) continue
      const { x, y, z } = now.position
      const q = (was ?? now).quaternion
      from.set(now, (was ? undefined : this.arriving?.get(id)) ?? { pos: was ? was.position.toArray() : [x, y, z + 0.018], quat: [q.w, q.x, q.y, q.z] })
      unseen ||= !this.inView(new THREE.Box3(now.position, now.position))
    }
    if (!from.size) return
    this.glide = { from, began: performance.now() }
    if (unseen) this.seeNew()
    this.place()
  }

  /** Shows all of a robot that was just put where it goes, before any of it is drawn on its way there. */
  private seeNew(): void {
    this.lastRoot = this.root?.position.clone() ?? null
    this.seeAll()
  }

  private makeSonar(name: string | undefined, byName: Map<string, THREE.Object3D>): THREE.Mesh | null {
    const board = name && byName.get(name)
    if (!board) return null
    // Unit length along x, so scaling x sets the measured distance.
    const cone = new THREE.ConeGeometry(0.15, 1, 40, 1, true)
    cone.rotateZ(Math.PI / 2).translate(0.5, 0, 0)
    const mesh = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: '#eafff7', transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }))
    mesh.position.x = 0.0128
    mesh.visible = false
    mesh.userData.beam = true
    board.add(mesh)
    return mesh
  }

  setSonar(metres: number): void {
    if (!this.sonar) return
    this.sonar.visible = metres > 0.01 && metres < 1.95
    this.sonar.scale.setScalar(Math.max(metres, 0.001))
  }

  setLight(instance: string, percent: number): void {
    this.glows.get(instance)?.set(percent)
  }

  setPoses(poses: Float32Array): void {
    this.poses = poses
    this.place()
  }
  private place(): void {
    const { poses, glide } = this
    if (!poses) return
    const t = glide ? Math.min(1, (performance.now() - glide.began) / SETTLE) : 1
    this.order.forEach((o, i) => {
      if (this.builder?.holds(o)) return
      const k = i * 7
      o.position.set(poses[k]!, poses[k + 1]!, poses[k + 2]! - (o.userData.thing ? this.sunk : 0))
      o.quaternion.set(poses[k + 4]!, poses[k + 5]!, poses[k + 6]!, poses[k + 3]!)
      const from = t < 1 && glide?.from.get(o)
      if (!from) return
      o.position.lerpVectors(new THREE.Vector3(...from.pos), o.position, ease(t))
      o.quaternion.slerpQuaternions(new THREE.Quaternion(from.quat[1], from.quat[2], from.quat[3], from.quat[0]), o.quaternion.clone(), ease(t))
    })
    for (const g of this.glows.values()) g.follow()
    if (t >= 1) this.glide = null
    this.dirty = this.shifted = true
  }

  select(instance: string | null): void {
    this.selected = instance
    this.mark()
  }
  selectWire(wire: Wire | null): void {
    this.wire = wire
    this.drawn?.wires.choose(wire, this.drawn.colors)
    this.dirty = true
  }

  /** Until it's given null, parts can be moved about and pins joined. */
  build(set: Building | null): void {
    if (set) this.waits = set.movable
    if (set && this.builder) {
      this.markFront()
      return this.builder.update(set)
    }
    if (!set && !this.builder) return
    if (set) {
      this.builder = new Builder({
        host: this.host, canvas: this.renderer.domElement, camera: this.camera, overlay: this.overlay, shapes: this.shapes, middle: this.controls.target,
        partAt: (e) => this.partAt(e), hidden: (p) => this.hidden(p), turning: (on) => void (this.controls.enabled = on), arrive: (from) => void (this.arriving = from), sink: (by) => void (this.sinkTo = by), redraw: () => void (this.dirty = true),
      }, set)
      if (this.drawn) this.builder.load(this.drawn)
    } else {
      this.builder!.dispose()
      this.builder = null
    }
    // Pins are small and some parts go underneath, so the camera may come close and look up through the floor.
    this.controls.maxPolarAngle = set ? Math.PI - 0.02 : Math.PI / 2 - 0.02
    this.controls.minDistance = set ? 0.05 : 0.18
    this.markFront()
    this.moved = false
    this.fly(() => this.start())
  }
  /** While building, because a bare frame looks the same both ways round. */
  private markFront(): void {
    const { root, front } = this
    front.visible = !!this.builder && this.waits && !!root
    this.dirty = true
    if (!root || !front.visible) return
    const ahead = new THREE.Vector3(1, 0, 0).applyQuaternion(root.quaternion).setZ(0).normalize()
    const { min, max } = this.boxOf(this.robotBodies())
    const reach = Math.max(...[min.x, max.x].flatMap((x) => [min.y, max.y].map((y) => (x - root.position.x) * ahead.x + (y - root.position.y) * ahead.y)))
    front.position.set(root.position.x, root.position.y, 0.0003).addScaledVector(ahead, reach + 0.06)
    front.rotation.z = Math.atan2(ahead.y, ahead.x)
  }
  /** Picks up a part from the page, with the pointer already down on it. */
  carry(part: PartFile, e: PointerEvent): void {
    this.builder?.carry(part, e)
  }
  seeAll(): void {
    this.moved = false
    this.fly(() => this.start())
  }
  /** Comes close to a part, or to a pin if one is named, from a side it can be seen from. */
  lookAt(ref: string): void {
    const { drawn } = this
    if (!drawn) return
    const [instance, pin] = ref.split('.') as [string, string | undefined]
    const box = this.boxOf(drawn.assembly.bodies.filter((b) => b.instance === instance).map((b) => drawn.bodies.get(b.name)!))
    if (box.isEmpty()) return
    const at = (pin && this.builder?.pinPlace(ref)) || box.getCenter(new THREE.Vector3())
    const radius = pin ? 0.034 : Math.max(0.045, box.getSize(new THREE.Vector3()).length() / 2)
    const away = (radius / Math.sin((Math.min(this.camera.fov, this.camera.fov * this.camera.aspect) * Math.PI) / 360)) * 1.05
    const now = this.camera.position.clone().sub(this.controls.target).normalize()
    const ways = [now, ...[0.75, 1.5, 0.25, -0.75].flatMap((up) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(Math.cos((i * Math.PI) / 4 - 2), Math.sin((i * Math.PI) / 4 - 2), up).normalize()))]
    const way = (pin && ways.find((w) => !this.hidden(at, at.clone().addScaledVector(w, away)))) || now
    this.moved = true
    this.fly(() => {
      this.controls.target.copy(at)
      this.camera.position.copy(at).addScaledVector(way, away)
      this.shift = [0, 0]
    })
  }

  /** Goes round the robot and over it, in radians, and nearer or further by a share. For the keyboard. */
  look(round: number, over: number, away = 1): void {
    this.flight = null
    this.moved = true
    const at = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target).applyQuaternion(UPRIGHT))
    at.theta += round
    at.phi = Math.max(0.02, Math.min(this.controls.maxPolarAngle, at.phi + over))
    at.radius = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, at.radius * away))
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(at).applyQuaternion(UPRIGHT.clone().invert()))
    this.dirty = true
  }

  /** Puts the camera where it starts: close in while building, and otherwise back far enough to see where the robot will go. */
  private start(): void {
    const at = this.root?.position ?? new THREE.Vector3()
    this.shift = [0, 0]
    if (this.builder) {
      this.fit = this.root ? this.boxOf(this.robotBodies()).expandByScalar(0.008) : BENCH.clone()
    } else {
      this.camera.position.set(LOW_VIEW.position[0] + at.x, LOW_VIEW.position[1] + at.y, LOW_VIEW.position[2])
      this.controls.target.set(LOW_VIEW.target[0] + at.x, LOW_VIEW.target[1] + at.y, LOW_VIEW.target[2])
      this.fit = this.tallScene(this.robotBodies(), this.order.filter((o) => o.userData.thing))
    }
    this.resize()
  }
  private robotBodies(): THREE.Object3D[] {
    return this.order.filter((o) => o.userData.instance)
  }
  private boxOf(objects: THREE.Object3D[]): THREE.Box3 {
    const box = new THREE.Box3()
    // The sonar's cone is drawn on the sensor, but it isn't part of it.
    const board = this.sonar?.parent
    if (board) board.remove(this.sonar!)
    for (const o of objects) box.expandByObject(o)
    if (board) board.add(this.sonar!)
    return box
  }

  /** Goes to wherever `arrange` puts the camera, without losing the person on the way. */
  private fly(arrange: () => void): void {
    const shot = (): Shot => ({ position: this.camera.position.clone(), target: this.controls.target.clone(), shift: [...this.shift] })
    const from = shot()
    this.flight = null
    arrange()
    if (!calm.matches && this.seen) this.flight = { from, to: shot(), began: performance.now() }
    this.moveFlight()
    this.aimLens()
  }
  private moveFlight(): void {
    if (!this.flight) return
    const { from, to, began } = this.flight
    const t = Math.min(1, (performance.now() - began) / FLIGHT)
    const k = t * t * (3 - 2 * t)
    // Round the robot and not through it.
    const [a, b] = [from.position.clone().sub(from.target), to.position.clone().sub(to.target)]
    const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize()), k)
    this.controls.target.lerpVectors(from.target, to.target, k)
    this.camera.position.copy(this.controls.target).add(a.clone().normalize().applyQuaternion(turn).multiplyScalar(a.length() + (b.length() - a.length()) * k))
    this.shift = [0, 1].map((i) => from.shift[i]! + (to.shift[i]! - from.shift[i]!) * k) as [number, number]
    this.aimLens()
    if (t >= 1) this.flight = null
  }

  arrange(arranging: Arranging | null): void {
    this.arranging = arranging
    this.mark()
  }

  /** Draws a box round whatever is chosen. */
  private mark(): void {
    if (this.outline) this.scene.remove(this.outline)
    this.outline = null
    this.dirty = true
    const chosen = this.arranging?.chosen
    const body = this.order.find((o) => (chosen ? o.userData.thing === chosen : this.selected && o.userData.instance === this.selected))
    if (!body) return
    this.outline = new THREE.BoxHelper(body, SELECTED)
    this.scene.add(this.outline)
  }

  private rayAt(e: { clientX: number; clientY: number }): THREE.Raycaster {
    const box = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), this.camera)
    return ray
  }

  /** What's under the pointer: part of the robot, or a thing in the world. */
  private hitAt(e: { clientX: number; clientY: number }): { body: THREE.Object3D; at: THREE.Vector3 } | null {
    const hits = this.rayAt(e).intersectObject(this.world, true).filter((h) => h.object !== this.sonar)
    // Look through clear plastic: choose it only when nothing solid is behind it.
    const clear = (h: THREE.Intersection) => ((h.object as THREE.Mesh).material as THREE.Material).transparent
    const hit = hits.find((h) => !clear(h) && h.object.parent?.userData.instance) ?? hits[0]
    let o: THREE.Object3D | null = hit?.object ?? null
    while (o && !o.userData.instance && !o.userData.thing) o = o.parent
    return o && hit ? { body: o, at: hit.point } : null
  }

  private partAt(e: { clientX: number; clientY: number }): { instance: string; at: THREE.Vector3 } | null {
    const hit = this.hitAt(e)
    return hit?.body.userData.instance ? { instance: hit.body.userData.instance as string, at: hit.at } : null
  }
  /** Whether something solid is in front of a point. */
  private hidden(point: THREE.Vector3, from = this.camera.position): boolean {
    const way = point.clone().sub(from)
    const far = way.length()
    const ray = new THREE.Raycaster(from, way.divideScalar(far), 0, far - 0.004)
    return ray.intersectObject(this.world, true).some((h) => h.object !== this.sonar && !((h.object as THREE.Mesh).material as THREE.Material).transparent)
  }
  /** The wire nearest the pointer, if it's close and can be seen. */
  private wireAt(e: PointerEvent): Wire | null {
    const { drawn } = this
    if (!drawn) return null
    const box = this.renderer.domElement.getBoundingClientRect()
    const view = { x: e.clientX - box.left, y: e.clientY - box.top, camera: this.camera, wide: box.width, high: box.height }
    const near = drawn.wires.cables.map(({ wire, cable }) => {
      let best = { far: Infinity, at: new THREE.Vector3() }
      const points = cable.middle.map((p) => p.clone().applyMatrix4(drawn.wires.group.matrixWorld))
      const seen = points.map((p) => toScreen(p, view))
      for (let i = 1; i < seen.length; i++) {
        const [a, b] = [seen[i - 1]!, seen[i]!]
        if (!a.ahead || !b.ahead) continue
        const [dx, dy] = [b.x - a.x, b.y - a.y]
        const t = Math.max(0, Math.min(1, ((view.x - a.x) * dx + (view.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
        const far = Math.hypot(a.x + t * dx - view.x, a.y + t * dy - view.y)
        if (far < best.far) best = { far, at: points[i - 1]!.clone().lerp(points[i]!, t) }
      }
      return { wire, ...best }
    }).filter((w) => w.far < (e.pointerType === 'touch' ? NEAR_WIRE.touch : NEAR_WIRE.mouse)).sort((a, b) => a.far - b.far)
    return near.find((w) => !this.hidden(w.at))?.wire ?? null
  }

  private pick(e: PointerEvent): void {
    const wire = !this.arranging && this.wireAt(e)
    if (wire) return this.onPickWire?.(wire)
    const body = this.hitAt(e)?.body
    this.arranging?.onChoose(null)
    this.onPick?.((body?.userData.instance as string | undefined) ?? null)
  }

  private grab(e: PointerEvent): void {
    if (!this.arranging || e.button !== 0) return
    const hit = this.hitAt(e)
    if (!hit?.body.userData.thing) return
    this.controls.enabled = false
    this.renderer.domElement.setPointerCapture(e.pointerId)
    this.drag = { thing: hit.body, from: hit.body.position.clone(), held: hit.at, level: new THREE.Plane(new THREE.Vector3(0, 0, 1), -hit.at.z) }
    this.onPick?.(null)
    this.arranging.onChoose(hit.body.userData.thing as string)
  }

  private dragTo(e: PointerEvent): void {
    const { thing, from, held, level } = this.drag!
    const at = this.rayAt(e).ray.intersectPlane(level, new THREE.Vector3())
    if (!at || !this.arranging?.movable) return
    const step = (v: number) => Math.round(v / DRAG_STEP) * DRAG_STEP
    thing.position.set(from.x + step(at.x - held.x), from.y + step(at.y - held.y), from.z)
    this.dirty = true
  }

  /** Whether anything was being held. */
  private letGo(): boolean {
    if (!this.drag) return false
    const { thing, from } = this.drag
    this.drag = null
    this.controls.enabled = true
    const by = thing.position.clone().sub(from)
    if (by.lengthSq() > 0) {
      // The view stays put from here on, or it would jump to fit the new layout.
      this.moved = true
      if (!this.arranging?.onMove(thing.userData.thing as string, [by.x, by.y])) thing.position.copy(from)
      this.dirty = true
    }
    return true
  }

  /** Moves the camera as far as the robot has moved since it was last asked. */
  private keepUp(): void {
    const at = this.root?.position
    if (at && this.lastRoot) {
      if (at.distanceToSquared(this.lastRoot) < 1e-12) return
      this.moveCamera(at.clone().sub(this.lastRoot))
    }
    this.lastRoot = at?.clone() ?? null
  }
  private moveCamera(by: THREE.Vector3): void {
    if (!this.follow) return
    this.camera.position.x += by.x
    this.camera.position.y += by.y
    this.controls.target.x += by.x
    this.controls.target.y += by.y
    const along = new THREE.Vector3(by.x, by.y, 0)
    this.fit?.translate(along)
    for (const shot of this.flight ? [this.flight.from, this.flight.to] : []) {
      shot.position.add(along)
      shot.target.add(along)
    }
  }

  /** The space taken by a tall robot and the things around it, or null for a low one. */
  private tallScene(robot: THREE.Object3D[], objects: THREE.Object3D[]): THREE.Box3 | null {
    const box = this.boxOf(robot)
    if (!robot.length || box.max.z < TALL) return null
    const reach = box.clone().expandByScalar(NEARBY)
    for (const o of objects) if (reach.containsPoint(o.position)) box.expandByObject(o)
    return box
  }

  /** Points the camera at a box, as large as fits beside or below whatever is written over the view. */
  private frame(box: THREE.Box3, w: number, h: number): void {
    const view = this.host.getBoundingClientRect()
    const card = document.querySelector(this.builder ? '.masthead' : '.goals')?.getBoundingClientRect()
    const way = this.builder && box.max.z < TALL ? BUILD_VIEW : TALL_VIEW
    const margin = 16
    const right = card ? card.right - view.left : 0
    const below = card ? card.bottom - view.top : 0
    const beside = { x: right + margin, y: margin, w: w - right - 2 * margin, h: h - 2 * margin }
    const under = { x: margin, y: below + margin, w: w - 2 * margin, h: h - below - 2 * margin }
    const room = beside.w * beside.h > under.w * under.h ? beside : under
    if (room.w < 40 || room.h < 40) return

    const target = box.getCenter(new THREE.Vector3())
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z))
    this.camera.clearViewOffset()
    let away = 1
    let [x0, x1, y0, y1] = [0, 0, 0, 0]
    // Things shrink less than evenly as the camera backs off, so close in on the distance in a few rounds.
    for (let round = 0; round < 6; round++) {
      this.camera.position.copy(target).addScaledVector(way, away)
      this.camera.lookAt(target)
      this.camera.updateMatrixWorld()
      const seen = corners.map((c) => c.clone().project(this.camera))
      ;[x0, x1] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))]
      ;[y0, y1] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))]
      away *= Math.max(((x1 - x0) * w) / 2 / room.w, ((y1 - y0) * h) / 2 / room.h)
    }
    this.controls.target.copy(target)
    this.shift = [(room.x + room.w / 2) / w - (x0 + x1 + 2) / 4, (room.y + room.h / 2) / h - (2 - y0 - y1) / 4]
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    // Tall narrow views need a wider lens to fit the same scene across.
    this.camera.fov = w / h < 1 ? 46 : 32
    this.camera.updateProjectionMatrix()
    if (this.fit && !this.moved) this.frame(this.fit, w, h)
    this.aimLens()
  }
  private aimLens(): void {
    const { clientWidth: w, clientHeight: h } = this.host
    const [across, down] = this.shift
    if (across || down) this.camera.setViewOffset(w, h, -across * w, -down * h, w, h)
    else this.camera.clearViewOffset()
    this.dirty = true
  }

  private readonly draw = () => {
    this.raf = requestAnimationFrame(this.draw)
    this.keepUp()
    if (this.sunk !== this.sinkTo) {
      const by = this.sinkTo - this.sunk
      this.sunk = Math.abs(by) < 1e-4 || calm.matches ? this.sinkTo : this.sunk + by * 0.22
      this.mat.position.z = -this.sunk
      this.place()
    } else if (this.glide) this.place()
    this.moveFlight()
    this.controls.update()
    // Nothing moved, nothing to draw. This keeps the laptop's graphics chip idle while paused, or covered by a panel.
    if (!this.dirty || !this.host.clientWidth) return
    this.dirty = false
    const at = this.root?.position ?? new THREE.Vector3()
    this.sun.position.set(at.x - 0.55, at.y - 0.5, 1.35)
    this.sun.target.position.set(at.x + 0.1, at.y, 0)
    if (this.shifted) {
      this.shifted = false
      this.drawn?.wires.update()
      this.builder?.moved()
    }
    this.builder?.tick(performance.now())
    this.outline?.update()
    this.renderer.render(this.scene, this.camera)
    this.seen = true
    this.builder?.placeNotes()
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    this.builder?.dispose()
    this.watcher.disconnect()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
