import {
  Color, Group, InstancedMesh, Mesh, MeshDepthMaterial, MeshStandardMaterial, Object3D,
  RGBADepthPacking, type BufferGeometry, type Vector3,
} from 'three'
import { hash, type Tree } from './terrain-data'
import type { World } from './world'

const grassCellSize = 14
const grassTiles = 1
const maxGrassPerCell = 12 * 12
export type GrassCell = { key: string; x: number; z: number; placements: Float32Array }

export class Vegetation {
  private readonly models = new Map<string, BufferGeometry>()
  private material?: MeshStandardMaterial
  private depthMaterial?: MeshDepthMaterial
  private readonly wind = { value: 0 }
  private readonly foliage = new Object3D()
  readonly grass = new Group()
  private readonly grassCells = new Map<string, InstancedMesh>()
  private queue: { key: string; x: number; z: number }[] = []
  private desired = new Set<string>()
  private grassOrigin = ''
  private grassWorker?: Worker
  private waiting = false
  private result?: GrassCell

  constructor() {
    void import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) =>
      new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'landscape/vegetation.glb'),
    ).then(gltf => {
      gltf.scene.traverse(object => {
        if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return
        this.models.set(object.name, object.geometry)
        this.material ??= object.material
      })
      const material = this.material
      if (!material) return
      material.alphaTest = .38
      material.transparent = false
      material.envMapIntensity = .35
      const sway = (shader: Parameters<MeshStandardMaterial['onBeforeCompile']>[0]) => {
        shader.uniforms.vegetationTime = this.wind
        shader.vertexShader = 'uniform float vegetationTime;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec2 address = instanceMatrix[3].xz;
            float gust = sin(vegetationTime * 1.45 + dot(address, vec2(.021, -.017)))
              + sin(vegetationTime * 2.8 + (address.x + address.y) * .07) * .30;
            transformed.xz += vec2(.79, -.55) * gust * .028 * max(position.y, 0.0);
          #endif`)
      }
      material.onBeforeCompile = shader => {
        sway(shader)
        shader.vertexShader = 'varying float canopyLight;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\ncanopyLight = .82 + .23 * smoothstep(.08,.84,position.y);')
        shader.fragmentShader = 'varying float canopyLight;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= canopyLight;')
      }
      this.depthMaterial = new MeshDepthMaterial({
        depthPacking: RGBADepthPacking, map: material.map, side: material.side, alphaTest: material.alphaTest,
      })
      this.depthMaterial.onBeforeCompile = sway
      try {
        this.grassWorker = new Worker(new URL('./terrain-worker.ts', import.meta.url), { type: 'module' })
        this.grassWorker.onmessage = ({ data }: MessageEvent<GrassCell>) => { this.result = data; this.waiting = false }
        this.grassWorker.onerror = () => { this.grassWorker?.terminate(); this.grassWorker = undefined }
      } catch {
        // Ground color still supplies the meadow and woodland cover without grass blades.
      }
    }).catch(error => console.warn('Landscape models unavailable', error))
  }

  get ready() { return this.models.size === 7 && !!this.material }

  addTrees(trees: Tree[], detailed: boolean, samples: number) {
    if (!this.material || trees.length === 0) return undefined
    const group = new Group()
    const tint = new Color()
    const kinds = ['pine', 'broadleaf', 'jungle'] as const
    for (const kind of kinds) {
      const geometry = this.models.get(kind + (detailed ? '_near' : '_far'))
      if (!geometry) continue
      const grove = trees.filter((tree, i) => (tree.type === 'snow' ? 'pine' : tree.type) === kind && (i % samples === 0 || detailed))
      if (!grove.length) continue
      const batch = new InstancedMesh(geometry, this.material, grove.length)
      for (const [index, tree] of grove.entries()) {
        const { x, y, z, size, type } = tree
        const variation = hash(Math.floor(x), Math.floor(z))
        const width = size * (.83 + variation * .28) * (kind === 'pine' ? .92 : 1)
        this.foliage.position.set(x, y, z)
        this.foliage.rotation.set(0, variation * Math.PI * 2, (variation - .5) * .09)
        this.foliage.scale.set(width, size * (kind === 'pine' ? 1 : 1.05), width)
        this.foliage.updateMatrix()
        batch.setMatrixAt(index, this.foliage.matrix)
        tint.set(type === 'snow' ? '#b7c8c0' : type === 'jungle' ? '#cce0ab' : '#f1f0dd')
        tint.multiplyScalar(.77 + variation * .33)
        batch.setColorAt(index, tint)
      }
      batch.castShadow = detailed
      batch.receiveShadow = detailed
      batch.customDepthMaterial = this.depthMaterial
      group.add(batch)
    }
    return group
  }

  updateGrass(position: Vector3, elapsed: number, active: boolean, clearance: number, features: World['mapFeatures']) {
    this.wind.value = elapsed
    this.grass.visible = active && clearance < 33 && position.y > -3.2
    if (!this.grass.visible || !this.grassWorker || !this.material) return
    const tx = Math.floor(position.x / grassCellSize), tz = Math.floor(position.z / grassCellSize)
    const origin = tx + '/' + tz
    if (origin !== this.grassOrigin) {
      this.grassOrigin = origin
      this.queue = []
      this.desired.clear()
      for (let dz = -grassTiles; dz <= grassTiles; dz++) for (let dx = -grassTiles; dx <= grassTiles; dx++) {
        const x = tx + dx, z = tz + dz, key = x + '/' + z
        this.desired.add(key)
        if (!this.grassCells.has(key)) this.queue.push({ key, x, z })
      }
      this.queue.sort((a, b) => Math.hypot(b.x - tx, b.z - tz) - Math.hypot(a.x - tx, a.z - tz))
      for (const [key, batch] of this.grassCells) if (!this.desired.has(key)) {
        batch.removeFromParent()
        batch.dispose()
        this.grassCells.delete(key)
      }
    }
    if (this.result) {
      if (this.desired.has(this.result.key) && !this.grassCells.has(this.result.key)) this.placeGrass(this.result, features)
      this.result = undefined
    }
    const job = !this.waiting && this.queue.pop()
    if (job) {
      this.waiting = true
      this.grassWorker.postMessage({ kind: 'grass', ...job, span: grassCellSize, count: maxGrassPerCell })
    }
  }

  private placeGrass(cell: GrassCell, features: World['mapFeatures']) {
    const geometry = this.models.get('grass')
    if (!geometry || !this.material) return
    const points = cell.placements
    const batch = new InstancedMesh(geometry, this.material, points.length / 4)
    const tint = new Color()
    let count = 0
    for (let i = 0; i < points.length; i += 4) {
      const [x, y, z, variation] = points.subarray(i, i + 4)
      if (features.some(feature => {
        if (feature.points) {
          return feature.points.some(([ax, az], j) => {
            if (!j || Math.abs(ax - x) > 18 || Math.abs(az - z) > 18) return false
            const [bx, bz] = feature.points![j - 1]
            const dx = ax - bx, dz = az - bz
            const t = Math.max(0, Math.min(1, ((x - bx) * dx + (z - bz) * dz) / Math.max(1, dx * dx + dz * dz)))
            return Math.hypot(x - bx - dx * t, z - bz - dz * t) < feature.width / 2 + .4
          })
        }
        return Math.abs(x - feature.x!) < feature.width / 2 + .22 && Math.abs(z - feature.z!) < feature.depth! / 2 + .22
      })) continue
      const mowed = x > -148 && x < 76 && z > -1080 && z < 765
      const height = mowed ? .25 + variation * .39 : .55 + variation * 1.37
      this.foliage.position.set(x, y - .025, z)
      this.foliage.rotation.set(0, variation * Math.PI * 2, 0)
      this.foliage.scale.set(1 + .68 * variation, height, 1 + .68 * variation)
      this.foliage.updateMatrix()
      batch.setMatrixAt(count, this.foliage.matrix)
      tint.set(variation > .79 ? '#e2d799' : '#d8e5a5').multiplyScalar(.82 + variation * .20)
      batch.setColorAt(count++, tint)
    }
    batch.count = count
    this.grass.add(batch)
    this.grassCells.set(cell.key, batch)
  }
}
