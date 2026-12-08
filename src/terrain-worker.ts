import { grassPlacements, noise, cellSize, renderedHeight, seaLevel, terrainGeometry, treesFor, woodlandCover, woodlandSpecies, type Tree } from './terrain-data'

interface Tile {
  key: string
  x: number
  z: number
  near: boolean
}

export interface TerrainTileResult {
  tile: Tile
  positions: Float32Array
  colors: Float32Array
  normals: Float32Array
  indices: Uint16Array
  trees: Tree[]
}

interface RasterRequest {
  kind: 'map' | 'water'
  key: string
  x: number
  z: number
  span: number
  size: number
}

const scope = self
scope.onmessage = ({ data }: MessageEvent<RasterRequest | { kind: 'terrain'; tile: Tile } | { kind: 'grass'; key: string; x: number; z: number; span: number; count: number }>) => {
  if (data.kind === 'grass') {
    const placements = grassPlacements(data.x, data.z, data.span, data.count)
    scope.postMessage({ key: data.key, x: data.x, z: data.z, placements }, { transfer: [placements.buffer] })
    return
  }
  if (data.kind === 'terrain') {
    const { tile } = data
    const geo = terrainGeometry(tile.x, tile.z, tile.near)
    const positions = geo.getAttribute('position').array as Float32Array
    const colors = geo.getAttribute('color').array as Float32Array
    const normals = geo.getAttribute('normal').array as Float32Array
    const indices = geo.getIndex()!.array as Uint16Array
    const result: TerrainTileResult = { tile, positions, colors, normals, indices, trees: treesFor(tile.x, tile.z) }
    scope.postMessage(result, { transfer: [positions.buffer, colors.buffer, normals.buffer, indices.buffer] })
    return
  }
  const { kind, key, x, z, span, size } = data
  const pixels = new Uint8ClampedArray(size * size * 4)
  const step = span / size
  const forests = new Map<string, Tree[]>()
  function woodland(wx: number, wz: number) {
    const tx = Math.floor(wx / cellSize), tz = Math.floor(wz / cellSize)
    const key = tx + '/' + tz
    let trees = forests.get(key)
    if (!trees) forests.set(key, trees = treesFor(tx, tz))
    const canopy = Math.max(10, step * 1.45)
    return trees.find(tree => (tree.x - wx) ** 2 + (tree.z - wz) ** 2 < canopy ** 2)?.type
  }
  const greens = { pine: [65, 110, 97], broadleaf: [86, 126, 67], jungle: [46, 105, 61], snow: [130, 157, 145] }
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const wx = x + (col + .5) * step, wz = z + (row + .5) * step
      const height = renderedHeight(wx, wz)
      const i = (row * size + col) * 4
      pixels[i + 3] = 255
      if (kind === 'water') {
        pixels[i] = Math.round(Math.max(0, Math.min(1, (seaLevel - height + 7) / 42)) * 255)
        continue
      }
      if (height < seaLevel) {
        const shallow = Math.max(0, 1 - (seaLevel - height) / 12)
        pixels.set([37 + 31 * shallow, 88 + 36 * shallow, 126 + 36 * shallow, 255], i)
        continue
      }
      const cover = woodlandCover(wx, wz, height)
      const type = span <= 600 ? woodland(wx, wz) : undefined
      const canopy = type ? 1 : Math.max(0, Math.min(1, (cover - .18) * 1.35)) * (span <= 600 ? .55 : 1)
      const open = height > 590 ? [214, 218, 210] : height > 365 ? [160, 155, 136] : [182 + 13 * noise(wx / 600, wz / 570), 187, 128]
      const forest = greens[type ?? woodlandSpecies(wx, wz, height)]
      const base = open.map((channel, i) => channel + (forest[i] - channel) * canopy)
      const slope = (height - renderedHeight(wx - 25, wz - 25)) * .7
      const contour = span <= 1200 && height >= 25 &&
        Math.floor(height / 25) !== Math.floor(renderedHeight(wx + step, wz + step) / 25)
      const shade = Math.min(25, Math.max(-32, slope)) - (contour ? 22 : 0)
      pixels.set([base[0] + shade, base[1] + shade, base[2] + shade, 255], i)
    }
  }
  scope.postMessage({ key, pixels, size }, { transfer: [pixels.buffer] })
}
