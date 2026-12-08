import { avatarPicker, CharacterVisual, heightOf } from './characters';
import { MobileControls } from './mobile';
import {
  Color, MathUtils, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer,
} from 'three';
import { Aircraft, aircraftSpecs, type FlightControls } from './flight';
import { Person, SurfaceVehicle } from './ground';
import { HUD } from './hud';
import { configureModelTextures, makeAircraftVisual, makeBoatVisual, makeCarVisual } from './models';
import { crossesBox, World } from './world';
import { bindings, lerpAngle, readPreference, savePreference } from './controls';
import { TextureLibrary } from './textures';
import { FlightEffects } from './effects';
import { Graphics, qualities, times, timeNames, type Quality, type TimeOfDay } from './graphics';
import { TrainingRange } from './training';
import './styles.css';

const hud = new HUD();
const mobile = new MobileControls(message => hud.notify(message));
let layout = readPreference('layout', ['azerty', 'qwerty'] as const, 'azerty');
hud.setLayout(layout);
const scene = new Scene();
const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
renderer.setClearColor(new Color('#a6c9d5'));
hud.scene.appendChild(renderer.domElement);
hud.attachRenderer(renderer);
const camera = new PerspectiveCamera(65, 1, 0.12, 18000);
const textures = new TextureLibrary(renderer.capabilities.getMaxAnisotropy());
configureModelTextures(textures);
const world = new World(scene, textures);
hud.setMapFeatures(world.mapFeatures);
const graphics = new Graphics(renderer, scene, camera, world);
const effects = new FlightEffects(scene);
const timeOfDay = readPreference('time', times, 'golden');
const training = new TrainingRange(scene);
const cameraNames = ['Chase', 'Cockpit', 'Cinematic'] as const;
const fixedStep = 1 / 120;
const keys = new Set<string>();
const up = new Vector3(0, 1, 0);
const forward = new Vector3(0, 0, -1);
const rotation = new Quaternion();
const effectRotation = new Quaternion();
const flightInput: FlightControls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: false };
function clearFlightInput() {
  keys.clear();
  mobile.clear();
  flightInput.throttleTarget = undefined;
  flightInput.pitch = flightInput.roll = flightInput.yaw = flightInput.throttle = 0;
  flightInput.brake = false;
}
const cameraPosition = new Vector3();
const cameraTarget = new Vector3();
const easedTarget = new Vector3();
const bodyPosition = new Vector3();
const bearing = new Vector3();
const offset = new Vector3();
const surface = (x: number, z: number) => world.sample(x, z);
const onSurface = (x: number, z: number, clearance = 0) =>
  new Vector3(x, surface(x, z).height + clearance, z);

const person = new Person(world.locations.spawn.clone());
const avatar = new CharacterVisual();
scene.add(avatar.group);
function selectAvatar(id: Parameters<CharacterVisual['select']>[0]) {
  person.stature = heightOf(id);
  void avatar.select(id).catch(() => hud.notify('Character download unavailable'));
}
selectAvatar(avatarPicker(selectAvatar));

const planeStarts = [
  { key: 'alder', x: -27, z: 505, heading: 0 },
  { key: 'alder', x: -56, z: 550, heading: 0 },
  { key: 'meridian', x: -48, z: 464, heading: 0 },
  { key: 'summit', x: -66, z: 455, heading: 0 },
  { key: 'vela', x: -86, z: 445, heading: 0 },
  { key: 'strait', x: -795, z: 146, heading: Math.PI / 2 },
  { key: 'tern', x: 1766, z: 805, heading: 0 },
  { key: 'kestrel', x: 1778, z: 854, heading: 0 },
  { key: 'peregrine', x: 1760, z: 854, heading: 0 },
  { key: 'osprey', x: 1757, z: 884, heading: 0 },
  { key: 'atlas', x: 1762, z: 925, heading: 0 },
] as const;

const fleet = planeStarts.map((start) => {
  const spec = aircraftSpecs[start.key];
  const home = onSurface(start.x, start.z, spec.gearHeight);
  const aircraft = new Aircraft(spec, home.clone(), start.heading);
  const visual = makeAircraftVisual(start.key);
  visual.group.position.copy(home);
  scene.add(visual.group);
  return { aircraft, visual, home, heading: start.heading };
});

