import { Euler, Quaternion, Vector3 } from 'three';

export type PartId = 'airframe' | 'engine' | 'leftWing' | 'rightWing' | 'controls' | 'gear' | 'cockpit';

type AircraftKind = 'bush' | 'tourer' | 'floatplane' | 'turboprop' | 'executive' | 'trainer' | 'fighter' | 'interceptor' | 'utility' | 'cargo';

export interface AircraftSpec {
  id: string;
  name: string;
  kind: AircraftKind;
  description: string;
  cruiseKnots: number;
  mass: number;
  wingArea: number;
  maxThrust: number;
  dragCoefficient: number;
  stallKnots: number;
  structuralKnots: number;
  loadLimit: number;
  gearHeight: number;
  length: number;
  span: number;
  waterCapable?: boolean;
  retractableGear?: boolean;
}

export const KNOTS_PER_METER_PER_SECOND = 1.943844;
const GRAVITY = 9.80665;
const SEA_LEVEL_DENSITY = 1.225;
const LIFT_BASE = 0.34;
const LIFT_SLOPE = 4.7;
const STALL_ANGLE = 0.25;

export const aircraftSpecs = {
  alder: {
    id: 'alder', name: 'Alder 120', kind: 'bush', description: 'High-wing taildragger for short strips and slow approaches.',
    cruiseKnots: 105, mass: 760, wingArea: 16.4, maxThrust: 2920, dragCoefficient: 0.034,
    stallKnots: 42, structuralKnots: 146, loadLimit: 3.8, gearHeight: 1.55, length: 8, span: 11,
  },
  meridian: {
    id: 'meridian', name: 'Meridian 160', kind: 'tourer', description: 'Low-wing four-seat touring propeller plane.',
    cruiseKnots: 155, mass: 1150, wingArea: 16.9, maxThrust: 4400, dragCoefficient: 0.026,
    stallKnots: 53, structuralKnots: 200, loadLimit: 3.8, gearHeight: 1.55, length: 8.5, span: 10.8,
  },
  strait: {
    id: 'strait', name: 'Strait 220', kind: 'floatplane', description: 'Twin-prop amphibian with floats for lakes and sheltered water.',
    cruiseKnots: 175, mass: 4700, wingArea: 39, maxThrust: 13800, dragCoefficient: 0.042,
    stallKnots: 68, structuralKnots: 220, loadLimit: 3.5, gearHeight: 1.55, length: 13.4, span: 17.4, waterCapable: true,
  },
  summit: {
    id: 'summit', name: 'Summit 300', kind: 'turboprop', description: 'Single-engine executive turboprop with retractable gear.',
    cruiseKnots: 275, mass: 4200, wingArea: 24, maxThrust: 16100, dragCoefficient: 0.024,
    stallKnots: 77, structuralKnots: 335, loadLimit: 3.8, gearHeight: 1.55, length: 12.9, span: 15,
    retractableGear: true,
  },
  vela: {
    id: 'vela', name: 'Vela 450', kind: 'executive', description: 'Swept-wing twin-engine business jet with a longer runway requirement.',
    cruiseKnots: 430, mass: 10200, wingArea: 38, maxThrust: 43000, dragCoefficient: 0.025,
    stallKnots: 103, structuralKnots: 485, loadLimit: 3.4, gearHeight: 1.55, length: 18.2, span: 17.3,
    retractableGear: true,
  },
  tern: {
    id: 'tern', name: 'Tern T-6', kind: 'trainer', description: 'Two-seat military jet trainer.',
    cruiseKnots: 340, mass: 4200, wingArea: 22, maxThrust: 26500, dragCoefficient: 0.025,
    stallKnots: 87, structuralKnots: 460, loadLimit: 5.2, gearHeight: 1.55, length: 10.5, span: 10.1,
    retractableGear: true,
  },
  kestrel: {
    id: 'kestrel', name: 'Kestrel F-12', kind: 'fighter', description: 'Compact delta-wing fighter with quick roll response.',
    cruiseKnots: 480, mass: 9600, wingArea: 34, maxThrust: 79500, dragCoefficient: 0.025,
    stallKnots: 115, structuralKnots: 710, loadLimit: 8.2, gearHeight: 1.55, length: 14.6, span: 9.2,
    retractableGear: true,
  },
  peregrine: {
    id: 'peregrine', name: 'Peregrine F-28', kind: 'interceptor', description: 'Long, twin-engine interceptor with swept wings and twin tails.',
    cruiseKnots: 520, mass: 18500, wingArea: 47, maxThrust: 140000, dragCoefficient: 0.023,
    stallKnots: 135, structuralKnots: 780, loadLimit: 7.5, gearHeight: 1.55, length: 19.8, span: 13.6,
    retractableGear: true,
  },
  osprey: {
    id: 'osprey', name: 'Osprey A-9', kind: 'utility', description: 'Rugged twin-boom utility aircraft for short strips.',
    cruiseKnots: 230, mass: 5600, wingArea: 43.8, maxThrust: 20400, dragCoefficient: 0.034,
    stallKnots: 70, structuralKnots: 310, loadLimit: 4.1, gearHeight: 1.55, length: 13.7, span: 17.5,
  },
  atlas: {
    id: 'atlas', name: 'Atlas C-40', kind: 'cargo', description: 'Four-engine military transport with a broad high wing.',
    cruiseKnots: 325, mass: 39200, wingArea: 125, maxThrust: 140000, dragCoefficient: 0.032,
    stallKnots: 110, structuralKnots: 390, loadLimit: 3.2, gearHeight: 1.55, length: 32, span: 38,
  },
} satisfies Record<string, AircraftSpec>;

