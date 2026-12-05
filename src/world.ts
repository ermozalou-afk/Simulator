import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color,
  ConeGeometry, CubeTexture, CylinderGeometry, DirectionalLight, DoubleSide, FogExp2, Group,
  HemisphereLight, IcosahedronGeometry, MeshDepthMaterial, RGBADepthPacking,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, Vector2, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { detailTerrain, Ocean, type TerrainLighting } from './scenery'
import { touchdownMark, type TextureLibrary } from './textures'
import { AirfieldLights } from './airfield-lights'

const sunOffset = new Vector3(-260, 205, -335)
const seaLevel = -3
const cellSize = 300
const divisions = 20
const spacing = cellSize / divisions
const innerRadius = 4
const outerRadius = 8
const launchRamp = { outerX: -770.25, innerX: -718, z: 110, halfWidth: 4.5 }
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const mix = (a: number, b: number, weight: number) => a + (b - a) * weight

function smooth(a: number, b: number, value: number) {
  const x = clamp((value - a) / (b - a), 0, 1)
  return x * x * (3 - 2 * x)
}

function hash(x: number, z: number) {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z)
  const tx = smooth(0, 1, x - ix), tz = smooth(0, 1, z - iz)
  return mix(mix(hash(ix, iz), hash(ix + 1, iz), tx), mix(hash(ix, iz + 1), hash(ix + 1, iz + 1), tx), tz)
}

function mound(x: number, z: number, cx: number, cz: number, sx: number, sz: number) {
  return Math.exp(-(((x - cx) / sx) ** 2 + ((z - cz) / sz) ** 2))
}

function shore(z: number) {
  return -780 + 80 * Math.sin(z / 620) + 60 * Math.cos(z / 370 + .65)
}

function lakeDistance(x: number, z: number) {
  return Math.hypot((x + 445) / 235, (z + 1140) / 350)
}

function riverDistance(x: number, z: number) {
  return Math.abs(x - (700 + Math.sin(z / 440) * 114 + Math.cos(z / 1750) * 155))
}

function inRunwayRegion(x: number, z: number) {
  return x >= -122 && x <= 62 && z >= -1040 && z <= 746
}

function terrainHeight(x: number, z: number) {
  const coastDistance = x - shore(z)
  const lowlands = 6 + 34 * noise(x / 750 + 3, z / 635) + 18 * noise(x / 170, z / 190 + 5)
  const easternRange = mound(x, z, 3300, -2250, 1750, 2300) * 580
  const northernRange = mound(x, z, 1050, -3900, 950, 1350) * 330
  const inlandRidges = 310 * smooth(550, 2100, x) * noise(x / 1510 + 5, z / 1100 + 1) ** 2
  const ridges = (easternRange + northernRange) * (.36 + .64 * noise(x / 290, z / 340) + .28 * noise(x / 105, z / 145))
  const broadHills = 145 * mound(x, z, -50, 1650, 880, 710)
  let height = mix(-22, lowlands + ridges + inlandRidges + broadHills, smooth(-170, 170, coastDistance))
  const riverDepth = -12 + 15 * smooth(13, 69, riverDistance(x, z))
  height = mix(Math.min(height, riverDepth), height, smooth(28, 155, riverDistance(x, z)))
  const lake = lakeDistance(x, z)
  height = mix(-12, height, smooth(.65, 1.15, lake))

  // Blend authored locations into the terrain before quantizing the visible mesh.
  const airfieldDistance = Math.max(-156 - x, x - 76, -1080 - z, z - 765, 0)
  height = mix(0, height, smooth(0, 175, airfieldDistance))
  const townDistance = Math.max(Math.abs(x + 276) - 117, Math.abs(z - 145) - 104, 0)
  height = mix(2, height, smooth(0, 110, townDistance))
  const baseDistance = Math.max(Math.abs(x - 1800) - 125, Math.abs(z - 680) - 490, 0)
  height = mix(30, height, smooth(0, 190, baseDistance))
  const labDistance = Math.max(Math.abs(x - 1120) - 85, Math.abs(z + 1730) - 85, 0)
  return mix(43, height, smooth(0, 145, labDistance))
}

function renderedHeight(x: number, z: number) {
  const x0 = Math.floor(x / spacing) * spacing, z0 = Math.floor(z / spacing) * spacing
  const tx = (x - x0) / spacing, tz = (z - z0) / spacing
  const near = terrainHeight(x0, z0), far = terrainHeight(x0 + spacing, z0 + spacing)
  if (tx + tz <= 1) {
    return near + tx * (terrainHeight(x0 + spacing, z0) - near) + tz * (terrainHeight(x0, z0 + spacing) - near)
  }
  return far + (1 - tx) * (terrainHeight(x0, z0 + spacing) - far) + (1 - tz) * (terrainHeight(x0 + spacing, z0) - far)
}

function launchRampHeight(x: number) {
  const { outerX, innerX, z } = launchRamp
  const deckHeight = seaLevel + .55
  return mix(deckHeight, renderedHeight(innerX, z), (x - outerX) / (innerX - outerX))
}

const earth = new Color('#6d8053')
const grass = new Color('#6f8d47')
const inland = new Color('#426b48')
const scrub = new Color('#5c8160')
const rock = new Color('#788085')
const snow = new Color('#dce5e4')
const sand = new Color('#c7ad7b')
const thermal = new Color('#79884d')

function surfaceColor(x: number, z: number, height: number, color: Color) {
  const variation = noise(x / 155 + 13, z / 175 + 2)
  color.copy(earth).lerp(grass, variation)
  color.lerp(inland, .68 * smooth(.40, .80, noise(x / 530 + 9, z / 600)))
  color.lerp(scrub, .55 * smooth(240, 475, height))
  color.lerp(thermal, .50 * smooth(650, 2000, z) * (1 - smooth(-480, 200, x)))
  color.lerp(rock, .77 * smooth(380, 660, height + 65 * variation))
  color.lerp(snow, smooth(540, 705, height + 70 * variation))
  color.lerp(sand, 1 - smooth(2, 15, height + 1.5 * variation))
  if (inRunwayRegion(x, z)) {
    const stripes = Math.sin(x * .13) * .5 + .5
    color.lerp(grass, .42).multiplyScalar(.96 + stripes * .075)
  }
  color.multiplyScalar(.94 + .12 * noise(13 + x / 35, 38 + z / 35))
}

type Collider = { x: number; z: number; halfX: number; halfZ: number; minY: number; maxY: number; ground: boolean }