const marina = world.locations.marina;
const carStart = onSurface(marina.x + 30, marina.z - 5);
const boatStart = onSurface(marina.x - 19, marina.z - 5);
const car = new SurfaceVehicle('car', carStart.clone(), Math.PI / 2);
const boat = new SurfaceVehicle('boat', boatStart.clone(), Math.PI / 2);
const carVisual = makeCarVisual();
const boatVisual = makeBoatVisual();
scene.add(carVisual, boatVisual);

type Plane = typeof fleet[number];
type Seat = { kind: 'plane'; plane: Plane } | { kind: 'car' | 'boat'; vehicle: SurfaceVehicle };
let seat: Seat | undefined;
let cameraIndex = 0;
let lookYaw = -0.75;
let lookTilt = 0.18;
let cameraSnap = true;
let cheats = false;
let elapsed = 0;
let accumulator = 0;
let previousTime = performance.now() / 1000;
let hudTime = 0;
let carriedCar: Vector3 | null = null;
let carriedHeading = 0;
let progress: 'walking' | 'boarded' | 'airborne' | 'landed' = 'walking';

const ground = {
  sample: (x: number, z: number) => {
    const sampled = world.sample(x, z);
    const local = offset.set(x - boat.position.x, 0, z - boat.position.z).applyAxisAngle(up, -boat.yaw);
    if (sampled.water && Math.abs(local.x) < 2.4 && local.z > -5.3 && local.z < 6.7) {
      return { height: boat.position.y + 0.84, water: false, floor: sampled.floor };
    }
    return sampled;
  },
  blocks: (x: number, z: number, radius: number) => {
    if (world.blocks(x, z, radius)) return true;
    if (Math.abs(person.position.y - car.position.y) < 2 && Math.hypot(x - car.position.x, z - car.position.z) < radius + 1.2) return true;
    return fleet.some(({ aircraft }) => Math.abs(person.position.y - aircraft.position.y) < 2.8
      && Math.hypot(x - aircraft.position.x, z - aircraft.position.z) < radius + 1.6);
  },
};

function resize() {
  const { clientWidth: width, clientHeight: height } = hud.scene;
  graphics.resize(width, height);
}
window.addEventListener('resize', resize);
resize();
applyQuality(readPreference('quality', qualities, mobile.isTouch.matches ? 'auto' : 'medium'));
applyTime(timeOfDay);

function down(...codes: string[]) {
  return codes.some((code) => keys.has(code));
}

function axis(positive: string[], negative: string[]) {
  return Number(down(...positive)) - Number(down(...negative));
}

function subject() {
  return seat?.kind === 'plane' ? seat.plane.aircraft : seat?.vehicle ?? person;
}

function flatDistance(a: Vector3, b: Vector3) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function boardingTarget(): Seat | undefined {
  let nearest: Seat | undefined;
  let range = 8.5;
  for (const plane of fleet) {
    const distance = flatDistance(person.position, plane.aircraft.position);
    if (plane.aircraft.grounded && plane.aircraft.airspeed < 2 && !plane.aircraft.crashed
      && Math.abs(plane.aircraft.position.y - person.position.y) < 3 && distance < range) {
      range = distance;
      nearest = { kind: 'plane', plane };
    }
  }
  for (const vehicle of [car, boat]) {
    const distance = flatDistance(person.position, vehicle.position);
    if (vehicle.speed < 2 && vehicle.condition > 0 && distance < range
      && Math.abs(vehicle.position.y - person.position.y) < 4) {
      range = distance;
      nearest = { kind: vehicle.kind, vehicle };
    }
  }
  return nearest;
}

function seatName(target: Seat) {
  if (target.kind === 'plane') return target.plane.aircraft.spec.name;
  return target.kind === 'boat' ? 'Harbor launch' : 'Service car';
}

function canExit() {
  if (!seat) return false;
  if (seat.kind === 'plane') {
    const aircraft = seat.plane.aircraft;
    return aircraft.grounded && aircraft.airspeed < 2;
  }
  return seat.vehicle.speed < 2;
}