export type AircraftId = keyof typeof aircraftSpecs;

export interface FlightControls {
  pitch: number;
  roll: number;
  yaw: number;
  throttle: number;
  throttleTarget?: number;
  brake: boolean;
}

export type FlightSurface = (x: number, z: number) => { height: number; water: boolean };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const radians = (degrees: number) => degrees * Math.PI / 180;

function liftCoefficient(angle: number) {
  const magnitude = Math.abs(angle);
  const linear = LIFT_BASE + LIFT_SLOPE * angle;
  if (magnitude <= STALL_ANGLE) return linear;
  const edge = LIFT_BASE + LIFT_SLOPE * Math.sign(angle) * STALL_ANGLE;
  return edge * Math.exp(-(magnitude - STALL_ANGLE) * 3);
}

export class Aircraft {
  readonly position: Vector3;
  readonly previousPosition: Vector3;
  readonly velocity = new Vector3();
  readonly rotation = new Quaternion();
  readonly previousRotation = new Quaternion();
  readonly parts: Record<PartId, number> = {
    airframe: 1, engine: 1, leftWing: 1, rightWing: 1, controls: 1, gear: 1, cockpit: 1,
  };
  readonly spec: AircraftSpec;

  pitch = 0;
  roll = 0;
  yaw = 0;
  throttle = 0;
  private brakePressure = 0;

  get hasSpeedBrake() {
    return this.spec.retractableGear === true && ['executive', 'trainer', 'fighter', 'interceptor'].includes(this.spec.kind);
  }
  grounded = true;
  gearExtension = 1;
  private gearTarget = 1;
  private positiveClimb = 0;
  crashed = false;
  loadFactor = 1;
  stalled = false;
  fuel: 'conventional' | 'experimental' = 'conventional';
  upgradedEngine = false;
  reinforced = false;

  private readonly angles = new Euler(0, 0, 0, 'YXZ');
  private readonly forward = new Vector3();
  private readonly up = new Vector3();
  private readonly right = new Vector3();
  private readonly airDirection = new Vector3();
  private readonly liftDirection = new Vector3();
  private readonly force = new Vector3();

  constructor(spec: AircraftSpec, position: Vector3, heading = 0) {
    this.spec = spec;
    this.position = position.clone();
    this.previousPosition = position.clone();
    this.yaw = heading;
    this.syncOrientation();
  }

  get airspeed() {
    return this.velocity.length();
  }

  get condition() {
    const { airframe, engine, leftWing, rightWing, gear, controls, cockpit } = this.parts;
    return (3 * airframe + 2 * engine + leftWing + rightWing + gear + controls + cockpit) / 10;
  }

  get overspeed() {
    return this.airspeed > this.speedLimit;
  }

