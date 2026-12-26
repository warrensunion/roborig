// Shows where a part in hand could go: a ring on each mount, and a sheet over each flat place.
import * as THREE from 'three'
import type { Place } from './snap.ts'

const AMBER = '#ffb01f'

function ring(filled: boolean): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')!
  g.lineWidth = 7
  g.strokeStyle = '#ffffff'
  g.fillStyle = `rgba(255, 255, 255, ${filled ? 0.5 : 0.18})`
  g.beginPath()
  g.arc(32, 32, 26, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  const t = new THREE.CanvasTexture(canvas)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export class Marks {
  readonly group = new THREE.Group()
  private readonly rings: [THREE.SpriteMaterial, THREE.SpriteMaterial]
  private readonly sheets: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial]
  private readonly edge = new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.9, depthTest: false })
  private shown: { to: string; mark: THREE.Object3D; now: (here: boolean) => void }[] = []

  constructor() {
    const sprite = (filled: boolean) => new THREE.SpriteMaterial({ map: ring(filled), color: AMBER, sizeAttenuation: false, depthTest: false, toneMapped: false })
    this.rings = [sprite(false), sprite(true)]
    const sheet = (opacity: number) => new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
    this.sheets = [sheet(0.1), sheet(0.26)]
  }

  show(places: readonly Place[]): void {
    this.clear()
    for (const { seat, at } of places) {
      const mark = new THREE.Group()
      mark.position.set(...at.pos)
      mark.quaternion.set(at.quat[1], at.quat[2], at.quat[3], at.quat[0])
      const [x, y] = seat.room
      if (x || y) {
        // A side too thin to slide on still needs to be seen.
        const plane = new THREE.PlaneGeometry(Math.max(2 * x, 0.004), Math.max(2 * y, 0.004))
        const sheet = new THREE.Mesh(plane, this.sheets[0])
        sheet.position.z = 0.0006
        const edge = new THREE.LineSegments(new THREE.EdgesGeometry(plane), this.edge)
        edge.position.z = 0.0006
        mark.add(sheet, edge)
        this.shown.push({ to: seat.to, mark, now: (here) => void (sheet.material = this.sheets[here ? 1 : 0]) })
      } else {
        const sprite = new THREE.Sprite(this.rings[0])
        sprite.renderOrder = 20
        sprite.scale.setScalar(0.024)
        mark.add(sprite)
        this.shown.push({ to: seat.to, mark, now: (here) => void (sprite.material = this.rings[here ? 1 : 0]) })
      }
      this.group.add(mark)
    }
  }
  /** Fills in the one the part is on. */
  here(to: string | null): void {
    for (const s of this.shown) s.now(s.to === to)
  }
  clear(): void {
    this.group.traverse((o) => (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) && o.geometry.dispose())
    this.group.clear()
    this.shown = []
  }
  dispose(): void {
    this.clear()
    for (const m of this.rings) m.map?.dispose()
    for (const m of [...this.rings, ...this.sheets, this.edge]) m.dispose()
  }
}
