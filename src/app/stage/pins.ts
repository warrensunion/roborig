// The robot's pins, drawn over every wire but never through a part.
import * as THREE from 'three'
import type { Assembly } from '../../core/assembly.ts'
import { endAt, PIN_MARK } from './wires.ts'

const FREE = '#2f3b38'
const RING = '#f7f9f8'
const HOVER = '#ffb01f'
const TROUBLE = { warning: '#f2b631', fault: '#d63b3b' }

/** Drawn as they are, so they're the same colours as the page. */
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

const look = () => new THREE.ShaderMaterial({
  uniforms: { scale: { value: 1 }, ratio: { value: 1 } },
  vertexShader: `
    attribute vec3 fill; attribute vec3 ring; attribute float big;
    uniform float scale; uniform float ratio;
    varying vec3 vFill; varying vec3 vRing;
    void main() {
      vFill = fill; vRing = ring;
      vec4 at = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = clamp(0.0023 * scale / -at.z, 4.0, 15.0) * (1.0 + 0.55 * big) * ratio;
      at.xyz *= 1.0 - min(0.004 / length(at.xyz), 0.5);
      gl_Position = projectionMatrix * at;
    }`,
  fragmentShader: `
    varying vec3 vFill; varying vec3 vRing;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      float soft = fwidth(r);
      if (r > 1.0) discard;
      gl_FragColor = vec4(mix(vFill, vRing, smoothstep(0.62 - soft, 0.62 + soft, r)), 1.0);
    }`,
  // After the parts and before the wires, which stay off whatever is marked here.
  depthWrite: false, stencilWrite: true, stencilRef: PIN_MARK, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
})

export interface PinPlace { ref: string; body: THREE.Object3D; point: THREE.Vector3; out: THREE.Vector3; at: THREE.Vector3 }

export class Pins {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  readonly places: PinPlace[]

  constructor(assembly: Assembly, bodies: ReadonlyMap<string, THREE.Object3D>) {
    this.places = [...assembly.parts].flatMap(([instance, part]) => part.pins.flatMap((pin): PinPlace[] => {
      const ref = `${instance}.${pin.id}`
      const end = endAt(assembly, ref)
      return end ? [{ ref, body: bodies.get(end.body)!, point: end.point, out: end.out, at: new THREE.Vector3() }] : []
    }))
    const g = new THREE.BufferGeometry()
    const n = this.places.length
    for (const [name, size] of [['position', 3], ['fill', 3], ['ring', 3], ['big', 1]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size))
    this.points = new THREE.Points(g, look())
    this.points.renderOrder = 1
    this.points.frustumCulled = false
    this.update()
  }

  /** After parts have moved. */
  update(): void {
    const position = this.points.geometry.attributes.position!
    this.places.forEach((p, i) => {
      p.body.updateWorldMatrix(true, false)
      p.at.copy(p.point).applyMatrix4(p.body.matrixWorld)
      position.setXYZ(i, p.at.x, p.at.y, p.at.z)
    })
    position.needsUpdate = true
  }

  /** `wired` gives the colour of the wire on a pin. */
  paint(wired: ReadonlyMap<string, string>, trouble: ReadonlyMap<string, 'warning' | 'fault'>, near: ReadonlySet<string>): void {
    const { fill, ring, big } = this.points.geometry.attributes as Record<string, THREE.BufferAttribute>
    this.places.forEach(({ ref }, i) => {
      const wrong = trouble.get(ref)
      fill!.setXYZ(i, ...rgb(wired.get(ref) ?? FREE) as [number, number, number])
      ring!.setXYZ(i, ...rgb(near.has(ref) ? HOVER : wrong ? TROUBLE[wrong] : RING) as [number, number, number])
      big!.setX(i, near.has(ref) || wrong ? 1 : 0)
    })
    for (const a of [fill!, ring!, big!]) a.needsUpdate = true
  }

  /** Keeps their size on screen in step with the camera. `high` is the picture's height in page pixels. */
  fit(camera: THREE.PerspectiveCamera, high: number, ratio: number): void {
    this.points.material.uniforms.scale!.value = high / 2 / Math.tan((camera.fov * Math.PI) / 360)
    this.points.material.uniforms.ratio!.value = ratio
  }

  dispose(): void {
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}