  get speedLimit() {
    const factor = this.reinforced ? 9 : 1;
    return this.spec.structuralKnots * factor / KNOTS_PER_METER_PER_SECOND;
  }

  get pilotExposure() {
    if (this.parts.cockpit > 0.2 || this.grounded) return 0;
    return Math.max(0, this.airspeed - 25) * 0.0007;
  }

  repair() {
    this.parts.airframe = 1;
    this.parts.engine = 1;
    this.parts.leftWing = 1;
    this.parts.rightWing = 1;
    this.parts.controls = 1;
    this.parts.gear = 1;
    this.parts.cockpit = 1;
    this.crashed = false;
  }

  damage(part: PartId, fraction: number) {
    this.parts[part] = clamp(this.parts[part] - fraction, 0, 1);
  }

  reset(position: Vector3, heading = 0) {
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.velocity.set(0, 0, 0);
    this.yaw = heading;
    this.pitch = 0;
    this.roll = 0;
    this.throttle = 0;
    this.brakePressure = 0;
    this.loadFactor = 1;
    this.grounded = true;
    this.gearTarget = this.gearExtension = 1;
    this.positiveClimb = 0;
    this.stalled = false;
    this.repair();
    this.syncOrientation();
  }

  teleport(point: Vector3, surface: FlightSurface): string | undefined {
    const contact = surface(point.x, point.z);
    const rideHeight = contact.height + this.spec.gearHeight;
    const airborne = point.y > rideHeight + 1;
    if (this.crashed) return 'Recover the aircraft before teleporting.';
    if (!airborne && contact.water && !this.spec.waterCapable) return 'This aircraft cannot park on water.';
    const trim = airborne ? this.cruiseTrim(point.y) : { speed: 0, pitch: 0, throttle: 0 };
    if (!trim) return 'This aircraft cannot sustain level flight at that altitude.';
    this.position.copy(point);
    if (!airborne) this.position.y = rideHeight;
    this.velocity.set(-Math.sin(this.yaw) * trim.speed, 0, -Math.cos(this.yaw) * trim.speed);
    this.pitch = trim.pitch;
    this.roll = 0;
    this.throttle = trim.throttle;
    this.brakePressure = 0;
    this.grounded = !airborne;
    this.gearTarget = this.gearExtension = this.spec.retractableGear && airborne && point.y - rideHeight > 80 ? 0 : 1;
    this.positiveClimb = 0;
    this.stalled = false;
    this.loadFactor = 1;
    this.syncOrientation();
  }

  private propulsion(speed: number) {
    const boost = (this.fuel === 'experimental' ? 1.35 : 1) * (this.upgradedEngine ? 1.5 : 1);
    const experimental = this.fuel === 'experimental' && this.upgradedEngine;
    const cruise = this.spec.cruiseKnots / KNOTS_PER_METER_PER_SECOND;
    const thrustDrop = speed / (cruise * (experimental ? 9 : 1));
    return {
      dragDivisor: experimental ? 35 : 1,
      thrust: this.spec.maxThrust * boost * this.parts.engine / (1 + 0.65 * thrustDrop ** 2),
    };
  }

  private cruiseTrim(altitude: number) {
    const { spec, parts } = this;
    const density = SEA_LEVEL_DENSITY * Math.exp(-Math.max(0, altitude) / 8500);
    const wingIntegrity = (parts.leftWing + parts.rightWing) / 2;
    const cruise = spec.cruiseKnots / KNOTS_PER_METER_PER_SECOND;
    const minimum = 1.12 * spec.stallKnots / KNOTS_PER_METER_PER_SECOND;
    const maximum = this.speedLimit * .95;
    if (minimum > maximum || parts.engine <= 0 || wingIntegrity <= 0) return undefined;
    const candidates = Array.from({ length: 65 }, (_, i) => minimum + (maximum - minimum) * i / 64);
    candidates.push(clamp(cruise, minimum, maximum));
    candidates.sort((a, b) => Math.abs(a - cruise) - Math.abs(b - cruise));

    for (const speed of candidates) {
      const areaPressure = .5 * density * speed ** 2 * spec.wingArea;
      const propulsion = this.propulsion(speed);
      const dragAt = (pitch: number) =>
        areaPressure * (spec.dragCoefficient + .044 * liftCoefficient(pitch) ** 2) / propulsion.dragDivisor;
      const liftAt = (pitch: number) =>
        areaPressure * liftCoefficient(pitch) * wingIntegrity + dragAt(pitch) * Math.tan(pitch);
      const weight = spec.mass * GRAVITY;
      let low = -LIFT_BASE / LIFT_SLOPE, high = .14;
      if (liftAt(high) < weight) continue;
      for (let iteration = 0; iteration < 22; iteration++) {
        const middle = (low + high) / 2;
        if (liftAt(middle) < weight) low = middle;
        else high = middle;
      }
      const pitch = (low + high) / 2;
      const throttle = dragAt(pitch) / (Math.cos(pitch) * propulsion.thrust);
      if (throttle <= 1) return { speed, pitch, throttle };
    }
    return undefined;
  }

