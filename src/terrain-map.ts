import type { World } from './world'

type Position = { x: number; z: number }
const rasterSize = 128
const tileSpans = [4800, 2400, 1200, 600, 300, 150]
const featureColors = { road: '#e8d5a5', runway: '#353e49', apron: '#6f7380', building: '#644938', pier: '#c6aa87' }

export class TerrainMap {
  private center: Position = { x: 0, z: 0 }
  private position: Position = this.center
  private heading = 0
  private metersPerPixel = 1
  private features: World['mapFeatures'] = []
  private landmarks: Record<string, Position> = {}
  private readonly tiles = new Map<string, HTMLCanvasElement>()
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private requests = new Map<string, { key: string; x: number; z: number; span: number }>()
  private active?: string
  private worker?: Worker
  private frame = 0

  constructor(private readonly canvas: HTMLCanvasElement, private readonly panel: HTMLElement) {
    try {
      this.worker = new Worker(new URL('./terrain-worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = ({ data }: MessageEvent<{ key: string; pixels: Uint8ClampedArray }>) => {
        this.active = undefined
        const bitmap = document.createElement('canvas')
        bitmap.width = bitmap.height = rasterSize
        bitmap.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data.pixels), rasterSize, rasterSize), 0, 0)
        this.tiles.set(data.key, bitmap)
        if (this.tiles.size > 80) this.tiles.delete(this.tiles.keys().next().value!)
        this.invalidate()
      }
      this.worker.onerror = () => {
        this.worker?.terminate()
        this.worker = undefined
        this.panel.querySelector('[data-map-status]')!.textContent = 'Terrain shading unavailable'
      }
    } catch {
      this.panel.querySelector('[data-map-status]')!.textContent = 'Terrain shading unavailable'
    }
    panel.querySelector('[data-map-in]')?.addEventListener('click', () => this.zoom(1.6))
    panel.querySelector('[data-map-out]')?.addEventListener('click', () => this.zoom(1 / 1.6))
    panel.querySelector('[data-map-center]')?.addEventListener('click', () => { this.center = { ...this.position }; this.invalidate() })
    new ResizeObserver(() => this.invalidate()).observe(canvas)
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault()
      this.zoom(Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * .004), event.offsetX, event.offsetY)
    }, { passive: false })
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.pointers.size >= 2) return
      canvas.setPointerCapture(event.pointerId)
      this.pointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY })
    })
    canvas.addEventListener('pointermove', (event) => {
      const previous = this.pointers.get(event.pointerId)
      if (!previous) return
      const next = { x: event.offsetX, y: event.offsetY }
      const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1]
      const count = other ? 2 : 1
      this.center.x -= (next.x - previous.x) * this.metersPerPixel / count
      this.center.z -= (next.y - previous.y) * this.metersPerPixel / count
      if (other) {
        const before = Math.hypot(previous.x - other.x, previous.y - other.y)
        const after = Math.hypot(next.x - other.x, next.y - other.y)
        this.zoom(after / Math.max(before, 12), (next.x + other.x) / 2, (next.y + other.y) / 2)
      }
      this.pointers.set(event.pointerId, next)
      this.invalidate()
    })
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(event, (e) => this.pointers.delete((e as PointerEvent).pointerId))
    }
    canvas.addEventListener('keydown', (event) => {
      const moves: Record<string, [number, number]> = { ArrowUp: [0, -48], ArrowDown: [0, 48], ArrowLeft: [-48, 0], ArrowRight: [48, 0] }
      if (moves[event.key]) {
        const [x, z] = moves[event.key]
        this.center.x += x * this.metersPerPixel
        this.center.z += z * this.metersPerPixel
        this.invalidate()
      } else if (event.key === '+' || event.key === '=') this.zoom(1.6)
      else if (event.key === '-') this.zoom(1 / 1.6)
      else return
      event.preventDefault()
      event.stopPropagation()
    })
  }

  configure(features: World['mapFeatures']) { this.features = features }

  show(position: Position, heading: number, landmarks: Record<string, Position>) {
    this.position = { ...position }
    this.center = { ...position }
    this.heading = heading
    this.landmarks = landmarks
    this.metersPerPixel = 5600 / Math.max(240, this.canvas.clientWidth)
    this.invalidate()
  }

  private zoom(factor: number, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2) {
    const next = Math.max(.22, Math.min(80, this.metersPerPixel / factor))
    this.center.x += (x - this.canvas.clientWidth / 2) * (this.metersPerPixel - next)
    this.center.z += (y - this.canvas.clientHeight / 2) * (this.metersPerPixel - next)
    this.metersPerPixel = next
    this.invalidate()
  }

  private invalidate() {
    if (!this.frame && !this.panel.hidden) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw() })
  }

  private draw() {
    if (this.panel.hidden) return
    const c = this.canvas.getContext('2d')
    const { clientWidth: width, clientHeight: height } = this.canvas
    if (!c || width <= 0 || height <= 0) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr)
      this.canvas.height = Math.round(height * dpr)
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    const mpp = this.metersPerPixel
    const x = (n: number) => width / 2 + (n - this.center.x) / mpp
    const y = (n: number) => height / 2 + (n - this.center.z) / mpp
    c.fillStyle = '#283b39'
    c.fillRect(0, 0, width, height)
    const span = tileSpans.find(size => size <= mpp * 175) ?? 150
    this.requests.clear()
    // Paint cached parent tiles first so finer detail can replace them without flicker.
    for (const size of tileSpans.filter(size => size >= span)) {
      const left = Math.floor((this.center.x - width * mpp / 2) / size)
      const right = Math.floor((this.center.x + width * mpp / 2) / size)
      const top = Math.floor((this.center.z - height * mpp / 2) / size)
      const bottom = Math.floor((this.center.z + height * mpp / 2) / size)
      for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) {
        const key = size + '/' + col + '/' + row
        const tx = col * size, tz = row * size
        const image = this.tiles.get(key)
        if (image) c.drawImage(image, x(tx), y(tz), size / mpp + .5, size / mpp + .5)
        else if (size === span) this.requests.set(key, { key, x: tx, z: tz, span: size })
      }
    }
    if (!this.active && this.worker && this.requests.size) {
      const next = [...this.requests.values()].sort((a, b) =>
        Math.hypot(x(a.x + span / 2) - width / 2, y(a.z + span / 2) - height / 2) -
        Math.hypot(x(b.x + span / 2) - width / 2, y(b.z + span / 2) - height / 2))[0]
      this.active = next.key
      this.worker.postMessage({ kind: 'map', ...next, size: rasterSize })
    }
    const status = this.panel.querySelector('[data-map-status]')!
    if (this.worker) status.textContent = this.requests.size ? 'Loading terrain…' : ''
    for (const f of this.features) {
      if (mpp > 8 && f.kind !== 'runway' && f.kind !== 'road') continue
      if (mpp > 2.8 && (f.kind === 'building' || f.kind === 'pier')) continue
      c.fillStyle = c.strokeStyle = featureColors[f.kind]
      if (f.points) {
        c.beginPath()
        f.points.forEach(([px, pz], i) => i ? c.lineTo(x(px), y(pz)) : c.moveTo(x(px), y(pz)))
        c.lineWidth = Math.max(1, f.width / mpp)
        c.stroke()
      } else {
        const px = x(f.x!), pz = y(f.z!)
        c.fillRect(px - f.width / mpp / 2, pz - f.depth! / mpp / 2, Math.max(1, f.width / mpp), f.depth! / mpp)
      }
    }
    c.font = '600 11px system-ui'
    c.lineWidth = 3
    c.strokeStyle = '#243430'
    c.fillStyle = '#fff6db'
    const labels: number[][] = []
    for (const [name, point] of Object.entries(this.landmarks)) {
      const px = x(point.x), py = y(point.z)
      if (px < 3 || py < 5 || px > width - 3 || py > height - 5) continue
      c.fillRect(px - 2, py - 2, 4, 4)
      const label = name[0].toUpperCase() + name.slice(1)
      const tw = c.measureText(label).width
      const lx = Math.min(px + 5, width - tw - 5), ly = Math.max(13, py - 5)
      if (labels.some(([a, b, d]) => lx < a + d && lx + tw > a && Math.abs(ly - b) < 14)) continue
      labels.push([lx, ly, tw])
      c.strokeText(label, lx, ly)
      c.fillText(label, lx, ly)
    }
    c.save()
    c.translate(x(this.position.x), y(this.position.z))
    c.rotate(this.heading * Math.PI / 180)
    c.beginPath()
    c.moveTo(0, -9)
    c.lineTo(6, 6)
    c.lineTo(0, 3)
    c.lineTo(-6, 6)
    c.closePath()
    c.stroke()
    c.fillStyle = '#e8ffa0'
    c.fill()
    c.restore()
    const units = [20, 50, 100, 200, 500, 1000, 2000, 5000]
    const distance = units.filter(unit => unit / mpp <= 84).at(-1) ?? 20
    c.fillStyle = '#152321df'
    c.fillRect(8, height - 31, 99, 23)
    c.fillRect(width - 31, 8, 23, 24)
    c.fillStyle = '#fff6db'
    c.fillText('N ↑', width - 28, 24)
    c.fillText(distance >= 1000 ? distance / 1000 + ' km' : distance + ' m', 13, height - 17)
    c.fillRect(13, height - 14, Math.min(width - 25, distance / mpp), 2)
  }
}