function interact() {
  if (!hud.started || hud.paused) return;
  if (seat) {
    if (!canExit()) {
      hud.notify('Come to a stop before leaving the seat.');
      return;
    }
    const current = subject();
    const exitDistance = seat.kind === 'boat' ? 2 : 3.1;
    const candidate = new Vector3(-exitDistance, 0, 0).applyAxisAngle(up, current.yaw).add(current.position);
    if (world.blocks(candidate.x, candidate.z, 0.5)) {
      candidate.sub(current.position).multiplyScalar(-1).add(current.position);
    }
    if (world.blocks(candidate.x, candidate.z, 0.5)) {
      hud.notify('Both sides are blocked. Move to a clear spot.');
      return;
    }
    const contact = ground.sample(candidate.x, candidate.z);
    candidate.y = contact.height - (contact.water ? 0.45 : 0);
    if (seat.kind === 'car' && flatDistance(car.position, boat.position) < 6.2 && surface(car.position.x, car.position.z).water) {
      carriedCar = car.position.clone().sub(boat.position).applyAxisAngle(up, -boat.yaw);
      carriedHeading = car.yaw - boat.yaw;
    }
    person.teleport(candidate, current.yaw);
    lookYaw = current.yaw;
    seat = undefined;
    if (progress === 'landed') hud.notify('Flight complete. The basin is open for free flight.');
  } else {
    seat = boardingTarget();
    if (!seat) return;
    if (seat.kind === 'car') carriedCar = null;
    if (seat.kind === 'plane' && progress === 'walking') progress = 'boarded';
    cameraIndex = 0;
    hud.notify(seatName(seat) + ' · controls active');
  }
  cameraSnap = true;
  clearFlightInput();
}

function serviceAction() {
  const current = subject();
  const near = (waypoint: Vector3, range: number) => flatDistance(current.position, waypoint) < range
    && Math.abs(current.position.y - waypoint.y) < 10;
  if (!seat && near(world.locations.hospital, 38)) {
    return { label: 'Recover at hospital', run: () => { person.heal(); hud.notify('Player health restored'); } };
  }
  if (seat?.kind === 'plane' && canExit()) {
    const aircraft = seat.plane.aircraft;
    if (near(world.locations.lab, 52)) {
      if (aircraft.fuel === 'conventional') return { label: 'Load experimental fuel', run: () => {
        aircraft.fuel = 'experimental';
        hud.notify('Experimental fuel loaded');
      } };
      if (!aircraft.upgradedEngine) return { label: 'Upgrade propulsion', run: () => {
        aircraft.upgradedEngine = true;
        hud.notify('Experimental propulsion installed');
      } };
      if (!aircraft.reinforced) return { label: 'Reinforce airframe', run: () => {
        aircraft.reinforced = true;
        hud.notify('Airframe reinforced');
      } };
      return { label: 'Service experimental aircraft', run: () => { aircraft.repair(); hud.notify('Aircraft repaired'); } };
    }
    if (near(world.locations.service, 65) || near(world.locations.military, 65)) {
      return { label: 'Repair aircraft', run: () => { aircraft.repair(); hud.notify('Aircraft repaired'); } };
    }
  }
  if (seat && seat.kind !== 'plane' && canExit() && near(marina, 85)) {
    const vehicle = seat.vehicle;
    return { label: 'Repair vehicle', run: () => { vehicle.repair(); hud.notify('Vehicle repaired'); } };
  }
  return undefined;
}

function service() {
  if (!hud.started || hud.paused) return;
  serviceAction()?.run();
}

function cycleCamera() {
  if (!seat || hud.paused) return;
  cameraIndex = (cameraIndex + 1) % cameraNames.length;
  cameraSnap = true;
}

function reset() {
  seat = undefined;
  for (const plane of fleet) {
    plane.aircraft.reset(plane.home.clone(), plane.heading);
    plane.aircraft.repair();
    plane.aircraft.fuel = 'conventional';
    plane.aircraft.upgradedEngine = false;
    plane.aircraft.reinforced = false;
  }
  car.reset(carStart.clone(), Math.PI / 2);
  boat.reset(boatStart.clone(), Math.PI / 2);
  car.repair();
  boat.repair();
  carriedCar = null;
  training.reset();
  effects.clear();
  person.teleport(world.locations.spawn.clone(), 0);
  person.heal();
  lookYaw = -0.75;
  lookTilt = 0.18;
  progress = 'walking';
  cameraSnap = true;
  clearFlightInput();
}

function applyQuality(requested: Quality) {
  const effective = graphics.setQuality(requested);
  effects.setDetail(effective === 'low' || effective === 'auto' ? 0 : effective === 'medium' ? 1 : 2);
  hud.updateSetting('quality', effective);
  savePreference('quality', effective);
  if (effective !== requested) hud.notify('Using Low graphics on this device.');
}

function applyTime(time: TimeOfDay) {
  hud.updateSetting('time', time);
  savePreference('time', time);
  graphics.setTime(time);
}