  syncOrientation() {
    this.updateRotation();
    this.previousRotation.copy(this.rotation);
    this.previousPosition.copy(this.position);
  }

  step(dt: number, controls: FlightControls, surface: FlightSurface) {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    if (this.crashed || dt <= 0) return;

    const spec = this.spec;
    this.throttle = clamp(controls.throttleTarget ?? (this.throttle + controls.throttle * 0.55 * dt), 0, 1);
    this.brakePressure = clamp(this.brakePressure + (controls.brake ? 2.8 : -5) * dt, 0, 1);
    const speed = this.airspeed;
    const stallSpeed = spec.stallKnots / KNOTS_PER_METER_PER_SECOND;
    const contact = surface(this.position.x, this.position.z);
    const wasGrounded = this.grounded;
    this.updateGear(dt, this.position.y - contact.height);
    const waterRun = wasGrounded && contact.water && spec.waterCapable;
    const density = SEA_LEVEL_DENSITY * Math.exp(-Math.max(0, this.position.y) / 8500);
    const dynamicPressure = 0.5 * density * speed * speed;
    this.updateAttitude(dt, controls, speed, stallSpeed, dynamicPressure);
    this.updateRotation();

    this.forward.set(0, 0, -1).applyQuaternion(this.rotation);
    this.up.set(0, 1, 0).applyQuaternion(this.rotation);
    this.right.set(1, 0, 0).applyQuaternion(this.rotation);
    this.airDirection.copy(speed > 0.001 ? this.velocity : this.forward).normalize();
    const relativeForward = this.airDirection.dot(this.forward);
    const angleOfAttack = Math.atan2(-this.airDirection.dot(this.up), relativeForward);
    const wingIntegrity = (this.parts.leftWing + this.parts.rightWing) / 2;
    const lift = liftCoefficient(angleOfAttack) * dynamicPressure * spec.wingArea * wingIntegrity;
    this.stalled = !wasGrounded && (Math.abs(angleOfAttack) > STALL_ANGLE || relativeForward < 0);

    const groundDrag = wasGrounded ? (waterRun ? 0.048 : 0.012) : 0;
    const inducedDrag = 0.044 * liftCoefficient(angleOfAttack) ** 2;
    const separatedDrag = clamp((Math.abs(angleOfAttack) - STALL_ANGLE) * 0.20, 0, 0.22);
    const dragCoefficient = spec.dragCoefficient + inducedDrag + separatedDrag + groundDrag;
    const propulsion = this.propulsion(speed);
    const thrust = propulsion.thrust * this.throttle;
    const wingDrag = relativeForward > 0 ? dragCoefficient : dragCoefficient + 0.5;
    const airBrake = !wasGrounded && this.hasSpeedBrake ? .072 * this.brakePressure : 0;
    const drag = dynamicPressure * spec.wingArea * (wingDrag / propulsion.dragDivisor + airBrake);

    this.liftDirection.copy(this.up).addScaledVector(this.airDirection, -this.up.dot(this.airDirection)).normalize();
    this.force.copy(this.forward).multiplyScalar(thrust);
    this.force.addScaledVector(this.liftDirection, lift);
    this.force.addScaledVector(this.airDirection, -drag);
    this.force.y -= spec.mass * GRAVITY;
    if (!wasGrounded) {
      const sidewaysSpeed = this.velocity.dot(this.right);
      this.force.addScaledVector(this.right, -sidewaysSpeed * density * spec.wingArea * Math.max(speed, 5) * 0.6);
    }

    this.loadFactor = wasGrounded ? 1 : lift / (spec.mass * GRAVITY);
    this.applyStructuralLoad(dt, speed);
    if (this.crashed) return;

    const canLiftOff = wasGrounded && speed > stallSpeed * 0.90 && this.force.y > 0;
    if (wasGrounded && !canLiftOff) {
      this.runOnSurface(dt, controls, surface, contact, speed);
      return;
    }

    this.grounded = false;
    this.velocity.addScaledVector(this.force, dt / spec.mass);
    this.position.addScaledVector(this.velocity, dt);
    const next = surface(this.position.x, this.position.z);
    if (this.position.y <= next.height + this.contactClearance) {
      this.touchDown(next);
    }
  }