export function crossesBox(from: Vector3, to: Vector3, radius: number,
  minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) {
  let enter = 0, exit = 1
  const slabs = [
    [from.x, to.x, minX, maxX],
    [from.y, to.y, minY, maxY],
    [from.z, to.z, minZ, maxZ],
  ]
  for (const [start, end, lower, upper] of slabs) {
    const min = lower - radius, max = upper + radius
    const delta = end - start
    if (Math.abs(delta) < 1e-8) {
      if (start < min || start > max) return false
      continue
    }
    const a = (min - start) / delta, b = (max - start) / delta
    enter = Math.max(enter, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
    if (exit < enter) return false
  }
  return true
}
type Tree = { x: number; y: number; z: number; size: number; type: 'pine' | 'broadleaf' | 'jungle' | 'snow' }
// Scale a segment into the unit sphere so fast movement also detects a crossing.
function crossesEllipsoid(from: Vector3, to: Vector3, radius: number,
  x: number, y: number, z: number, width: number, height: number, depth: number) {
  const scaleX = 1 / (width + radius), scaleY = 1 / (height + radius), scaleZ = 1 / (depth + radius)
  const ax = (from.x - x) * scaleX, ay = (from.y - y) * scaleY, az = (from.z - z) * scaleZ
  const dx = (to.x - from.x) * scaleX, dy = (to.y - from.y) * scaleY, dz = (to.z - from.z) * scaleZ
  const lengthSquared = dx * dx + dy * dy + dz * dz
  const t = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy + az * dz) / lengthSquared)) : 0
  return (ax + t * dx) ** 2 + (ay + t * dy) ** 2 + (az + t * dz) ** 2 <= 1
}

type TerrainChunk = { surface: Mesh; near: boolean; vegetation?: Group; trees: Tree[] }
type Tile = { key: string; x: number; z: number; near: boolean; distance: number }

const treeTrunk = new CylinderGeometry(.17, .24, 1, 6)
const treePine = new ConeGeometry(1, 1, 7)
const treeBroad = new IcosahedronGeometry(1, 1)
const bark = new MeshStandardMaterial({ color: '#55503b', roughness: 1 })
const leafMaterial = new MeshStandardMaterial({ color: '#ffffff', roughness: 1 })
const treePalette = {
  pine: new Color('#355b42'),
  broadleaf: new Color('#507b34'),
  jungle: new Color('#2f6d43'),
  snow: new Color('#aebfba'),
}

function makeTerrain(tileX: number, tileZ: number, material: MeshStandardMaterial, near: boolean) {
  const count = near ? divisions : 5
  const span = cellSize / count
  const originX = tileX * cellSize, originZ = tileZ * cellSize
  const vertices: number[] = [], colors: number[] = [], indices: number[] = []
  const vertexIndices = new Map<string, number>()
  const color = new Color()
  function vertex(x: number, z: number) {
    const key = `${x}/${z}`
    const existing = vertexIndices.get(key)
    if (existing !== undefined) return existing
    const h = terrainHeight(originX + x, originZ + z)
    const index = vertices.length / 3
    vertices.push(x, h, z)
    surfaceColor(originX + x, originZ + z, h, color)
    colors.push(color.r, color.g, color.b)
    vertexIndices.set(key, index)
    return index
  }

  for (let iz = 0; iz < count; iz++) {
    for (let ix = 0; ix < count; ix++) {
      const x = ix * span, z = iz * span
      const corners = [[x, z], [x, z + span], [x + span, z + span], [x + span, z]]
      if (near || (ix > 0 && ix < count - 1 && iz > 0 && iz < count - 1)) {
        const [a, b, c, d] = corners.map(([vx, vz]) => vertex(vx, vz))
        indices.push(a, b, d, c, d, b)
      } else {
        const center = vertex(x + span / 2, z + span / 2)
        const ring: number[] = []
        corners.forEach(([ax, az], edge) => {
          const [bx, bz] = corners[(edge + 1) % 4]
          const boundary = (ax === bx && (ax === 0 || ax === cellSize)) || (az === bz && (az === 0 || az === cellSize))
          const segments = boundary ? span / spacing : 1
          for (let k = 0; k < segments; k++) ring.push(vertex(mix(ax, bx, k / segments), mix(az, bz, k / segments)))
        })
        ring.forEach((value, i) => indices.push(center, value, ring[(i + 1) % ring.length]))
      }
    }
  }

  if (!near) {
    // All four edges share the fine height lattice. Skirts close the transition
    // where the outermost streamed tiles overlap the distant terrain.
    const corners = [[0, 0], [0, cellSize], [cellSize, cellSize], [cellSize, 0]]
    corners.forEach(([ax, az], edge) => {
      const [bx, bz] = corners[(edge + 1) % 4]
      let previousTop = -1, previousBottom = -1
      for (let i = 0; i <= divisions; i++) {
        const top = vertex(mix(ax, bx, i / divisions), mix(az, bz, i / divisions))
        const j = top * 3
        const bottom = vertices.length / 3
        vertices.push(vertices[j], vertices[j + 1] - 100, vertices[j + 2])
        colors.push(colors[j] * .68, colors[j + 1] * .68, colors[j + 2] * .68)
        if (i > 0) indices.push(previousTop, previousBottom, top, top, previousBottom, bottom)
        previousTop = top
        previousBottom = bottom
      }
    })
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3))
  geo.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const normals = geo.getAttribute('normal')
  const normal = new Vector3()
  for (const index of vertexIndices.values()) {
    const x = vertices[index * 3], z = vertices[index * 3 + 2]
    if (x !== 0 && z !== 0 && x !== cellSize && z !== cellSize) continue
    const east = terrainHeight(originX + x + spacing, originZ + z)
    const west = terrainHeight(originX + x - spacing, originZ + z)
    const south = terrainHeight(originX + x, originZ + z + spacing)
    const north = terrainHeight(originX + x, originZ + z - spacing)
    normal.set(west - east, spacing * 2, north - south).normalize()
    normals.setXYZ(index, normal.x, normal.y, normal.z)
  }
  const mesh = new Mesh(geo, material)
  mesh.position.set(originX, 0, originZ)
  mesh.receiveShadow = true
  return mesh
}