function runCommand(input?: string) {
  const [command, ...args] = (input ?? '').trim().toLowerCase().split(/\s+/);
  if (command === '/cheats') {
    cheats = !cheats;
    if (!cheats) person.invincible = false;
    hud.notify(cheats ? 'Cheat mode enabled' : 'Cheat mode disabled');
    return;
  }
  if (command === '/time') {
    const time = times.find(value => value === args[0]);
    if (time) { applyTime(time); hud.notify(timeNames[time]); }
    else hud.notify('Time presets: golden, midday, dusk, night');
    return;
  }
  if (!cheats) {
    hud.notify('Enter /cheats to enable commands.');
    return;
  }
  if (command === '/invincible') {
    person.invincible = !person.invincible;
    hud.notify(person.invincible ? 'Player invincibility on' : 'Player invincibility off');
    return;
  }
  if (command === '/tp' && args.length === 3 && args.every((value) => Number.isFinite(Number(value)))) {
    const [x, y, z] = args.map(Number);
    const point = new Vector3(x, y, z);
    if (Math.max(Math.abs(x), Math.abs(z)) > 1e6 || Math.abs(y) > 1e5) {
      hud.notify('Teleport coordinates are outside the simulated area.');
      return;
    }
    world.prepareCollisionAt(x, z);
    if (seat?.kind === 'plane') {
      const aircraft = seat.plane.aircraft;
      const rideHeight = surface(x, z).height + aircraft.spec.gearHeight;
      if (point.y <= rideHeight + 1) point.y = rideHeight;
      if (aircraftObstacle(aircraft, point)) {
        hud.notify('The teleport destination is obstructed.');
        return;
      }
      const error = aircraft.teleport(point, surface);
      if (error) { hud.notify(error); return; }
      progress = aircraft.grounded ? 'boarded' : 'airborne';
    } else if (seat) seat.vehicle.reset(point, seat.vehicle.yaw);
    else person.teleport(point);
    effects.clear();
    clearFlightInput();
    cameraSnap = true;
    hud.notify('Teleported');
    return;
  }
  hud.notify('Commands: /tp <x> <y> <z> and /invincible');
}

hud.on('start', () => { document.querySelector<HTMLElement>('#avatar-picker')!.hidden = true; keys.clear(); cameraSnap = true; });
hud.on('restart', reset);
hud.on('camera', cycleCamera);
hud.on('interact', interact);
hud.on('service', service);
hud.on('command', runCommand);
hud.on('pause', clearFlightInput);
hud.on('map', clearFlightInput);
hud.on('quality', (value) => {
  const quality = qualities.find(item => item === value);
  if (quality) applyQuality(quality);
});
hud.on('time', (value) => {
  const time = times.find(item => item === value);
  if (time) applyTime(time);
});
hud.on('layout', (value) => {
  if (value !== 'azerty' && value !== 'qwerty') return;
  layout = value;
  clearFlightInput();
  savePreference('layout', value);
  hud.setLayout(value);
});

const commands: Record<string, () => void> = {
  e: interact,
  c: cycleCamera,
  f: service,
  x: () => fireTraining('rocket'),
  i: () => hud.toggleCondition(),
  m: () => hud.toggleMap(),
  h: () => hud.toggleHelp(),
  '/': () => hud.toggleConsole(),
  '`': () => hud.toggleConsole(),
  escape: () => hud.togglePause(),
};
const captured = new Set([...Object.keys(commands), 'z', 'q', 's', 'd', 'a', 'r', 'w',
  'arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' ', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight']);

function keyboardInput(event: KeyboardEvent): string {
  // Letters follow the active layout. Keep the two modifier keys separately releasable.
  return event.key === 'Shift' || event.key === 'Control' ? event.code : event.key.toLowerCase();
}

window.addEventListener('keydown', (event) => {
  if (hud.typing || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  const key = keyboardInput(event);
  if (event.metaKey || event.altKey || !captured.has(key) || !hud.started) return;
  if (event.target instanceof HTMLButtonElement && key === ' ') return;
  event.preventDefault();
  if (!event.repeat) commands[key]?.();
  if (!hud.paused && !commands[key]) keys.add(key);
});
window.addEventListener('keyup', (event) => keys.delete(keyboardInput(event)));
window.addEventListener('blur', clearFlightInput);

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (!hud.started || hud.paused || event.button !== 0) return;
  renderer.domElement.setPointerCapture(event.pointerId);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (hud.paused || !renderer.domElement.hasPointerCapture(event.pointerId)) return;
  lookYaw -= event.movementX * 0.004;
  lookTilt = MathUtils.clamp(lookTilt + event.movementY * 0.004, -0.35, 0.7);
});

