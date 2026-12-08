import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three'

export const seaLevel = -3
export const cellSize = 300
const divisions = 20
const spacing = cellSize / divisions
export const launchRamp = { outerX: -770.25, innerX: -718, z: 110, halfWidth: 4.5 }
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const mix = (a: number, b: number, weight: number) => a + (b - a) * weight

export function smooth(a: number, b: number, value: number) {
  const x = clamp((value - a) / (b - a), 0, 1)
  return x * x * (3 - 2 * x)
}

export function hash(x: number, z: number) {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function noise(x: number, z: number) {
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

// A broad alluvial floor, then the foothills and the eastern ridge system.
function valleyFloor(x: number, z: number) {
  const center = 430 + Math.sin(z / 1180) * 280 + Math.sin(z / 310) * 45
  return 1 - smooth(470, 1400, Math.abs(x - center))
}

export function terrainHeight(x: number, z: number) {
  const coastDistance = x - shore(z)
  const wx = x + (noise(x / 690 + 17, z / 910) - .5) * 390
  const wz = z + (noise(x / 810, z / 780 + 27) - .5) * 480
  const plains = valleyFloor(x, z)
  const lowlands = 7 + (1 - plains * .76) * (
    26 * noise(x / 1010 + 3, z / 900) + 11 * noise(x / 250, z / 270 + 5)
    + 3 * noise(x / 76 + 28, z / 90))
  const easternRange = mound(wx, wz, 3550, -2250, 1580, 2350) * 630
  const northernRange = mound(wx, wz, 1120, -4060, 1030, 1280) * 360
  const inlandRidges = 310 * smooth(550, 2100, x) * noise(x / 1510 + 5, z / 1100 + 1) ** 2
  const spine = 1 - Math.abs(2 * noise((x + z * .30) / 410, z / 810 + 10) - 1)
  const ridges = (easternRange + northernRange) * (.43 + .40 * spine ** 2
    + .30 * noise(x / 230, z / 290) + .16 * noise(x / 88, z / 140))
  const foothills = Math.max(
    mound(wx, wz, 1410, -1680, 650, 950) * 124,
    mound(wx, wz, 2160, 2050, 840, 620) * 162,
    mound(wx, wz, 380, 2480, 830, 620) * 89,
  )
  const broadHills = 104 * mound(wx, wz, -240, 1780, 620, 830)
  let height = mix(-22, lowlands + ridges + inlandRidges + foothills + broadHills, smooth(-170, 170, coastDistance))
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

const elevationCache = new Map<string, number>()

function latticeHeight(x: number, z: number) {
  const key = x + '/' + z
  const cached = elevationCache.get(key)
  if (cached !== undefined) return cached
  const height = terrainHeight(x, z)
  if (elevationCache.size >= 24_000) elevationCache.delete(elevationCache.keys().next().value!)
  elevationCache.set(key, height)
  return height
}

export function renderedHeight(x: number, z: number) {
  const x0 = Math.floor(x / spacing) * spacing, z0 = Math.floor(z / spacing) * spacing
  const tx = (x - x0) / spacing, tz = (z - z0) / spacing
  const near = latticeHeight(x0, z0), far = latticeHeight(x0 + spacing, z0 + spacing)
  if (tx + tz <= 1) {
    return near + tx * (latticeHeight(x0 + spacing, z0) - near) + tz * (latticeHeight(x0, z0 + spacing) - near)
  }
  return far + (1 - tx) * (latticeHeight(x0, z0 + spacing) - far) + (1 - tz) * (latticeHeight(x0 + spacing, z0) - far)
}

export function launchRampHeight(x: number) {
  const { outerX, innerX, z } = launchRamp
  const deckHeight = seaLevel + .55
  return mix(deckHeight, renderedHeight(innerX, z), (x - outerX) / (innerX - outerX))
}

const stands = [
  [-400, -1620, 360, 530], [-435, 1470, 330, 540], [-40, 2580, 465, 720],
  [1110, 1760, 430, 620], [2100, 1890, 640, 430], [1470, -760, 420, 510],
  [2150, -2090, 700, 570], [3060, -540, 790, 820], [570, -3090, 500, 530],
  [1210, -4050, 430, 710], [3990, -2390, 980, 710], [3230, 1780, 710, 650],
] as const

export function woodlandCover(x: number, z: number, y: number): number {
  if (y < 3 || y > 695 || inRunwayRegion(x, z) || Math.hypot(x + 276, z - 146) < 184) return 0
  if (Math.abs(x - 1800) < 220 && Math.abs(z - 680) < 555) return 0
  if (Math.hypot(x - 1120, z + 1730) < 125 || Math.abs(z - 115) < 10 && x > -755 && x < -90) return 0
  if (Math.abs(z - 430) < 8 && x > -245 && x < -118) return 0
  const warpX = x + (noise(x / 250, z / 310) - .5) * 250
  const warpZ = z + (noise(x / 300 + 19, z / 237) - .5) * 280
  let edge = 2
  for (const [cx, cz, sx, sz] of stands) {
    // Skip patches whose bounds cannot contribute to this sample.
    if (Math.abs(warpX - cx) > sx * 1.3 || Math.abs(warpZ - cz) > sz * 1.3) continue
    edge = Math.min(edge, Math.hypot((warpX - cx) / sx, (warpZ - cz) / sz))
  }
  const stand = 1 - smooth(.69, 1.13, edge)
  const clearing = smooth(.40, .80, noise(x / 131 + 31, z / 147 + 12))
  const foothill = smooth(120, 420, y) * smooth(.49, .8, noise(x / 515 + 5, z / 470))
  const river = smooth(50, 72, riverDistance(x, z)) * (1 - smooth(72, 152, riverDistance(x, z)))
    * .25 * smooth(.44, .75, noise(x / 240 + 31, z / 263))
  return Math.min(1, Math.max(stand * (.99 - clearing * .73), foothill * .70, river))
}

export function woodlandSpecies(x: number, z: number, y: number): Tree['type'] {
  if (y > 460) return 'snow'
  if (z > 1920 && x < 640 && y > 33) return 'jungle'
  return y < 175 && noise(x / 670 + 9, z / 540 + 11) > .41 ? 'broadleaf' : 'pine'
}

const earth = new Color('#6d8053')
const grass = new Color('#87924c')
const meadow = new Color('#aeb076')
const inland = new Color('#426b48')
const scrub = new Color('#5c8160')
const rock = new Color('#788085')
const snow = new Color('#dce5e4')
const sand = new Color('#c7ad7b')
const thermal = new Color('#79884d')

export function surfaceColor(x: number, z: number, height: number, color: Color) {
  const variation = noise(x / 155 + 13, z / 175 + 2)
  color.copy(earth).lerp(grass, variation)
  const wooded = woodlandCover(x, z, height)
  const moisture = noise(x / 525 + 9, z / 465 + 31)
  color.lerp(meadow, .64 * valleyFloor(x, z) * (1 - moisture))
  color.lerp(inland, .92 * smooth(.18, .83, wooded))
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

export type Tree = { x: number; y: number; z: number; size: number; type: 'pine' | 'broadleaf' | 'jungle' | 'snow' }
export function terrainGeometry(tileX: number, tileZ: number, near: boolean) {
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
  return geo
}

export function treesFor(tx: number, tz: number) {
  const trees: Tree[] = []
  const grid = 10
  for (let iz = 0; iz < grid; iz++) {
    for (let ix = 0; ix < grid; ix++) {
      const sx = tx * grid + ix, sz = tz * grid + iz
      const x = (sx + .10 + .80 * hash(sx, 17 + sz)) * cellSize / grid
      const z = (sz + .10 + .80 * hash(sx + 52, sz)) * cellSize / grid
      const y = renderedHeight(x, z)
      const cover = woodlandCover(x, z, y)
      if (cover < .12 || hash(sx + 36, sz - 43) >= cover) continue
      const type = woodlandSpecies(x, z, y)
      const age = hash(sx + 18, sz - 64) ** 1.2
      const size = type === 'jungle' ? 13 + 13 * age : type === 'broadleaf' ? 6 + 15 * age : 7 + 19 * age
      trees.push({ x, y, z, size, type })
    }
  }
  return trees
}

export function grassPlacements(tx: number, tz: number, span: number, count: number) {
  const values: number[] = [], columns = Math.sqrt(count)
  for (let i = 0; i < count; i++) {
    const gx = tx * columns + i % columns, gz = tz * columns + Math.floor(i / columns)
    const x = (gx + hash(gx, gz + 42)) * span / columns
    const z = (gz + hash(gx + 71, gz)) * span / columns
    const y = renderedHeight(x, z)
    if (y < -.5 || y > 545 || Math.abs(renderedHeight(x + .5, z) - y) > .28) continue
    values.push(x, y, z, hash(gx + 96, gz - 21))
  }
  return new Float32Array(values)
}