  private updateRotation() {
    this.angles.set(this.pitch, this.yaw, this.roll, 'YXZ');
    this.rotation.setFromEuler(this.angles);
  }

  private updateAttitude(dt: number, controls: FlightControls, speed: number, stallSpeed: number, dynamicPressure: number) {
    if (this.grounded) {
      const steer = controls.yaw || controls.roll;
      const steeringSpeed = clamp(speed / 5, 0, 1) * (1 - 0.68 * clamp(speed / stallSpeed, 0, 1));
      this.yaw += steer * steeringSpeed * 0.7 * dt;
      const rotationAuthority = clamp((speed - stallSpeed * 0.56) / (stallSpeed * 0.48), 0, 1);
      const target = Math.max(0, controls.pitch) * radians(12) * rotationAuthority;
      this.pitch += (target - this.pitch) * Math.min(1, dt * 3.6);
      this.roll *= Math.max(0, 1 - dt * 4);
      return;
    }

    const cruiseSpeed = this.spec.cruiseKnots / KNOTS_PER_METER_PER_SECOND;
    const highSpeedResponse = Math.min(1, (cruiseSpeed * 1.65 / Math.max(speed, 1)) ** 2);
    const effectiveControls = (0.25 + 0.75 * this.parts.controls)
      * clamp(speed / stallSpeed, 0.22, 1) * highSpeedResponse;
    const jetRollRate = this.spec.kind === 'fighter' || this.spec.kind === 'interceptor' ? 1.55 : 1.12;
    const wingImbalance = this.parts.rightWing - this.parts.leftWing;
    const targetRollRate = controls.roll * jetRollRate * effectiveControls;
    const rollTrim = Math.abs(this.roll) < 0.26 ? -this.roll * 0.4 : 0;
    this.roll += (targetRollRate + rollTrim + wingImbalance * 0.83) * dt;
    this.roll = Math.atan2(Math.sin(this.roll), Math.cos(this.roll));

    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const trajectoryAngle = Math.atan2(this.velocity.y, horizontalSpeed);
    const canTrim = Math.abs(this.roll) < radians(68);
    const trimmedLift = this.spec.mass * GRAVITY / Math.max(dynamicPressure * this.spec.wingArea, 1);
    const trimAlpha = canTrim ? clamp((trimmedLift - LIFT_BASE) / LIFT_SLOPE, -LIFT_BASE / LIFT_SLOPE, 0.14) : 0.045;
    const trimError = clamp(trajectoryAngle + trimAlpha - this.pitch, -0.12, 0.12);
    this.pitch += (controls.pitch * 0.54 * effectiveControls + trimError * (controls.pitch === 0 ? 1.25 : 0.35)) * dt;
    this.pitch = clamp(this.pitch, -radians(80), radians(80));

    const bank = clamp(this.roll, -radians(68), radians(68));
    const turnRate = GRAVITY * Math.sin(bank) / Math.max(horizontalSpeed, 12);
    const drift = Math.atan2(-this.velocity.x, -this.velocity.z) - this.yaw;
    const alignment = Math.atan2(Math.sin(drift), Math.cos(drift));
    this.yaw += (turnRate * Math.cos(this.pitch) + controls.yaw * effectiveControls * 0.34 + alignment * 0.35) * dt;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
  }