let nextRound = 0;
let nextRocket = 0;
function fighterInRange() {
  if (seat?.kind !== 'plane') return undefined;
  const aircraft = seat.plane.aircraft;
  if (aircraft.grounded || (aircraft.spec.id !== 'kestrel' && aircraft.spec.id !== 'peregrine')) return undefined;
  return aircraft.position.distanceTo(training.targetPosition) < 1600 ? aircraft : undefined;
}

function fireTraining(kind: 'round' | 'rocket') {
  if (hud.paused || elapsed < (kind === 'round' ? nextRound : nextRocket)) return;
  const aircraft = fighterInRange();
  if (!aircraft || !training.fire(kind, aircraft.position, aircraft.rotation)) return;
  if (kind === 'round') nextRound = elapsed + 0.16;
  else nextRocket = elapsed + 1.6;
}

const probeStart = new Vector3();
const probeEnd = new Vector3();
const localStart = new Vector3();
const localEnd = new Vector3();
const teleportOrientation = new Quaternion();
const aircraftProbes = [[0, 0], [0, -.45], [0, .4], [-.46, 0], [.46, 0]] as const;

function parkedVehicleHit(from: Vector3, to: Vector3, ignore: Aircraft) {
  function hits(position: Vector3, yaw: number, x: number, low: number, high: number, z: number) {
    if (Math.min(from.y, to.y) > position.y + high + .8 || Math.max(from.y, to.y) < position.y + low - .8) return false;
    localStart.copy(from).sub(position).applyAxisAngle(up, -yaw);
    localEnd.copy(to).sub(position).applyAxisAngle(up, -yaw);
    return crossesBox(localStart, localEnd, .8, -x, low, -z, x, high, z);
  }
  for (const { aircraft } of fleet) {
    if (aircraft !== ignore && aircraft.grounded && hits(aircraft.position, aircraft.yaw,
      aircraft.spec.span * .42, -aircraft.spec.gearHeight, aircraft.spec.gearHeight, aircraft.spec.length * .48)) return true;
  }
  return hits(car.position, car.yaw, 1.05, 0, 1.7, 2.45) || hits(boat.position, boat.yaw, 2.65, 0, 2.7, 7.3);
}

function aircraftObstacle(aircraft: Aircraft, destination?: Vector3): string | undefined {
  const end = destination ?? aircraft.position;
  const start = destination ?? aircraft.previousPosition;
  const endRotation = destination ? teleportOrientation.setFromAxisAngle(up, aircraft.yaw) : aircraft.rotation;
  const startRotation = destination ? endRotation : aircraft.previousRotation;
  for (const [span, length] of aircraftProbes) {
    const x = span * aircraft.spec.span;
    const z = length * aircraft.spec.length;
    probeStart.set(x, 0, z).applyQuaternion(startRotation).add(start);
    probeEnd.set(x, 0, z).applyQuaternion(endRotation).add(end);
    if (world.hitsTree(probeStart, probeEnd, .8)) return 'a tree';
    if (world.hitsStructure(probeStart, probeEnd, .8)) return 'a structure';
    if (parkedVehicleHit(probeStart, probeEnd, aircraft)) return 'a parked vehicle';
  }
  return undefined;
}