function makeDistantTerrain(material: MeshStandardMaterial, x: number, z: number) {
  const size = 17_000, resolution = 80
  const geometry = new PlaneGeometry(size, size, resolution, resolution)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position')
  const colors = new Float32Array(positions.count * 3)
  const color = new Color()
  for (let i = 0; i < positions.count; i++) {
    const worldX = positions.getX(i) + x
    const worldZ = positions.getZ(i) + z
    const height = terrainHeight(worldX, worldZ)
    positions.setY(i, height - 12)
    surfaceColor(worldX, worldZ, height, color)
    color.toArray(colors, i * 3)
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const mesh = new Mesh(geometry, material)
  mesh.position.set(x, 0, z)
  return mesh
}

function addTreeMeshes(trees: Tree[]) {
  const group = new Group()
  const transform = new Object3D()
  const color = new Color()
  const trunkBatch = new InstancedMesh(treeTrunk, bark, trees.length)
  const pineTrees = trees.filter(t => t.type === 'pine' || t.type === 'snow')
  const broadTrees = trees.filter(t => t.type === 'jungle' || t.type === 'broadleaf')
  const pineBatch = pineTrees.length ? new InstancedMesh(treePine, leafMaterial, pineTrees.length * 3) : undefined
  const broadBatch = broadTrees.length ? new InstancedMesh(treeBroad, leafMaterial, broadTrees.length * 3) : undefined
  const matrixAt = (batch: InstancedMesh, index: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    transform.position.set(x, y, z)
    transform.scale.set(sx, sy, sz)
    transform.updateMatrix()
    batch.setMatrixAt(index, transform.matrix)
  }
  trees.forEach((tree, index) => {
    matrixAt(trunkBatch, index, tree.x, tree.y + tree.size * .26, tree.z, tree.size * .22, tree.size * .60, tree.size * .22)
  })
  if (pineBatch) pineTrees.forEach((tree, index) => {
    const { x, y, z, size, type } = tree
    const baseColor = type === 'snow' ? treePalette.pine : treePalette[type]
    matrixAt(pineBatch, index * 3, x, y + size * .58, z, size * .27, size * .72, size * .27)
    pineBatch.setColorAt(index * 3, color.copy(baseColor).multiplyScalar(.84 + .24 * hash(Math.floor(x), Math.floor(z))))
    matrixAt(pineBatch, index * 3 + 1, x, y + size * .86, z, size * .19, size * .65, size * .19)
    pineBatch.setColorAt(index * 3 + 1, color.copy(treePalette[type]).multiplyScalar(1.02))
    matrixAt(pineBatch, index * 3 + 2, x, y + size * .72, z, size * .237, size * .68, size * .237)
    pineBatch.setColorAt(index * 3 + 2, color.copy(baseColor).multiplyScalar(.96))
  })
  if (broadBatch) broadTrees.forEach((tree, index) => {
    const { x, y, z, size, type } = tree
    const dark = .77 + hash(Math.floor(z), Math.floor(x)) * .34
    matrixAt(broadBatch, 3 * index, x, y + size * .78, z, size * .32, size * .28, size * .30)
    broadBatch.setColorAt(3 * index, color.copy(treePalette[type]).multiplyScalar(dark))
    matrixAt(broadBatch, 3 * index + 1, x + size * .15, y + size * .96, z - size * .07, size * .24, size * .24, size * .21)
    broadBatch.setColorAt(3 * index + 1, color.multiplyScalar(1.13))
    matrixAt(broadBatch, 3 * index + 2, x - size * .18, y + size * .83, z + size * .08, size * .20, size * .19, size * .23)
    broadBatch.setColorAt(3 * index + 2, color.copy(treePalette[type]).multiplyScalar(dark * .92))
  })
  for (const batch of [trunkBatch, pineBatch, broadBatch]) {
    if (!batch) continue
    if (batch !== trunkBatch) batch.customDepthMaterial = foliageDepth
    batch.castShadow = true
    batch.receiveShadow = true
    group.add(batch)
  }
  return group
}

const fogColor = '#a4bfce'

function cloudLayer() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 384
  const shadeContext = canvas.getContext('2d')
  const points: number[] = [], offsets: number[] = [], uv: number[] = [], indices: number[] = []
  for (let cluster = 0; cluster < 44; cluster++) {
    const cx = (hash(cluster, 103) - .5) * 11500
    const cz = (hash(cluster, 213) - .5) * 12750
    const cy = 290 + hash(cluster, 358) * 580
    const puffs = 4 + Math.floor(hash(cluster, 444) * 5)
    for (let j = 0; j < puffs; j++) {
      const x = cx + (hash(cluster, j + 27) - .5) * 380
      const z = cz + (hash(cluster, j + 41) - .5) * 330
      const y = cy + hash(cluster, j + 93) * 74
      const width = 115 + hash(cluster, j + 17) * 215
      const height = 50 + hash(cluster, j + 89) * 125
      if (shadeContext) {
        const sx = (x / 11500 + .5) * canvas.width, sz = (z / 12750 + .5) * canvas.height
        const radius = width / 11500 * canvas.width * .79
        const shade = shadeContext.createRadialGradient(sx, sz, 0, sx, sz, radius)
        shade.addColorStop(0, 'rgba(255,255,255,.32)')
        shade.addColorStop(1, 'rgba(255,255,255,0)')
        shadeContext.fillStyle = shade
        shadeContext.fillRect(sx - radius, sz - radius, radius * 2, radius * 2)
      }
      const i = points.length / 3
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        points.push(x, y, z)
        offsets.push((u - .5) * width, (v - .5) * height)
        uv.push(u, v)
      }
      indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  geometry.setAttribute('offset', new BufferAttribute(new Float32Array(offsets), 2))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  geometry.setIndex(indices)
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide,
    uniforms: { cloudTint: { value: new Color(0xffffff) }, cloudDaylight: { value: 1 }, cloudSun: { value: sunOffset.clone().normalize() }, cloudTime: { value: 0 } },
    vertexShader: `
      attribute vec2 offset;
      varying vec2 cloudUv;
      varying float range;
      varying vec3 center;
      void main() {
        cloudUv = uv;
        center = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 viewPos = modelViewMatrix * vec4(position, 1.0);
        range = length(viewPos.xyz);
        viewPos.xy += offset;
        gl_Position = projectionMatrix * viewPos;
      }
    `,
    fragmentShader: `
      varying vec2 cloudUv;
      varying float range;
      varying vec3 center;
      uniform vec3 cloudTint;
      uniform float cloudDaylight;
      uniform vec3 cloudSun;
      uniform float cloudTime;
      float cloudNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fract(sin(dot(i,vec2(12.9898,78.233)))*43758.5453),
                       fract(sin(dot(i+vec2(1.0,0.0),vec2(12.9898,78.233)))*43758.5453), f.x),
                   mix(fract(sin(dot(i+vec2(0.0,1.0),vec2(12.9898,78.233)))*43758.5453),
                       fract(sin(dot(i+vec2(1.0,1.0),vec2(12.9898,78.233)))*43758.5453), f.x), f.y);
      }
      void main() {
        vec2 p = (cloudUv - .5) * 2.0;
        vec2 samplePoint = p + center.xz * .039 + vec2(cloudTime * .003, 0.0);
        float billow = cloudNoise(samplePoint * 3.8) * .19 + cloudNoise(samplePoint * 9.6) * .09
          + cloudNoise(samplePoint * 21.3) * .055;
        float density = 1.0 - smoothstep(.20, .98, length(p * vec2(.89, 1.0)) + billow - .17);
        float opacity = density * .74 * smoothstep(85.0, 245.0, range) * (1.0 - smoothstep(3900.0, 7800.0, range));
        vec3 viewRay = normalize(center - cameraPosition);
        float facingSun = pow(max(0.0, dot(viewRay, cloudSun)), 7.0);
        float rim = density * (1.0 - density) * facingSun;
        vec3 base = mix(vec3(.47, .55, .66) * mix(vec3(1.0), cloudTint, .78), vec3(.96,.97,.99),
                        smoothstep(-.8, .70, p.y + billow - .12));
        gl_FragColor = vec4((base + rim * cloudTint * .68) * cloudDaylight, opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const clouds = new Mesh(geometry, material)
  clouds.frustumCulled = false
  const shade = new CanvasTexture(canvas)
  shade.flipY = false
  return { mesh: clouds, shade }
}

const windTime = { value: 0 }
const foliageDepth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
function swayFoliage(shader: Parameters<MeshStandardMaterial['onBeforeCompile']>[0]) {
  shader.uniforms.windTime = windTime
  shader.vertexShader = 'uniform float windTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    #ifdef USE_INSTANCING
      vec2 windSeed = instanceMatrix[3].xz;
      float gust = sin(windTime * 1.55 + dot(windSeed, vec2(.014, .009)))
        + .28 * sin(windTime * 3.1 + (windSeed.x - windSeed.y) * .04);
      transformed.xz += vec2(.84,-.54) * gust * (.030 + .051 * max(position.y, 0.0));
    #endif
  `)
}
foliageDepth.onBeforeCompile = swayFoliage
leafMaterial.onBeforeCompile = (shader) => {
  swayFoliage(shader)
  shader.vertexShader = 'varying float crownOcclusion;\n' + shader.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\ncrownOcclusion = smoothstep(.10,.82,length(position.xz)) * .45 + (position.y + 1.0) * .18;')
  shader.fragmentShader = 'varying float crownOcclusion;\n' + shader.fragmentShader.replace('#include <color_fragment>',
    '#include <color_fragment>\ndiffuseColor.rgb *= .70 + .34 * clamp(crownOcclusion,0.0,1.0);')
}

