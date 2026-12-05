import {
  AmbientLight, Box3, Color, DirectionalLight, Mesh, MeshStandardMaterial, Object3D,
  PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer, WebGLRenderTarget,
  SRGBColorSpace,
  type Material,
} from 'three';
import { bindings, type KeyboardLayout } from './controls';

export interface HUDState {
  mode: string;
  vehicle: string;
  camera: string;
  speed: number;
  unit: string;
  altitude: number;
  heading: number;
  throttle: number;
  condition: number;
  g: number;
  position: { x: number; y: number; z: number };
  hint: string;
  parts?: Record<string, number>;
  landmarks?: Record<string, { x: number; z: number }>;
  interactLabel?: string;
  serviceLabel?: string;
  cheats?: boolean;
  status?: string;
}

type Listener = (value: string) => void;

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing simulator interface element #' + id);
  return element as T;
}

function displayText(element: Element, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function labelFor(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function percentage(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

function severity(value: number): string {
  if (value <= 35) return '#fc817a';
  if (value <= 65) return '#ffb670';
  if (value < 95) return '#f9df7b';
  return '#d3eb86';
}

class ConditionModel {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, .01, 1000);
  private readonly target = new WebGLRenderTarget(1, 1);
  private readonly canvas = document.createElement('canvas');
  private readonly pixels: Uint8Array<ArrayBuffer> = new Uint8Array(320 * 180 * 4);
  private readonly background = new Color();
  private readonly group = new Object3D();
  private readonly partMeshes = new Map<string, { mesh: Mesh; original: Material | Material[] }[]>();
  private readonly brackets = [
    new MeshStandardMaterial({ color: '#fc817a', emissive: '#6f241a', roughness: .8 }),
    new MeshStandardMaterial({ color: '#ffb670', emissive: '#613c19', roughness: .8 }),
    new MeshStandardMaterial({ color: '#f9df7b', emissive: '#514317', roughness: .8 }),
  ];
  private source?: Object3D;
  private namesSignature = '';
  private changes = '';

  constructor(private readonly host: HTMLElement) {
    this.target.texture.colorSpace = SRGBColorSpace;
    this.host.replaceChildren(this.canvas);
    this.canvas.setAttribute('aria-hidden', 'true');
    const key = new DirectionalLight(0xfff0d7, 2.1);
    key.position.set(-5, 6, 3);
    this.scene.add(this.group, new AmbientLight(0xb9dbd1, 1.5), key);
  }

  update(renderer: WebGLRenderer, source: Object3D, health: Record<string, number>, mapped?: Partial<Record<string, Object3D>>): void {
    const names = Object.keys(health);
    const namesSignature = names.join(',');
    if (source !== this.source || namesSignature !== this.namesSignature) {
      this.prepare(source, names, mapped);
      this.namesSignature = namesSignature;
    }
    const w = Math.max(1, Math.min(320, this.host.clientWidth));
    const h = Math.max(1, Math.min(180, this.host.clientHeight));
    const signature = JSON.stringify([w, h, health]);
    if (signature === this.changes) return;
    this.changes = signature;
    this.target.setSize(w, h);
    this.canvas.width = w;
    this.canvas.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const [part, meshes] of this.partMeshes) {
      const value = percentage(health[part] ?? 1);
      const tint = value <= 35 ? this.brackets[0] : value <= 65 ? this.brackets[1] : value < 95 ? this.brackets[2] : null;
      for (const { mesh, original } of meshes) mesh.material = tint ?? original;
    }
    const context = this.canvas.getContext('2d');
    if (!context) return;
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.background);
    try {
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.render(this.scene, this.camera);
      renderer.readRenderTargetPixels(this.target, 0, 0, w, h, this.pixels);
    } finally {
      renderer.setRenderTarget(target);
      renderer.setClearColor(this.background, alpha);
    }
    const image = context.createImageData(w, h);
    const stride = w * 4;
    for (let row = 0; row < h; row++) {
      const start = (h - 1 - row) * stride;
      image.data.set(this.pixels.subarray(start, start + stride), row * stride);
    }
    context.putImageData(image, 0, 0);
  }

  private prepare(source: Object3D, partNames: string[], mapped?: Partial<Record<string, Object3D>>): void {
    this.source = source;
    this.changes = '';
    this.group.clear();
    this.partMeshes.clear();
    const clone = source.clone(true);
    clone.position.set(0, 0, 0);
    clone.rotation.set(0, 0, 0);
    clone.visible = true;
    this.group.add(clone);
    const names = new Map<Object3D, string>();
    for (const name of partNames) {
      const part = mapped?.[name] ?? source.getObjectByName(name);
      if (part) names.set(part, name);
    }
    const gather = (original: Object3D, copy: Object3D, parent?: string): void => {
      const name = names.get(original) ?? parent;
      if (name && copy instanceof Mesh) {
        const collection = this.partMeshes.get(name) ?? [];
        collection.push({ mesh: copy, original: copy.material });
        this.partMeshes.set(name, collection);
      }
      original.children.forEach((child, index) => gather(child, copy.children[index], name));
    };
    gather(source, clone);

    const bounds = new Box3().setFromObject(clone);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new Sphere());
    const radius = Math.max(.15, sphere.radius);
    this.camera.position.copy(sphere.center).addScaledVector(new Vector3(1.05, .72, -1.35).normalize(), radius * 3.65);
    this.camera.lookAt(sphere.center);
  }
}