function fixedUpdate(dt: number) {
  elapsed += dt;
  const hitsBefore = training.hits;
  training.step(dt);
  if (training.hits !== hitsBefore) hud.notify('Training target hit');
  const map = bindings[layout];
  const touch = mobile.read(dt);
  if (down(map.rounds)) fireTraining('round');
  if (seat?.kind === 'plane') {
    const aircraft = seat.plane.aircraft;
    const blend = 1 - Math.exp(-dt * 6);
    const pitch = axis(['s'], [map.forward]), roll = axis([map.left], ['d']), yaw = axis([map.rudderLeft], ['r']);
    flightInput.pitch = touch.y || MathUtils.lerp(flightInput.pitch, pitch, blend);
    flightInput.roll = -touch.x || MathUtils.lerp(flightInput.roll, roll, blend);
    flightInput.yaw = MathUtils.lerp(flightInput.yaw, yaw, blend);
    flightInput.throttle = axis(['ShiftLeft', 'ShiftRight'], ['ControlLeft', 'ControlRight']);
    if (flightInput.throttle) mobile.releasePower();
    flightInput.throttleTarget = flightInput.throttle ? undefined : touch.power;
    flightInput.brake = touch.brake || down(' ');
    const wasAirborne = !aircraft.grounded;
    const landingSpeed = aircraft.airspeed;
    aircraft.step(dt, flightInput, surface);
    const obstacle = aircraft.crashed ? undefined : aircraftObstacle(aircraft);
    if (obstacle) {
      aircraft.position.copy(aircraft.previousPosition);
      aircraft.crash();
      aircraft.syncOrientation();
    }
    if (wasAirborne && aircraft.grounded && !aircraft.crashed && landingSpeed > 12
      && !surface(aircraft.position.x, aircraft.position.z).water) {
      effects.touchdown(aircraft.position, aircraft.spec.gearHeight);
    }
    if (!aircraft.grounded && progress === 'boarded') progress = 'airborne';
    if (aircraft.grounded && progress === 'airborne' && !aircraft.crashed) {
      progress = 'landed';
      hud.notify('Touchdown. Brake to a stop to disembark.');
    }
    if (aircraft.loadFactor > 5) person.hurt((aircraft.loadFactor - 5) * dt * 0.022, 'torso');
    if (aircraft.pilotExposure > 0) person.hurt(aircraft.pilotExposure * dt, 'head');
    if (aircraft.crashed || person.health <= 0) {
      hud.showCrash(obstacle ? 'The aircraft struck ' + obstacle + '.' : aircraft.crashed ? 'The aircraft exceeded its limits.' : 'The pilot could no longer continue.');
    }
  } else if (seat) {
    seat.vehicle.step(dt, {
      forward: -touch.y || axis([map.forward], ['s']), side: touch.x || axis(['d'], [map.left]), brake: touch.brake || down(' '),
    }, { sample: seat.kind === 'car' ? ground.sample : surface, blocks: (x, z, radius) => world.blocks(x, z, radius) });
    if (seat.vehicle.condition <= 0) hud.showCrash('The vehicle is no longer operable.');
  } else {
    lookYaw += axis(['arrowleft'], ['arrowright']) * dt * 1.8;
    lookTilt = MathUtils.clamp(lookTilt + axis(['arrowdown'], ['arrowup']) * dt * 0.8, -0.35, 0.7);
    person.step(dt, {
      forward: -touch.y || axis([map.forward], ['s']), side: touch.x || axis(['d'], [map.left]),
      sprint: touch.sprint || down('ShiftLeft', 'ShiftRight'),
      vertical: touch.vertical || axis([' '], ['ControlLeft', 'ControlRight']), heading: lookYaw,
    }, ground);
    if (person.health <= 0) hud.showCrash('Your character was critically injured.');
  }
  if (carriedCar) {
    car.previousPosition.copy(car.position);
    car.previousYaw = car.yaw;
    car.position.copy(offset.copy(carriedCar).applyAxisAngle(up, boat.yaw).add(boat.position));
    car.yaw = boat.yaw + carriedHeading;
  }
}

function updateHUD() {
  const current = subject();
  const plane = seat?.kind === 'plane' ? seat.plane.aircraft : undefined;
  mobile.update(plane ? 'plane' : seat ? 'surface' : 'person', hud.paused, person.swimming, plane?.throttle ?? 0, !!plane && !plane.grounded, plane?.hasSpeedBrake);
  const vehicle = seat && seat.kind !== 'plane' ? seat.vehicle : undefined;
  if (seat?.kind === 'plane') hud.setConditionModel(seat.plane.visual.group, seat.plane.visual.parts);
  else hud.setConditionModel(seat?.kind === 'car' ? carVisual : seat?.kind === 'boat' ? boatVisual : avatar.group);
  const boating = vehicle?.kind === 'boat';
  const unit = plane || boating ? 'KT' : 'KM/H';
  let speed = person.speed * 3.6;
  if (plane) speed = plane.airspeed * 1.943844;
  if (vehicle) speed = vehicle.speed * (boating ? 1.943844 : 3.6);
  const destination = seat ? undefined : boardingTarget();
  const serviceLabel = serviceAction()?.label;
  const interactLabel = seat ? canExit() ? 'Leave seat' : undefined : destination ? 'Board ' + seatName(destination) : undefined;
  const { forward, left, rounds } = bindings[layout];
  let hint = '';
  if (!seat) hint = destination ? 'Press E to board' : person.swimming ? 'Space to rise · Ctrl to dive' : 'Approach a parked vehicle';
  else if (plane) {
    hint = plane.grounded ? 'Hold Shift for throttle · Hold S until climbing' : forward.toUpperCase() + '/S pitch · ' + left.toUpperCase() + '/D bank · C camera';
    if (plane.stalled) hint = 'Stall · lower the nose to regain airspeed';
    if (plane.overspeed) hint = 'Overspeed · reduce throttle and ease the controls';
    if (plane.grounded && progress === 'landed') hint = 'Brake to a stop · E to leave the seat';
    if (fighterInRange() && !plane.stalled && !plane.overspeed) hint = 'Training range · ' + rounds.toUpperCase() + ' rounds · X rocket';
  } else hint = forward.toUpperCase() + '/S power · ' + left.toUpperCase() + '/D steering · Space to brake';
  hud.update({
    mode: plane ? (plane.grounded ? 'Ground roll' : 'In flight') : vehicle ? (boating ? 'Boating' : 'Driving') : person.swimming ? 'Swimming' : 'On foot',
    vehicle: seat ? seatName(seat) : 'Alder Basin',
    camera: seat ? cameraNames[cameraIndex] : 'Third person',
    speed, unit, altitude: current.position.y,
    heading: (360 - MathUtils.radToDeg(current.yaw) % 360) % 360,
    throttle: plane?.throttle ?? 0, condition: plane?.condition ?? vehicle?.condition ?? person.health,
    g: plane?.loadFactor ?? 1, position: current.position,
    hint, interactLabel, serviceLabel, cheats,
    parts: plane?.parts ?? vehicle?.parts ?? person.wounds,
    landmarks: world.locations,
  });
}

