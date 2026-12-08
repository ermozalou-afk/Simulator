import { MathUtils } from 'three'

type SeatMode = 'person' | 'plane' | 'surface'
const clamp = (value: number, lower = -1, upper = 1) => MathUtils.clamp(value, lower, upper)

export class MobileControls {
  readonly isTouch = matchMedia('(any-pointer: coarse)')
  private readonly root = document.querySelector<HTMLElement>('#touch-controls')!
  private readonly stick = this.root.querySelector<HTMLButtonElement>('[data-stick]')!
  private readonly lever = this.root.querySelector<HTMLInputElement>('#touch-throttle')!
  private readonly percentage = this.root.querySelector<HTMLOutputElement>('output')!
  private readonly tiltButton = this.root.querySelector<HTMLButtonElement>('[data-tilt]')!
  private readonly recenterButton = this.root.querySelector<HTMLButtonElement>('[data-recenter]')!
  private readonly held = new Set<string>()
  private anchor?: { id: number; x: number; y: number }
  private tiltEnabled = false
  private neutral?: { beta: number; gamma: number }
  private tilt = { x: 0, y: 0 }
  private target = { x: 0, y: 0 }
  private lastSample = -Infinity
  private steering = { x: 0, y: 0 }
  private suspended = true
  private mode: SeatMode = 'person'
  private power?: number
  private sampleTimer?: number

  constructor(private readonly notify: (message: string) => void) {
    this.lever.addEventListener('input', () => {
      if (this.suspended || this.mode !== 'plane') return
      this.power = Number(this.lever.value) / 100
      this.setReadout(this.power)
    })
    this.stick.addEventListener('pointerdown', (event) => {
      if (this.anchor || this.suspended) return
      this.anchor = { id: event.pointerId, x: event.clientX, y: event.clientY }
      this.stick.setPointerCapture(event.pointerId)
    })
    this.stick.addEventListener('pointermove', (event) => {
      if (this.anchor?.id !== event.pointerId) return
      const x = (event.clientX - this.anchor.x) / 34, y = (event.clientY - this.anchor.y) / 34
      const scale = Math.max(1, Math.hypot(x, y))
      this.steering = { x: x / scale, y: y / scale }
      this.stick.style.setProperty('--stick-x', this.steering.x * 23 + 'px')
      this.stick.style.setProperty('--stick-y', this.steering.y * 23 + 'px')
    })
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.stick.addEventListener(name, (event) => {
        if ((event as PointerEvent).pointerId === this.anchor?.id) this.resetStick()
      })
    }
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-hold]')) {
      const action = button.dataset.hold!
      button.addEventListener('pointerdown', (event) => {
        if (this.suspended) return
        button.setPointerCapture(event.pointerId)
        this.held.add(action)
      })
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(name, () => this.held.delete(action))
    }
    this.tiltButton.addEventListener('click', () => void this.toggleTilt())
    this.recenterButton.addEventListener('click', () => {
      this.recenter()
      this.notify('Hold the phone at your neutral angle')
    })
    window.addEventListener('deviceorientation', (event) => this.onOrientation(event))
    window.addEventListener('orientationchange', () => this.recenter())
    screen.orientation?.addEventListener('change', () => this.recenter())
  }

  update(mode: SeatMode, suspended: boolean, swimming: boolean, throttle: number, airborne = false, speedBrake = false) {
    if (suspended !== this.suspended || mode !== this.mode) {
      this.clear()
      this.suspended = suspended
      this.mode = mode
    }
    this.root.hidden = suspended
    this.root.dataset.mode = mode
    this.root.dataset.swimming = String(swimming)
    const brake = this.root.querySelector<HTMLButtonElement>('[data-hold="brake"]')!
    brake.textContent = airborne ? 'Speed brake' : 'Brake'
    brake.disabled = airborne && !speedBrake
    this.setReadout(throttle)
  }

  private setReadout(throttle: number) {
    const value = String(Math.round(throttle * 100))
    if (this.lever.value !== value) this.lever.value = value
    this.percentage.value = value + '%'
  }

  releasePower() { this.power = undefined }

  clear() {
    this.resetStick()
    this.held.clear()
    this.power = undefined
    this.recenter()
  }

  private resetStick() {
    this.anchor = undefined
    this.steering = { x: 0, y: 0 }
    this.stick.style.removeProperty('--stick-x')
    this.stick.style.removeProperty('--stick-y')
  }

  private recenter() {
    this.neutral = undefined
    this.lastSample = -Infinity
    this.tilt = { x: 0, y: 0 }
    this.target = { x: 0, y: 0 }
  }

  private async toggleTilt() {
    if (!this.tiltEnabled) {
      const sensor = window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & {
        requestPermission?: () => Promise<string>
      }) | undefined
      try {
        if (!sensor || !window.isSecureContext || (sensor.requestPermission && await sensor.requestPermission() !== 'granted')) {
          this.notify('Tilt unavailable. Use the touch stick.')
          return
        }
      } catch {
        this.notify('Tilt permission unavailable. Use the touch stick.')
        return
      }
    }
    this.tiltEnabled = !this.tiltEnabled
    this.recenter()
    this.tiltButton.textContent = this.tiltEnabled ? 'Tilt on' : 'Enable tilt'
    this.tiltButton.setAttribute('aria-pressed', String(this.tiltEnabled))
    this.recenterButton.hidden = !this.tiltEnabled
    window.clearTimeout(this.sampleTimer)
    if (this.tiltEnabled) this.sampleTimer = window.setTimeout(() => {
      if (!Number.isFinite(this.lastSample) && !this.suspended) {
        this.notify('No motion data received. Use the touch stick.')
      }
    }, 1800)
  }

  private onOrientation(event: DeviceOrientationEvent) {
    if (!this.tiltEnabled || this.suspended || this.mode !== 'plane' || event.beta === null || event.gamma === null) return
    const { beta, gamma } = event
    this.neutral ??= { beta, gamma }
    this.lastSample = performance.now()
    const wrap = (n: number) => ((n + 540) % 360) - 180
    const angle = (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180
    const across = wrap(gamma - this.neutral.gamma), forward = wrap(beta - this.neutral.beta)
    const axis = (degrees: number) => Math.sign(degrees) * clamp((Math.abs(degrees) - 3) / 25, 0, 1)
    this.target = {
      x: axis(across * Math.cos(angle) + forward * Math.sin(angle)),
      y: axis(forward * Math.cos(angle) - across * Math.sin(angle)),
    }
  }

  read(dt: number) {
    const mix = 1 - Math.exp(-dt * 11)
    const sensorActive = this.tiltEnabled && performance.now() - this.lastSample < 500 && this.mode === 'plane'
    this.tilt.x += ((sensorActive ? this.target.x : 0) - this.tilt.x) * mix
    this.tilt.y += ((sensorActive ? this.target.y : 0) - this.tilt.y) * mix
    return {
      x: this.anchor ? this.steering.x : this.tilt.x,
      y: this.anchor ? this.steering.y : this.tilt.y,
      power: this.power,
      brake: this.held.has('brake'),
      sprint: this.held.has('sprint'),
      vertical: Number(this.held.has('rise')) - Number(this.held.has('dive')),
    }
  }
}