const asphalt = new MeshStandardMaterial({ color: '#444b47', roughness: .91 })
const apronMaterial = new MeshStandardMaterial({ color: '#696d64', roughness: 1 })
const marking = new MeshBasicMaterial({ color: '#dddfcb' })
const taxiPaint = new MeshBasicMaterial({ color: '#ccaa47' })
const trim = new MeshStandardMaterial({ color: '#334145', roughness: .75 })
const blueGlass = new MeshStandardMaterial({ color: '#4c777f', roughness: .28, metalness: .17 })
const roofMetal = new MeshStandardMaterial({ color: '#314a51', roughness: .77 })
const door = new MeshStandardMaterial({ color: '#253336', roughness: 1 })
const concrete = new MeshStandardMaterial({ color: '#929084', roughness: 1 })
const oakWood = new MeshStandardMaterial({ color: '#6f5438', roughness: .95 })
const red = new MeshStandardMaterial({ color: '#a44a38', roughness: .87 })

function indexedGeometry(geometry: BufferGeometry) {
  geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, index) => index))
  return geometry
}

export class World {
  readonly locations = {
    spawn: new Vector3(-32, 0, 510),
    service: new Vector3(-82, 0, 492),
    hospital: new Vector3(-250, 2, 176),
    lab: new Vector3(1120, 43, -1730),
    military: new Vector3(1800, 30, 680),
    marina: new Vector3(-754, seaLevel, 115),
    town: new Vector3(-270, 2, 90),
    runway: new Vector3(0, 0, 0),
  }