export class HUD {
  readonly scene = required('scene');
  private readonly compass = required('compass-ruler');
  private renderer?: WebGLRenderer;
  private readonly title = required('title-screen');
  private readonly flight = required('flight-hud');
  private readonly notice = required('notice');
  private readonly helpPanel = required('help-panel');
  private readonly mapPanel = required('map-panel');
  private readonly pausePanel = required('pause-panel');
  private readonly crashPanel = required('crash-panel');
  private readonly consolePanel = required<HTMLFormElement>('console-panel');
  private readonly consoleInput = required<HTMLInputElement>('console-input');
  private readonly mapCanvas = required<HTMLCanvasElement>('map-canvas');
  private readonly mapLandmarks = required('map-landmarks');
  private readonly partsList = required('parts-list');
  private readonly detail = required('condition-model');
  private readonly conditionButton = required('condition-button');
  private readonly fields = {
    mode: required('mode-label'),
    vehicle: required('vehicle-label'),
    camera: required('camera-label'),
    speed: required('speed-label'),
    unit: required('speed-unit'),
    altitude: required('altitude-label'),
    heading: required('heading-label'),
    direction: required('direction-label'),
    throttle: required('throttle-label'),
    condition: required('condition-value'),
    conditionLabel: required('condition-label'),
    conditionFill: required('condition-fill'),
    g: required('g-label'),
    position: required('coordinate-label'),
    hint: required('context-hint'),
  };
  private readonly handlers = new Map<string, Set<Listener>>();
  private readonly interact = required<HTMLButtonElement>('interact-button');
  private readonly service = required<HTMLButtonElement>('service-button');
  private state?: HUDState;
  private active = false;
  private pauseVisible = false;
  private detailVisible = false;
  private recoveryVisible = false;
  private timeout = 0;
  private lastParts = '';
  private lastLandmarks = '';
  private lastMapPaint = 0;
  private detailRenderer?: ConditionModel;
  private detailSource?: Object3D;
  private detailParts?: Partial<Record<string, Object3D>>;
  private detailUnavailable = false;