function updateVisuals(alpha: number, frameTime: number) {
  avatar.group.visible = !seat;
  avatar.group.position.lerpVectors(person.previousPosition, person.position, alpha);
  avatar.group.rotation.y = lerpAngle(person.previousYaw, person.yaw, alpha);
  avatar.animate(person.speed, elapsed, person.swimming, person.verticalSpeed);
  for (const item of fleet) {
    const { aircraft, visual } = item;
    visual.group.position.lerpVectors(aircraft.previousPosition, aircraft.position, alpha);
    visual.group.quaternion.slerpQuaternions(aircraft.previousRotation, aircraft.rotation, alpha);
    visual.setCockpitView(seat?.kind === 'plane' && seat.plane === item && cameraIndex === 1);
    const input = seat?.kind === 'plane' && seat.plane === item ? flightInput : undefined;
    visual.animate(aircraft.airspeed, aircraft.throttle, elapsed + alpha * fixedStep, {
      pitchInput: input?.pitch ?? 0, rollInput: input?.roll ?? 0, yawInput: input?.yaw ?? 0,
      pitch: aircraft.pitch, altitude: aircraft.position.y, gear: aircraft.gearExtension, lamps: world.lightLevel,
    });
  }
  carVisual.position.lerpVectors(car.previousPosition, car.position, alpha);
  carVisual.rotation.y = lerpAngle(car.previousYaw, car.yaw, alpha);
  boatVisual.position.lerpVectors(boat.previousPosition, boat.position, alpha);
  boatVisual.rotation.y = lerpAngle(boat.previousYaw, boat.yaw, alpha);
  world.update(subject().position, elapsed, seat?.kind === 'plane' ? seat.plane.aircraft.velocity : undefined, hud.started);

  const active = subject();
  bodyPosition.lerpVectors(active.previousPosition, active.position, alpha);
  let visualHeading = active instanceof Aircraft ? active.yaw : lerpAngle(active.previousYaw, active.yaw, alpha);
  camera.up.copy(up);
  if (!hud.started) {
    const first = fleet[0].aircraft.position;
    cameraPosition.copy(first).add(offset.set(9, 4.4, -11));
    cameraTarget.copy(first).add(offset.set(0, 0.55, -0.9));
  } else if (seat?.kind === 'plane') {
    rotation.slerpQuaternions(seat.plane.aircraft.previousRotation, seat.plane.aircraft.rotation, alpha);
    bearing.copy(forward).applyQuaternion(rotation);
    visualHeading = Math.atan2(-bearing.x, -bearing.z);
    if (cameraIndex === 1) {
      const eye = seat.plane.visual.cockpitEye;
      cameraPosition.copy(eye ?? offset.set(0, 0.85, -0.45)).applyQuaternion(rotation).add(bodyPosition);
      cameraTarget.copy(cameraPosition).addScaledVector(bearing, 100);
      camera.up.applyQuaternion(rotation);
    } else if (cameraIndex === 2) {
      cameraPosition.set(14, 5, -12).applyAxisAngle(up, visualHeading + Math.sin(elapsed * 0.22) * 0.9).add(bodyPosition);
      cameraTarget.copy(bodyPosition).addScaledVector(bearing, 3);
    } else {
      cameraPosition.copy(bodyPosition).addScaledVector(bearing, -13).add(offset.set(0, 4.6, 0));
      cameraTarget.copy(bodyPosition).addScaledVector(bearing, 8).add(offset.set(0, 0.55, 0));
    }
  } else if (seat) {
    bearing.copy(forward).applyAxisAngle(up, visualHeading);
    if (cameraIndex === 1) {
      cameraPosition.copy(bodyPosition).add(offset.set(0, 1.5, 0)).addScaledVector(bearing, 0.1);
      cameraTarget.copy(cameraPosition).addScaledVector(bearing, 30);
    } else {
      cameraPosition.set(cameraIndex === 2 ? 8 : 0, 3.8, 8).applyAxisAngle(up, visualHeading).add(bodyPosition);
      cameraTarget.copy(bodyPosition).addScaledVector(bearing, 3);
    }
  } else {
    cameraPosition.set(0, 2.8 + lookTilt * 3, 5.3).applyAxisAngle(up, lookYaw).add(bodyPosition);
    cameraTarget.copy(bodyPosition).add(offset.set(0, 1.45 - lookTilt, 0));
  }
  if (cameraIndex !== 1 || !seat) {
    const underCamera = surface(cameraPosition.x, cameraPosition.z);
    if (!person.swimming && !underCamera.water) cameraPosition.y = Math.max(cameraPosition.y, underCamera.height + 0.4);
  }
  const exactView = cameraSnap || (seat && cameraIndex === 1);
  const damping = exactView ? 1 : 1 - Math.exp(-frameTime * 10);
  camera.position.lerp(cameraPosition, damping);
  easedTarget.lerp(cameraTarget, damping);
  camera.lookAt(easedTarget);
  const baseFov = camera.aspect < .72 ? 79 : 65;
  const fov = seat?.kind === 'plane' && cameraIndex === 0
    ? baseFov + MathUtils.clamp(seat.plane.aircraft.airspeed / 95 + (Math.abs(seat.plane.aircraft.loadFactor) - 1) * .22, 0, 1) * 4
    : baseFov;
  const nextFov = MathUtils.lerp(camera.fov, fov, damping);
  if (Math.abs(nextFov - camera.fov) > .005) {
    camera.fov = nextFov;
    camera.updateProjectionMatrix();
  }
  hud.updateCompass(-MathUtils.radToDeg(visualHeading));
  cameraSnap = false;
}