  private runOnSurface(dt: number, controls: FlightControls, surface: FlightSurface, contact: { height: number; water: boolean }, speed: number) {
    const headingX = -Math.sin(this.yaw);
    const headingZ = -Math.cos(this.yaw);
    const driveForce = this.force.x * headingX + this.force.z * headingZ;
    const rollingResistance = GRAVITY * (contact.water ? 0.045 : 0.024);
    const brakeAcceleration = (contact.water ? 1.7 : 6.0) * this.parts.gear * this.brakePressure;
    const newSpeed = Math.max(0, speed + (driveForce / this.spec.mass - rollingResistance - brakeAcceleration) * dt);
    this.velocity.set(headingX * newSpeed, 0, headingZ * newSpeed);
    this.position.addScaledVector(this.velocity, dt);
    const next = surface(this.position.x, this.position.z);
    this.position.y = next.height + this.spec.gearHeight;
    if (next.water && !this.spec.waterCapable) {
      this.crash();
    } else if (next.height - contact.height > Math.max(0.9, newSpeed * dt * 1.1)) {
      this.damage('gear', 0.35);
      this.damage('airframe', 0.25);
      this.velocity.multiplyScalar(0.4);
      if (this.parts.gear < 0.17) this.crash();
    }
  }

  private get contactClearance() {
    return this.spec.gearHeight * (.35 + .65 * this.gearExtension);
  }

  private updateGear(dt: number, altitudeAboveGround: number) {
    if (!this.spec.retractableGear) return;
    if (this.grounded) {
      this.gearTarget = 1;
      this.positiveClimb = 0;
    } else if (this.velocity.y > .45 && altitudeAboveGround > 20) {
      this.positiveClimb += dt;
      if (this.positiveClimb >= 1) this.gearTarget = 0;
    } else {
      this.positiveClimb = 0;
      if (this.velocity.y < -.35 && altitudeAboveGround <= 80) this.gearTarget = 1;
    }
    const change = this.gearTarget - this.gearExtension;
    this.gearExtension += Math.sign(change) * Math.min(Math.abs(change), dt / 2);
  }

  private touchDown(surface: { height: number; water: boolean }) {
    this.position.y = surface.height + this.contactClearance;
    if (this.gearExtension < .9) { this.crash(); return; }
    const verticalImpact = Math.max(0, -this.velocity.y);
    const excessiveBank = Math.abs(this.roll) > radians(22);
    const noseFirst = this.pitch < -radians(13);
    const safeVerticalImpact = (surface.water ? 3.1 : 4.2) * (0.6 + 0.4 * this.parts.gear);
    const impact = Math.max(0, verticalImpact - safeVerticalImpact) / safeVerticalImpact;
    this.damage('gear', impact * 0.8);
    this.damage('airframe', impact * 0.48);
    if (verticalImpact > 9.2 || this.parts.gear < 0.13 || excessiveBank || noseFirst || (surface.water && !this.spec.waterCapable)) {
      this.crash();
      return;
    }
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.velocity.set(-Math.sin(this.yaw) * speed, 0, -Math.cos(this.yaw) * speed);
    this.grounded = true;
    this.stalled = false;
    this.loadFactor = 1;
  }

  private applyStructuralLoad(dt: number, speed: number) {
    const speedRatio = speed / this.speedLimit;
    const loadLimit = this.spec.loadLimit * (this.reinforced ? 2.4 : 1);
    const loadRatio = Math.abs(this.loadFactor) / loadLimit;
    const stress = Math.max(0, speedRatio - 1) + Math.max(0, loadRatio - 1);
    if (stress === 0) return;
    const wear = stress * dt * (this.reinforced ? 0.12 : 0.36);
    this.damage('airframe', wear);
    this.damage('leftWing', wear * 0.8);
    this.damage('rightWing', wear * 0.8);
    this.damage('cockpit', wear * 0.34);
    if (this.parts.airframe < 0.08) this.crash();
  }

  crash() {
    this.crashed = true;
    this.grounded = true;
    this.stalled = false;
    this.velocity.set(0, 0, 0);
    this.throttle = 0;
    this.brakePressure = 0;
    this.damage('airframe', 0.92);
    this.damage('engine', 0.75);
    this.damage('gear', 0.88);
    this.damage('cockpit', 0.76);
  }
}
