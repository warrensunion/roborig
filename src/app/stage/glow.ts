// The light round an LED that's on. Only drawn: nothing in the simulation sees it.
import * as THREE from 'three'

/** How far the light seems to spread at full brightness, in metres. */
const REACH = 0.06

/** Bright in the middle and gone by the edge. Drawn as paint and not added as light, because the bench is nearly white. */
function halo(color: string): THREE.Texture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const g = canvas.getContext('2d')!
  const fade = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  const [plain, white] = [new THREE.Color(color).offsetHSL(0, 0.2, 0.06), new THREE.Color('#fff')]
  // How far out, how much white is in it, and how solid it is.
  for (const [at, pale, solid] of [[0, 0.45, 1], [0.08, 0.2, 1], [0.16, 0, 0.8], [0.32, 0, 0.36], [0.6, 0, 0.12], [1, 0, 0]] as const) {
    fade.addColorStop(at, `#${plain.clone().lerp(white, pale).getHexString()}${Math.round(solid * 255).toString(16).padStart(2, '0')}`)
  }
  g.fillStyle = fade
  g.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export class Glow {
  readonly sprite: THREE.Sprite
  private readonly body: THREE.Object3D
  private readonly tip: THREE.Vector3
  /** Its own, because every other part of that colour shares one. */
  private readonly lens: THREE.MeshStandardMaterial

  /** `tip` is the middle of the dome, and `dome` is what lights up. */
  constructor(body: THREE.Object3D, color: string, tip: THREE.Vector3, dome: THREE.Mesh[]) {
    this.body = body
    this.tip = tip
    this.lens = new THREE.MeshStandardMaterial({ color, roughness: 0.35, emissive: new THREE.Color(color).offsetHSL(0, 0.2, 0.08), emissiveIntensity: 0 })
    for (const mesh of dome) mesh.material = this.lens
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo(color), transparent: true, depthWrite: false }))
    this.sprite.visible = false
    // Clicks go through it to the part.
    this.sprite.raycast = () => {}
  }

  /** `light` is a percentage of what the LED gives at its usual current. Eyes make a dim light look brighter than it is. */
  set(light: number): void {
    const seen = Math.min(1.2, Math.sqrt(Math.max(0, light) / 100))
    this.lens.emissiveIntensity = 1.6 * seen
    this.sprite.visible = seen > 0.03
    this.sprite.material.opacity = Math.min(1, seen)
    this.sprite.scale.setScalar(REACH * (0.45 + 0.55 * seen))
  }
  /** Goes where the LED went. */
  follow(): void {
    this.sprite.position.copy(this.tip).applyQuaternion(this.body.quaternion).add(this.body.position)
  }
  dispose(): void {
    this.lens.dispose()
    this.sprite.material.map?.dispose()
    this.sprite.material.dispose()
  }
}
