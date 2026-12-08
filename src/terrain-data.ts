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

export function terrainHeight(x: number, z: number) {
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

export function renderedHeight(x: number, z: number) {
  const x0 = Math.floor(x / spacing) * spacing, z0 = Math.floor(z / spacing) * spacing
  const tx = (x - x0) / spacing, tz = (z - z0) / spacing
  const near = terrainHeight(x0, z0), far = terrainHeight(x0 + spacing, z0 + spacing)
  if (tx + tz <= 1) {
    return near + tx * (terrainHeight(x0 + spacing, z0) - near) + tz * (terrainHeight(x0, z0 + spacing) - near)
  }
  return far + (1 - tx) * (terrainHeight(x0, z0 + spacing) - far) + (1 - tz) * (terrainHeight(x0 + spacing, z0) - far)
}

export function launchRampHeight(x: number) {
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

export function surfaceColor(x: number, z: number, height: number, color: Color) {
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