  constructor() {
    document.addEventListener('click', this.onClick);
    document.querySelectorAll<HTMLSelectElement>('[data-setting]').forEach((select) => {
      select.addEventListener('change', () => this.emit(select.dataset.setting ?? '', select.value));
    });
    document.addEventListener('keydown', (event) => {
      if (this.active || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.code === 'KeyH' || (event.code === 'Escape' && !this.helpPanel.hidden)) {
        event.preventDefault();
        this.toggleHelp();
      }
    });
    this.consolePanel.addEventListener('submit', this.onCommand);
    this.consoleInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.toggleConsole();
      }
    });
  }

  attachRenderer(renderer: WebGLRenderer) {
    this.renderer = renderer;
  }

  updateSetting(name: string, value: string) {
    document.querySelectorAll<HTMLSelectElement>('[data-setting="' + name + '"]').forEach((select) => {
      select.value = value;
    });
  }

  setLayout(layout: KeyboardLayout) {
    this.updateSetting('layout', layout);
    const map = bindings[layout];
    document.querySelectorAll<HTMLElement>('[data-bind]').forEach((label) => {
      const key = label.dataset.bind as keyof typeof map;
      displayText(label, map[key].toUpperCase());
    });
  }

  updateCompass(heading: number) {
    this.compass.style.backgroundPositionX = -heading * 1.4 + 'px';
  }

  get started(): boolean { return this.active; }

  get paused(): boolean { return !this.active || this.pauseVisible || this.recoveryVisible || this.typing; }

  get typing(): boolean { return !this.consolePanel.hidden; }

  get conditionOpen(): boolean { return this.detailVisible; }

  setConditionModel(group?: Object3D, parts?: Partial<Record<string, Object3D>>): void {
    this.detailSource = group;
    this.detailParts = parts;
    this.renderConditionModel();
  }

  on(action: string, handler: Listener): void {
    const listeners = this.handlers.get(action) ?? new Set<Listener>();
    listeners.add(handler);
    this.handlers.set(action, listeners);
  }

  private emit(action: string, value = ''): void {
    this.handlers.get(action)?.forEach((handler) => handler(value));
  }

  private readonly onClick = (event: MouseEvent): void => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-action], button[data-ui]');
    if (!button) return;
    if (button.dataset.action) {
      this.dispatch(button.dataset.action);
      if (event.detail > 0 && document.activeElement === button) button.blur();
      return;
    }
    switch (button.dataset.ui) {
      case 'help': this.toggleHelp(); break;
      case 'map': this.toggleMap(); break;
      case 'condition': this.toggleCondition(); break;
      case 'pause': this.togglePause(); break;
    }
    if (event.detail > 0 && document.activeElement === button) button.blur();
  };

  private readonly onCommand = (event: SubmitEvent): void => {
    event.preventDefault();
    const command = this.consoleInput.value.trim();
    if (!command) return;
    this.consoleInput.value = '';
    this.toggleConsole();
    this.emit('command', command);
  };

  dispatch(action: string): void {
    if (action === 'start' || action === 'restart') {
      this.active = true;
      this.pauseVisible = false;
      this.recoveryVisible = false;
      this.title.hidden = true;
      this.flight.hidden = false;
      this.crashPanel.hidden = true;
      this.consolePanel.hidden = true;
      this.setPanel('pause', this.pausePanel, false);
      this.setPanel('map', this.mapPanel, false);
      this.setPanel('help', this.helpPanel, false);
      this.emit('pause', 'false');
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
    this.emit(action);
  }

  notify(message: string): void {
    this.notice.hidden = false;
    displayText(this.notice, message);
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => { this.notice.hidden = true; }, 3500);
  }

  showCrash(reason: string): void {
    if (this.recoveryVisible) return;
    this.recoveryVisible = true;
    this.setPanel('pause', this.pausePanel, false);
    this.setPanel('map', this.mapPanel, false);
    this.setPanel('help', this.helpPanel, false);
    this.consolePanel.hidden = true;
    displayText(required('crash-reason'), reason);
    this.crashPanel.hidden = false;
    this.crashPanel.querySelector('button')?.focus();
    this.emit('pause', 'true');
  }

  private setPanel(name: string, panel: HTMLElement, open: boolean): void {
    panel.hidden = !open;
    document.querySelectorAll('button[data-ui="' + name + '"][aria-expanded]').forEach((element) => {
      element.setAttribute('aria-expanded', String(open));
    });
    if (open) panel.querySelector('button')?.focus();
    else if (panel.contains(document.activeElement)) {
      [...document.querySelectorAll<HTMLButtonElement>('button[data-ui="' + name + '"]')]
        .find((button) => button.offsetParent !== null)?.focus();
    }
  }

  toggleHelp(): void {
    if (this.recoveryVisible || this.typing || this.pauseVisible) return;
    if (this.helpPanel.hidden) this.setPanel('map', this.mapPanel, false);
    this.setPanel('help', this.helpPanel, this.helpPanel.hidden);
  }

  toggleMap(): void {
    if (!this.active || this.recoveryVisible || this.typing || this.pauseVisible) return;
    if (this.mapPanel.hidden) this.setPanel('help', this.helpPanel, false);
    this.setPanel('map', this.mapPanel, this.mapPanel.hidden);
    if (!this.mapPanel.hidden && this.state) this.drawMap(this.state);
  }

  toggleCondition(): void {
    if (!this.active || this.recoveryVisible) return;
    this.detailVisible = !this.detailVisible;
    this.conditionButton.setAttribute('aria-pressed', String(this.detailVisible));
    this.partsList.hidden = !this.detailVisible;
    this.conditionButton.nextElementSibling?.toggleAttribute('hidden', this.detailVisible);
    if (this.state) this.renderParts(this.state);
    this.renderConditionModel();
    this.emit('condition', String(this.detailVisible));
  }

  toggleConsole(): void {
    if (!this.active || this.recoveryVisible || this.pauseVisible) return;
    const show = this.consolePanel.hidden;
    this.consolePanel.hidden = !show;
    if (show) {
      this.setPanel('map', this.mapPanel, false);
      this.setPanel('help', this.helpPanel, false);
      this.consoleInput.value = '/';
      this.consoleInput.focus();
    } else {
      this.consoleInput.blur();
    }
  }

  togglePause(): void {
    if (this.typing) { this.toggleConsole(); return; }
    if (!this.active || this.recoveryVisible) return;
    if (!this.mapPanel.hidden) { this.toggleMap(); return; }
    if (!this.helpPanel.hidden) { this.toggleHelp(); return; }
    this.pauseVisible = !this.pauseVisible;
    this.setPanel('pause', this.pausePanel, this.pauseVisible);
    this.emit('pause', String(this.pauseVisible));
  }

  update(state: HUDState): void {
    this.state = state;
    const mode = state.mode.toLowerCase();
    const onFoot = ['on foot', 'on-foot', 'foot', 'walk', 'walking', 'person', 'player', 'swim', 'swimming'].includes(mode);
    const aircraft = !onFoot && !/(car|boat|driv|helm)/i.test(mode);
    const heading = ((Math.round(state.heading) % 360) + 360) % 360;
    const condition = percentage(state.condition);
    displayText(this.fields.mode, state.mode);
    displayText(this.fields.vehicle, state.vehicle);
    displayText(this.fields.camera, state.camera || 'Camera');
    displayText(this.fields.speed, String(Math.round(state.speed)));
    displayText(this.fields.unit, state.unit);
    displayText(this.fields.altitude, Math.round(state.altitude).toLocaleString() + ' m');
    displayText(this.fields.heading, String(heading).padStart(3, '0') + '°');
    displayText(this.fields.direction, ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(heading / 45) % 8]);
    displayText(this.fields.throttle, aircraft ? percentage(state.throttle) + '%' : '–');
    displayText(this.fields.condition, condition + '%');
    displayText(this.fields.conditionLabel, onFoot ? 'Health' : 'Condition');
    this.fields.conditionFill.style.width = condition + '%';
    this.fields.conditionFill.style.setProperty('--severity', severity(condition));
    this.fields.conditionFill.parentElement?.setAttribute('aria-valuenow', String(condition));
    this.fields.conditionFill.parentElement?.setAttribute('aria-label', onFoot ? 'Health' : 'Condition');
    displayText(this.fields.g, aircraft ? state.g.toFixed(1) + ' G' : '–');
    displayText(this.fields.position, 'X ' + Math.round(state.position.x) + '  Y ' + Math.round(state.position.y) + '  Z ' + Math.round(state.position.z));
    displayText(this.fields.hint, state.status || state.hint);
    this.setAction(this.interact, state.interactLabel);
    this.setAction(this.service, state.serviceLabel);
    if (this.detailVisible) {
      this.renderParts(state);
      this.renderConditionModel();
    }
    if (!this.mapPanel.hidden && performance.now() - this.lastMapPaint > 100) this.drawMap(state);
  }

  private setAction(button: HTMLButtonElement, label?: string): void {
    button.hidden = !label;
    const name = button.querySelector('span');
    if (name && label) displayText(name, label);
  }

  private renderParts(state: HUDState): void {
    const parts = Object.entries(state.parts ?? {}).map(([key, health]) => [key, percentage(health)] as const);
    const serial = JSON.stringify(parts);
    if (serial === this.lastParts) return;
    this.lastParts = serial;
    const entries = parts.map(([key, health]) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      const value = document.createElement('b');
      name.textContent = labelFor(key);
      value.textContent = health + '%';
      value.style.setProperty('--severity', severity(health));
      row.append(name, value);
      return row;
    });
    this.partsList.replaceChildren(...entries);
  }

  private renderConditionModel(): void {
    const source = this.detailSource;
    this.detail.hidden = !this.detailVisible || !source || this.detailUnavailable;
    if (this.detail.hidden || !source || !this.state || !this.renderer) return;
    if (!this.detailRenderer) {
      try {
        this.detailRenderer = new ConditionModel(this.detail);
      } catch {
        this.detailUnavailable = true;
        this.detail.hidden = true;
        return;
      }
    }
    this.detailRenderer.update(this.renderer, source, this.state.parts ?? {}, this.detailParts);
  }

  private drawMap(state: HUDState): void {
    this.lastMapPaint = performance.now();
    const context = this.mapCanvas.getContext('2d');
    if (!context) return;
    const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(240, this.mapCanvas.clientWidth);
    const height = this.mapCanvas.clientHeight || 235;
    this.mapCanvas.width = width * pixelRatio;
    this.mapCanvas.height = height * pixelRatio;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.fillStyle = '#172d23';
    context.fillRect(0, 0, width, height);

    const marks = Object.entries(state.landmarks ?? {});
    const points = [state.position, ...marks.map(([, point]) => point)];
    const minX = Math.min(-450, ...points.map(({ x }) => x));
    const maxX = Math.max(450, ...points.map(({ x }) => x));
    const minZ = Math.min(-450, ...points.map(({ z }) => z));
    const maxZ = Math.max(450, ...points.map(({ z }) => z));
    const scale = Math.min((width - 100) / (maxX - minX), (height - 50) / (maxZ - minZ));
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const x = (n: number) => width / 2 + (n - centerX) * scale;
    const z = (n: number) => height / 2 + (n - centerZ) * scale;
    context.strokeStyle = '#7baa8d32';
    for (let gridX = 0; gridX < width; gridX += 25) {
      context.beginPath();
      context.moveTo(gridX + .5, 0);
      context.lineTo(gridX + .5, height);
      context.stroke();
    }
    for (let gridZ = 0; gridZ < height; gridZ += 25) {
      context.beginPath();
      context.moveTo(0, gridZ + .5);
      context.lineTo(width, gridZ + .5);
      context.stroke();
    }

    context.font = '12px "IBM Plex Mono", monospace';
    context.fillStyle = '#afcaae';
    context.textAlign = 'right';
    context.fillText('N', width - 12, 19);
    context.textAlign = 'left';
    const labels = [{ left: width - 24, top: 6, right: width, bottom: 23 }];
    for (const [name, point] of marks) {
      const markerX = x(point.x);
      const markerY = z(point.z);
      context.fillRect(markerX - 2, markerY - 2, 4, 4);
      const shortName = labelFor(name);
      const textWidth = context.measureText(shortName).width;
      const left = Math.min(width - textWidth - 4, markerX + 6);
      for (const offset of [3, -6, 15, -17]) {
        const baseline = markerY + offset;
        const rect = { left, top: baseline - 12, right: left + textWidth + 4, bottom: baseline + 2 };
        if (rect.top < 0 || rect.bottom > height) continue;
        if (labels.some((placed) =>
          rect.left < placed.right && rect.right > placed.left && rect.top < placed.bottom && rect.bottom > placed.top)) continue;
        context.fillText(shortName, left, baseline);
        labels.push(rect);
        break;
      }
    }

    context.save();
    context.translate(x(state.position.x), z(state.position.z));
    context.rotate(state.heading * Math.PI / 180);
    context.beginPath();
    context.moveTo(0, -8);
    context.lineTo(5, 6);
    context.lineTo(0, 3);
    context.lineTo(-5, 6);
    context.closePath();
    context.fillStyle = '#e8ffa0';
    context.fill();
    context.restore();

    const signature = JSON.stringify(marks);
    if (signature !== this.lastLandmarks) {
      this.lastLandmarks = signature;
      this.mapLandmarks.replaceChildren(...marks.map(([name, location]) => {
        const row = document.createElement('li');
        row.textContent = labelFor(name);
        const coords = document.createElement('span');
        coords.textContent = 'X ' + Math.round(location.x) + '  Z ' + Math.round(location.z);
        row.append(coords);
        return row;
      }));
    }
  }
}