  private readonly ground = new Group()
  private readonly landmarks = new Group()
  private readonly lamps = new AirfieldLights()
  private readonly chunks = new Map<string, TerrainChunk>()
  private readonly colliders: Collider[] = []
  private readonly treeData = new Map<string, Tree[]>()
  readonly windDirection = new Vector3(.84, 0, -.54).normalize()
  readonly sunlight = new DirectionalLight('#fff0d8', 2.25)
  readonly ambientLight = new HemisphereLight('#d9e8ff', '#79765d', 1.25)
  private readonly windsock = new Group()
  private readonly terrainMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 1 })
  private readonly ocean = new Ocean(renderedHeight, seaLevel)
  private readonly cloudSystem = cloudLayer()
  private readonly clouds = this.cloudSystem.mesh
  private readonly terrainLighting: TerrainLighting = {
    cloudMap: { value: this.cloudSystem.shade }, cloudProjection: { value: new Vector2() },
    cloudOffset: { value: new Vector2() }, cloudStrength: { value: .22 }, detail: { value: 1 },
  }
  private readonly windowLight = { value: 0 }
  private distantTerrain?: Mesh
  private pendingChunks: Tile[] = []
  private readonly fog: FogExp2
  private detail = 1
  lightLevel = .32
  private lastX = Infinity
  private lastZ = Infinity

  constructor(scene: Scene, private readonly textures?: TextureLibrary) {
    this.fog = new FogExp2(fogColor, .00019)
    scene.fog = this.fog
    scene.add(this.ocean.group, this.clouds, this.ground, this.landmarks, this.lamps.group)
    this.applyMaterials()
    this.sunlight.position.set(-260, 205, -335)
    this.sunlight.castShadow = true
    this.sunlight.shadow.mapSize.set(2048, 2048)
    Object.assign(this.sunlight.shadow.camera, { left: -180, right: 180, bottom: -180, top: 180, far: 1000 })
    this.sunlight.shadow.normalBias = .045
    scene.add(this.ambientLight, this.sunlight, this.sunlight.target)
    this.buildAirfield()
    this.buildTown()
    this.buildSpecialSites()
    this.lamps.finishStreets()
    this.batchLandmarks()
    this.update(this.locations.spawn, 0)
  }

  private applyMaterials() {
    const textures = this.textures
    if (!textures) return
    asphalt.color.set('#828985')
    apronMaterial.color.set('#938b7c')
    concrete.color.set('#b4b1a6')
    roofMetal.color.set('#83989f')
    textures.apply(asphalt, 'asphalt', .68)
    textures.apply(apronMaterial, 'concrete', .65)
    textures.apply(concrete, 'concrete', .7)
    textures.apply(roofMetal, 'corrugated', .7)
    textures.apply(door, 'corrugated', .8)
    textures.apply(blueGlass, 'glass', .07)
    blueGlass.onBeforeCompile = shader => {
      shader.uniforms.windowLight = this.windowLight
      shader.fragmentShader = 'uniform float windowLight;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        vec2 inset = vMapUv + normalize(vViewPosition).xy * .094;
        vec2 windowCell = fract(inset * vec2(3.0, 2.0));
        float pane = smoothstep(.07,.13,windowCell.x) * (1.0-smoothstep(.86,.95,windowCell.x))
          * smoothstep(.08,.15,windowCell.y) * (1.0-smoothstep(.80,.95,windowCell.y));
        float room = .22 + .48 * sin(floor(inset.x * 3.0) * 3.12 + .8) * .5 + .31 * inset.y;
        totalEmissiveRadiance += vec3(1.0,.62,.29) * pane * room * windowLight * 1.65;
      `)
    }
    detailTerrain(this.terrainMaterial, textures, this.terrainLighting)
  }

  setAtmosphere(fog: Color, sun: Vector3, tint: Color, lamps: number) {
    this.fog.color.copy(fog)
    this.lightLevel = lamps
    this.lamps.setTime(lamps)
    this.ocean.setAtmosphere(fog, sun, tint, lamps)
    this.windowLight.value = lamps
    const projection = 580 / Math.max(sun.y, .23)
    this.terrainLighting.cloudProjection.value.set(sun.x * projection, sun.z * projection)
    this.terrainLighting.cloudStrength.value = .23 * (1 - lamps * .64)
    this.clouds.material.uniforms.cloudSun.value.copy(sun)
    this.clouds.material.uniforms.cloudTint.value.copy(tint)
    this.clouds.material.uniforms.cloudDaylight.value = 1 - lamps * .69
  }

  setSkyReflection(sky: CubeTexture) {
    this.ocean.setSkyReflection(sky)
  }

  setGraphicsDetail(detail: number) {
    if (this.detail === detail) return
    this.detail = detail
    this.terrainLighting.detail.value = detail
    this.ocean.setDetail(detail)
    this.lastX = Infinity
  }

  sample(x: number, z: number) {
    if (x >= launchRamp.outerX && x <= launchRamp.innerX && Math.abs(z - launchRamp.z) <= launchRamp.halfWidth) {
      const height = launchRampHeight(x)
      return { floor: height, height, water: false }
    }
    const marina = this.locations.marina
    const onMainPier = Math.abs(x - marina.x) <= 22 && Math.abs(z - marina.z - 8) <= 2.5
    const onSidePier = Math.abs(x - marina.x + 20) <= 2.5 && Math.abs(z - marina.z - 14) <= 7.5
    if (onMainPier || onSidePier) {
      const height = seaLevel + (onMainPier ? .94 : .91)
      return { floor: height, height, water: false }
    }
    const floor = renderedHeight(x, z)
    const water = floor < seaLevel
    return { floor, height: water ? seaLevel : floor, water }
  }

  blocks(x: number, z: number, radius: number) {
    for (const { x: cx, z: cz, halfX, halfZ, ground } of this.colliders) {
      if (!ground) continue
      const dx = Math.max(Math.abs(cx - x) - halfX, 0)
      const dz = Math.max(Math.abs(cz - z) - halfZ, 0)
      if (dx * dx + dz * dz < radius * radius) return true
    }
    const tx = Math.floor(x / cellSize), tz = Math.floor(z / cellSize)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const tree of this.treesAt(tx + dx, tz + dz)) {
          const reach = radius + tree.size * .053
          if ((tree.x - x) ** 2 + (tree.z - z) ** 2 < reach * reach) return true
        }
      }
    }
    return false
  }

  hitsStructure(from: Vector3, to: Vector3, radius: number) {
    return this.colliders.some(({ x, z, halfX, halfZ, minY, maxY }) =>
      crossesBox(from, to, radius, x - halfX, minY, z - halfZ, x + halfX, maxY, z + halfZ))
  }

  prepareCollisionAt(x: number, z: number) {
    const tx = Math.floor(x / cellSize), tz = Math.floor(z / cellSize)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) this.treesAt(tx + dx, tz + dz)
    }
  }

  hitsTree(from: Vector3, to: Vector3, radius: number) {
    // Tallest trees are under 27 m. The extra margin covers their crowns.
    const margin = 12 + radius
    const minX = Math.min(from.x, to.x) - margin, maxX = Math.max(from.x, to.x) + margin
    const minZ = Math.min(from.z, to.z) - margin, maxZ = Math.max(from.z, to.z) + margin
    for (let tz = Math.floor(minZ / cellSize); tz <= Math.floor(maxZ / cellSize); tz++) {
      for (let tx = Math.floor(minX / cellSize); tx <= Math.floor(maxX / cellSize); tx++) {
        const trees = this.treesAt(tx, tz)
        for (const { x, y, z, size, type } of trees) {
          if (x < minX || x > maxX || z < minZ || z > maxZ
            || Math.min(from.y, to.y) > y + size * 1.2 + radius
            || Math.max(from.y, to.y) < y - radius) continue
          if (crossesEllipsoid(from, to, radius, x, y + size * .27, z, size * .053, size * .31, size * .053)) return true
          if (type === 'pine' || type === 'snow') {
            if (crossesEllipsoid(from, to, radius, x, y + size * .52, z, size * .23, size * .30, size * .23)
              || crossesEllipsoid(from, to, radius, x, y + size * .78, z, size * .15, size * .34, size * .15)) return true
          } else if (crossesEllipsoid(from, to, radius, x, y + size * .78, z, size * .32, size * .28, size * .30)
            || crossesEllipsoid(from, to, radius, x + size * .15, y + size * .96, z - size * .07, size * .24, size * .24, size * .21)
            || crossesEllipsoid(from, to, radius, x - size * .18, y + size * .83, z + size * .08, size * .20, size * .19, size * .23)) return true
        }
      }
    }
    return false
  }

  update(position: Vector3, elapsed: number) {
    if (this.sunlight.castShadow) {
      this.sunlight.target.position.copy(position)
      this.sunlight.position.copy(position).add(sunOffset)
    }
    this.windsock.rotation.y = Math.atan2(-this.windDirection.z, this.windDirection.x) + Math.sin(elapsed * 1.9) * .16
    this.windsock.rotation.z = -.16 + Math.sin(elapsed * 3.2) * .07
    windTime.value = elapsed
    this.lamps.update(position, elapsed)
    this.ocean.update(position, elapsed)
    this.clouds.material.uniforms.cloudTime.value = elapsed
    this.clouds.position.x = elapsed * this.windDirection.x * 2.2 + Math.round(position.x / 9000) * 9000
    this.clouds.position.z = elapsed * this.windDirection.z * 2.2 + Math.round(position.z / 9000) * 9000
    this.terrainLighting.cloudOffset.value.set(this.clouds.position.x, this.clouds.position.z)
    const distantX = Math.round(position.x / 2400) * 2400
    const distantZ = Math.round(position.z / 2400) * 2400
    if (!this.distantTerrain || this.distantTerrain.position.x !== distantX || this.distantTerrain.position.z !== distantZ) {
      this.distantTerrain?.removeFromParent()
      this.distantTerrain?.geometry.dispose()
      this.distantTerrain = makeDistantTerrain(this.terrainMaterial, distantX, distantZ)
      this.ground.add(this.distantTerrain)
    }
    const tx = Math.floor(position.x / cellSize), tz = Math.floor(position.z / cellSize)
    if (tx !== this.lastX || tz !== this.lastZ) {
      this.lastX = tx
      this.lastZ = tz
      const radius = this.detail === 0 ? 6 : outerRadius
      const wanted = new Set<string>()
      this.pendingChunks = []
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = tx + dx, z = tz + dz
          const key = `${x}/${z}`
          const distance = Math.max(Math.abs(dx), Math.abs(dz))
          const near = distance <= (this.detail === 0 ? 2 : innerRadius)
          wanted.add(key)
          if (this.chunks.get(key)?.near !== near) this.pendingChunks.push({ key, x, z, near, distance })
        }
      }
      for (const [key, chunk] of this.chunks) {
        if (!wanted.has(key)) {
          this.removeChunk(chunk)
          this.chunks.delete(key)
        }
      }
      this.pendingChunks.sort((a, b) => b.distance - a.distance)
    }

    // Keep nearby collision geometry present and spread the distant work over frames.
    const deadline = performance.now() + 5
    while (this.pendingChunks.length > 0) {
      const tile = this.pendingChunks[this.pendingChunks.length - 1]
      if (tile.distance > 1 && performance.now() >= deadline) break
      this.pendingChunks.pop()
      this.addChunk(tile)
    }
  }

  private addChunk({ key, x, z, near }: Tile) {
    const current = this.chunks.get(key)
    if (current) this.removeChunk(current)
    const surface = makeTerrain(x, z, this.terrainMaterial, near)
    const trees = near ? this.treesAt(x, z) : []
    const vegetation = trees.length ? addTreeMeshes(trees) : undefined
    this.chunks.set(key, { surface, near, trees, vegetation })
    this.ground.add(surface)
    if (vegetation) this.ground.add(vegetation)
  }

  private removeChunk(chunk: TerrainChunk) {
    chunk.surface.removeFromParent()
    chunk.surface.geometry.dispose()
    chunk.vegetation?.traverse(object => {
      if (object instanceof InstancedMesh) object.dispose()
    })
    chunk.vegetation?.removeFromParent()
  }

  private treesAt(tx: number, tz: number) {
    const key = `${tx}/${tz}`
    const cached = this.treeData.get(key)
    if (cached) return cached
    const trees = this.treesFor(tx, tz)
    if (this.treeData.size >= 420) {
      const oldest = this.treeData.keys().next().value
      if (oldest !== undefined) this.treeData.delete(oldest)
    }
    this.treeData.set(key, trees)
    return trees
  }

  private batchLandmarks() {
    const byMaterial = new Map<Mesh['material'], Map<string, Mesh[]>>()
    for (const object of this.landmarks.children) {
      if (!(object instanceof Mesh) || Array.isArray(object.material)
        || object.material.transparent || object.geometry.groups.length > 1 && !(object.geometry instanceof BoxGeometry)) continue
      const attributes = Object.keys(object.geometry.attributes).sort().join(',')
      const key = `${object.castShadow}/${object.receiveShadow}/${attributes}`
      const groups = byMaterial.get(object.material) ?? new Map<string, Mesh[]>()
      const batch = groups.get(key) ?? []
      batch.push(object)
      groups.set(key, batch)
      byMaterial.set(object.material, groups)
    }
    for (const [material, groups] of byMaterial) {
      for (const batch of groups.values()) {
        if (batch.length < 2) continue
        const copies = batch.map(mesh => {
          mesh.updateMatrix()
          return mesh.geometry.clone().applyMatrix4(mesh.matrix)
        })
        const merged = mergeGeometries(copies.map(geometry => geometry.index ? geometry : indexedGeometry(geometry)))
        for (const geometry of copies) geometry.dispose()
        if (!merged) continue
        const mesh = new Mesh(merged, material)
        mesh.castShadow = batch[0].castShadow
        mesh.receiveShadow = batch[0].receiveShadow
        this.landmarks.add(mesh)
        for (const object of batch) {
          object.geometry.dispose()
          object.removeFromParent()
        }
      }
    }
  }

  private treesFor(tx: number, tz: number) {
    const trees: Tree[] = []
    for (let iz = 0; iz < 8; iz++) {
      for (let ix = 0; ix < 8; ix++) {
        const sx = tx * 8 + ix, sz = tz * 8 + iz
        const x = (sx + .12 + .76 * hash(sx, 17 + sz)) * cellSize / 8
        const z = (sz + .12 + .76 * hash(sx + 52, sz)) * cellSize / 8
        const y = renderedHeight(x, z)
        if (y < 3 || y > 695 || inRunwayRegion(x, z) || Math.hypot(x + 276, z - 146) < 184) continue
        if (Math.abs(x - 1800) < 220 && Math.abs(z - 680) < 555) continue
        if (Math.hypot(x - 1120, z + 1730) < 125 || Math.abs(z - 115) < 10 && x > -755 && x < -90) continue
        if (Math.abs(z - 430) < 8 && x > -245 && x < -118) continue
        const woodland = noise(x / 460 + 21, z / 420 + 4)
        const threshold = x > 1130 || z > 1250 ? .31 : .46
        if (woodland * .68 + hash(sx + 36, sz - 43) * .32 < threshold) continue
        const type = y > 490 ? 'snow' : z > 1470 && x < 640 ? 'jungle' : woodland > .65 ? 'broadleaf' : 'pine'
        const size = (type === 'jungle' ? 16 : type === 'broadleaf' ? 10 : 9) + hash(sx + 18, sz - 64) * 11
        trees.push({ x, y, z, size, type })
      }
    }
    return trees
  }

  private box(x: number, y: number, z: number, width: number, height: number, depth: number, material: MeshStandardMaterial | MeshBasicMaterial, solid: boolean | 'air' = false) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), material)
    mesh.position.set(x, y, z)
    mesh.receiveShadow = true
    if (solid) {
      mesh.castShadow = true
      this.colliders.push({ x, z, halfX: width / 2, halfZ: depth / 2, minY: y - height / 2, maxY: y + height / 2, ground: solid === true })
    }
    this.landmarks.add(mesh)
    return mesh
  }

  private flat(x: number, y: number, z: number, width: number, depth: number, material: MeshStandardMaterial | MeshBasicMaterial) {
    const geometry = new PlaneGeometry(width, depth)
    if (material === asphalt || material === apronMaterial) {
      const uv = geometry.getAttribute('uv')
      const repeat = material === asphalt ? 6 : 12
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / repeat, uv.getY(i) * depth / repeat)
    }
    const plane = new Mesh(geometry, material)
    plane.rotation.x = -Math.PI / 2
    plane.position.set(x, y, z)
    plane.receiveShadow = true
    this.landmarks.add(plane)
    return plane
  }

  private ribbon(points: readonly [number, number][], width: number) {
    const values: number[] = [], faces: number[] = []
    for (let i = 0; i < points.length; i++) {
      const [x, z] = points[i]
      const [px, pz] = points[Math.max(0, i - 1)]
      const [nx, nz] = points[Math.min(points.length - 1, i + 1)]
      const length = Math.hypot(nx - px, nz - pz) || 1
      const sx = (nz - pz) * width / (2 * length), sz = (px - nx) * width / (2 * length)
      for (const side of [-1, 1]) {
        const edgeX = x + sx * side, edgeZ = z + sz * side
        values.push(edgeX, renderedHeight(edgeX, edgeZ) + .055, edgeZ)
      }
      if (i) {
        const a = 2 * i - 2
        faces.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
      }
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(values), 3))
    geometry.setIndex(faces)
    geometry.computeVertexNormals()
    const road = new Mesh(geometry, asphalt)
    road.receiveShadow = true
    this.landmarks.add(road)
  }

  private sign(label: string, x: number, y: number, z: number, width: number, height: number, angle: number, color = '#2c4548', background = '#e7e7d4') {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 128
    const context = canvas.getContext('2d')
    if (!context) return
    context.fillStyle = background
    context.fillRect(0, 0, 512, 128)
    context.fillStyle = color
    context.font = 'bold 73px sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(label, 256, 67, 460)
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    const panel = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ map, side: DoubleSide }))
    panel.position.set(x, y, z)
    panel.rotation.y = angle
    this.landmarks.add(panel)
  }

  private runway(x: number, y: number, z: number, length: number, width: number, labels = true) {
    this.lamps.addRunway(x, y, z, length, width)
    this.flat(x, y + .028, z, width, length, asphalt)
    for (const side of [-1, 1]) {
      this.flat(x + side * (width / 2 - 1.2), y + .047, z, .24, length - 10, marking)
      for (let i = 0; i < 6; i++) {
        for (const end of [-1, 1]) {
          this.flat(x + side * (2.5 + 2.15 * i), y + .048, z + end * (length / 2 - 21), 1.15, 20, marking)
        }
      }
    }
    for (let d = -length / 2 + 78; d <= length / 2 - 78; d += 34) {
      this.flat(x, y + .049, z + d, .41, 15, marking)
    }
    if (labels) {
      const rubber = new MeshBasicMaterial({ map: touchdownMark(), transparent: true, depthWrite: false })
      for (const end of [-1, 1]) this.flat(x, y + .045, z + end * (length / 2 - 144), 10, 160, rubber)
      for (const end of [-1, 1]) {
        const canvas = document.createElement('canvas')
        canvas.width = 128
        canvas.height = 128
        const c = canvas.getContext('2d')
        if (!c) continue
        c.fillStyle = '#e4e6d6'
        c.font = 'bold 104px sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText(end > 0 ? '36' : '18', 64, 69)
        const map = new CanvasTexture(canvas)
        map.colorSpace = SRGBColorSpace
        const plate = this.flat(x, y + .052, z + end * (length / 2 - 51), 8, 11, new MeshBasicMaterial({ map, transparent: true, depthWrite: false }))
        plate.rotateZ(end < 0 ? Math.PI : 0)
      }
    }
  }

  private building(x: number, y: number, z: number, width: number, depth: number, height: number, wall: MeshStandardMaterial, windows = true) {
    this.box(x, y + height / 2, z, width, height, depth, wall, true)
    this.box(x, y + height + .25, z, width + .5, .5, depth + .5, roofMetal, 'air')
    if (windows) {
      const count = Math.max(2, Math.floor(width / 4))
      for (let i = 0; i < count; i++) {
        const xn = x + (i + .5 - count / 2) * (width / count)
        this.box(xn, y + height * .60, z + depth / 2 + .01, width / (count * 1.8), height * .24, .08, blueGlass)
      }
    }
  }

  private buildAirfield() {
    this.runway(0, 0, -150, 1700, 34)
    this.flat(-48, .018, 483, 61, 110, apronMaterial)
    this.flat(-9, .019, 490, 32, 14, apronMaterial)
    this.flat(-9, .054, 490, 32, .25, taxiPaint)
    this.flat(-24.4, .041, 483, .19, 110, taxiPaint)
    for (let i = 0; i < 4; i++) {
      const z = 445 + i * 18
      this.flat(-34, .042, z, 13, .12, marking)
      this.flat(-40.5, .042, z + 4, .12, 8, marking)
    }
    this.building(-97, 0, 482, 26, 29, 8, concrete, false)
    this.box(-84, 3.4, 482, .14, 6.3, 18.5, door)
    for (let i = -4; i <= 4; i++) this.box(-83.91, 3.4, 482 + i * 2, .08, 6.3, .075, trim)
    this.sign('ALDER FIELD', -83.87, 7.07, 482, 16, 1.9, Math.PI / 2)
    this.building(-98, 0, 516, 16, 15, 4, concrete)
    this.sign('SERVICE', -98, 3.43, 523.56, 6, 1.5, 0)
    this.building(-72, 0, 447, 9.5, 9, 3.8, roofMetal)
    this.box(-72, 7.1, 447, 4.2, 6.8, 4.2, concrete, 'air')
    this.box(-72, 11.3, 447, 6.6, 2.2, 6.7, blueGlass, 'air')
    this.box(-72, 12.62, 447, 6.9, .45, 7, roofMetal, 'air')
    this.box(-72, 14.3, 447, .22, 3.2, .22, trim, 'air')
    this.box(-72, 15.6, 447, 2.9, .13, .15, trim, 'air')
    this.box(-53, 3.1, 449, .12, 6.2, .12, trim, 'air')
    const sock = new Mesh(new CylinderGeometry(.14, .43, 2.25, 12, 1, true), red)
    sock.rotation.z = Math.PI / 2
    sock.position.x = 1.12
    this.windsock.position.set(-53, 6, 449)
    this.windsock.add(sock)
    this.landmarks.add(this.windsock)
    this.buildGroundCrew(-49, 0, 499)
    this.buildGroundCrew(-62, 0, 472)
  }

  private buildGroundCrew(x: number, y: number, z: number) {
    const vest = new MeshStandardMaterial({ color: '#dca23f', roughness: .91 })
    const skin = new MeshStandardMaterial({ color: '#a66f53', roughness: 1 })
    this.box(x, y + 1.13, z, .40, .57, .24, vest)
    this.box(x, y + .92, z, .401, .08, .242, marking)
    this.box(x - .11, y + .48, z, .16, .86, .17, trim)
    this.box(x + .11, y + .48, z, .16, .86, .17, trim)
    this.box(x + .27, y + 1.08, z, .13, .55, .13, trim).rotation.z = .13
    this.box(x - .36, y + 1.55, z, .12, .63, .14, trim).rotation.z = .58
    const head = new Mesh(new SphereGeometry(.135, 9, 6), skin)
    head.position.set(x, y + 1.62, z)
    this.landmarks.add(head)
    this.box(x - .51, y + 1.92, z, .09, .27, .07, vest).rotation.z = .58
    this.colliders.push({ x, z, halfX: .25, halfZ: .16, minY: y, maxY: y + 1.8, ground: true })
  }

  private buildTown() {
    this.flat(-273, 2.02, 145, 213, 11, asphalt)
    this.flat(-253, 2.022, 145, 10, 168, asphalt)
    for (let x = -368; x < -172; x += 21) this.lamps.addStreet(x, 2, 152)
    for (let z = 66; z < 224; z += 22) this.lamps.addStreet(-260, 2, z)
    const brick = new MeshStandardMaterial({ color: '#935e4b', roughness: 1 })
    const plaster = new MeshStandardMaterial({ color: '#b3ad94', roughness: .98 })
    this.textures?.apply(brick, 'brick', .72)
    this.textures?.apply(plaster, 'concrete', .54)
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        const x = -355 + col * 36, z = 85 + row * 50
        if (Math.abs(x + 250) < 24 && Math.abs(z - 176) < 22 || Math.abs(x + 253) < 9 || Math.abs(z - 145) < 12) continue
        const h = 6 + 13 * hash(col + 62, row)
        this.building(x, 2, z, 14 + col, 17, h, col % 3 ? plaster : brick)
      }
    }
    this.building(-252, 2, 195, 32, 18, 8, concrete)
    this.sign('HOSPITAL', -252, 6.1, 185.86, 13, 2.6, Math.PI, '#e9e9dc', '#476659')
    const roadToMarina: [number, number][] = []
    for (let x = -340; x >= -740; x -= 12) roadToMarina.push([x, 115])
    this.ribbon(roadToMarina, 6.7)
    const airfieldRoad: [number, number][] = []
    for (let x = -93; x >= -250; x -= 10) airfieldRoad.push([x, 430])
    for (let z = 425; z >= 193; z -= 10) airfieldRoad.push([-250, z])
    this.ribbon(airfieldRoad, 6.6)
  }

  private buildSpecialSites() {
    const military = this.locations.military
    this.runway(military.x, military.y, military.z, 900, 32, false)
    this.flat(military.x - 53, military.y + .025, military.z + 182, 98, 148, apronMaterial)
    this.building(military.x - 81, military.y, military.z + 160, 42, 42, 13, trim)
    this.sign('NORTH BASE', military.x - 81, military.y + 10, military.z + 181.05, 16, 2.8, 0)
    const lab = this.locations.lab
    this.flat(lab.x, lab.y + .031, lab.z, 150, 115, apronMaterial)
    this.building(lab.x + 23, lab.y, lab.z - 18, 46, 26, 11, roofMetal)
    this.sign('RESEARCH', lab.x + 23, lab.y + 8.6, lab.z - 4.92, 16, 2.9, 0)
    this.building(lab.x - 34, lab.y, lab.z - 13, 16, 20, 7, concrete)
    this.flat(lab.x, lab.y + .048, lab.z + 37, 24, 24, taxiPaint)
    const marina = this.locations.marina
    const { innerX, outerX, z, halfWidth } = launchRamp
    const rampGeometry = new BufferGeometry()
    const yOuter = launchRampHeight(outerX) + .015
    const yInner = launchRampHeight(innerX) + .015
    rampGeometry.setAttribute('position', new BufferAttribute(new Float32Array([
      outerX, yOuter, z - halfWidth, outerX, yOuter, z + halfWidth,
      innerX, yInner, z - halfWidth, innerX, yInner, z + halfWidth,
    ]), 3))
    rampGeometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 0, 1, 4, 0, 4, 1]), 2))
    rampGeometry.setIndex([0, 1, 2, 1, 3, 2])
    rampGeometry.computeVertexNormals()
    const ramp = new Mesh(rampGeometry, concrete)
    ramp.receiveShadow = true
    this.landmarks.add(ramp)
    for (let x = outerX + 6; x < -740; x += 8) {
      this.box(x, launchRampHeight(x) - 1.12, z - halfWidth + .25, .48, 2.2, .48, oakWood, 'air')
      this.box(x, launchRampHeight(x) - 1.12, z + halfWidth - .25, .48, 2.2, .48, oakWood, 'air')
    }
    this.box(marina.x, seaLevel + .72, marina.z + 8, 44, .44, 5, oakWood, 'air')
    this.box(marina.x - 20, seaLevel + .70, marina.z + 14, 5, .42, 15, oakWood, 'air')
    for (let i = -3; i <= 3; i++) this.box(marina.x + 6 * i, seaLevel + .32, marina.z + 8, .34, 3.5, .34, oakWood, 'air')
    this.sign('MARINA', marina.x + 17, seaLevel + 2.2, marina.z + 8, 5, 1.12, 0)
    for (const x of [-773, -758, -741]) this.lamps.addStreet(x, seaLevel + .94, 122)
  }
}