function updateEffects(delta: number) {
  if (seat?.kind === 'plane') {
    const { aircraft, visual } = seat.plane;
    const contact = surface(aircraft.position.x, aircraft.position.z);
    const waterHeight = aircraft.grounded && contact.water && aircraft.spec.waterCapable ? contact.height : undefined;
    effects.update(delta, aircraft.crashed ? undefined : {
      position: visual.group.position, rotation: visual.group.quaternion, speed: aircraft.airspeed,
      waterHeight, airborne: !aircraft.grounded, g: aircraft.loadFactor, span: aircraft.spec.span,
      throttle: aircraft.throttle, exhausts: visual.exhausts,
    }, camera.position);
  } else if (seat?.kind === 'boat') {
    effects.update(delta, {
      position: boatVisual.position, rotation: effectRotation.setFromAxisAngle(up, boatVisual.rotation.y),
      speed: boat.speed, waterHeight: surface(boat.position.x, boat.position.z).height,
      airborne: false, g: 1, span: 0, throttle: 0, exhausts: [],
    }, camera.position);
  } else effects.update(delta, undefined, camera.position);
}

let lastRender = -Infinity;
function frame(nowMs: number) {
  const time = nowMs / 1000;
  const delta = Math.min(0.1, Math.max(time - previousTime, 0));
  previousTime = time;
  if (hud.started && !hud.paused) {
    accumulator += delta;
    while (accumulator >= fixedStep && !hud.paused) {
      fixedUpdate(fixedStep);
      accumulator -= fixedStep;
    }
  } else accumulator = 0;
  updateVisuals(hud.paused ? 1 : MathUtils.clamp(accumulator / fixedStep, 0, 1), delta);
  if (time - hudTime > 0.07) {
    updateHUD();
    hudTime = time;
  }
  if (!hud.paused) updateEffects(delta);
  if (!hud.paused || hud.started === false || time - lastRender > .22) {
    graphics.render(delta);
    lastRender = time;
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
