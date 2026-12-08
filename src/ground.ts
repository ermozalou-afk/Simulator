import { Vector3 } from 'three';

export interface GroundWorld {
  sample(x: number, z: number): { height: number; water: boolean; floor?: number };
  blocks(x: number, z: number, radius: number): boolean;
}

export interface PersonControls {
  forward: number;
  side: number;
  sprint: boolean;
  vertical: number;
  heading: number;
}

export interface SurfaceControls {
  forward: number;
  side: number;
  brake: boolean;
}

export type BodyPart = 'head' | 'torso' | 'legs' | 'arms';
export type SurfacePart = 'engine' | 'steering' | 'frame' | 'window';
export type SurfaceKind = 'car' | 'boat';

const gravity = 9.81;
const stepHeight = 0.42;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function approach(current: number, target: number, amount: number) {
  return current + clamp(target - current, -amount, amount);
}

function horizontalSweep(
  position: Vector3,
  dx: number,
  dz: number,
  passable: (x: number, z: number, previousX: number, previousZ: number) => boolean,
) {
  let blocked = false;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.4));
  const stepX = dx / steps;
  const stepZ = dz / steps;

  for (let index = 0; index < steps; index++) {
    const x = position.x + stepX;
    const z = position.z + stepZ;
    if (passable(x, z, position.x, position.z)) {
      position.x = x;
      position.z = z;
      continue;
    }

    blocked = true;
    if (stepX !== 0 && passable(x, position.z, position.x, position.z)) position.x = x;
    if (stepZ !== 0 && passable(position.x, z, position.x, position.z)) position.z = z;
  }

  return blocked;
}

export class Person {
  readonly position: Vector3;
  readonly previousPosition: Vector3;
  readonly wounds: Record<BodyPart, number> = { head: 1, torso: 1, legs: 1, arms: 1 };
  yaw = 0;
  previousYaw = 0;
  speed = 0;
  health = 1;
  swimming = false;
  stature = 1.78;
  get verticalSpeed() { return this.velocity.y; }
  invincible = false;
  private readonly velocity = new Vector3();
  private onGround = false;

  constructor(position: Vector3) {
    this.position = position.clone();
    this.previousPosition = position.clone();
  }

  heal() {
    this.health = 1;
    for (const part of Object.keys(this.wounds) as BodyPart[]) {
      this.wounds[part] = 1;
    }
  }

  hurt(amount: number, part: BodyPart = 'torso') {
    if (this.invincible || !Number.isFinite(amount) || amount <= 0) return;
    this.wounds[part] = Math.max(0, this.wounds[part] - amount);
    this.health = Math.max(0, this.health - amount);
  }

  teleport(position: Vector3, yaw = this.yaw) {
    this.yaw = this.previousYaw = yaw;
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.velocity.set(0, 0, 0);
    this.onGround = false;
    this.swimming = false;
    this.speed = 0;
  }

  step(dt: number, controls: PersonControls, world: GroundWorld) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.previousPosition.copy(this.position);
    this.previousYaw = this.yaw;
    if (this.health === 0) {
      this.speed = 0;
      return;
    }

    const start = world.sample(this.position.x, this.position.z);
    this.swimming = start.water && this.position.y <= start.height + 0.02;
    const horizontalInput = Math.hypot(controls.side, controls.forward);
    const verticalInput = this.swimming ? clamp(controls.vertical, -1, 1) : 0;
    const inputScale = Math.max(1, Math.hypot(horizontalInput, verticalInput));
    const forward = controls.forward / inputScale;
    const side = controls.side / inputScale;
    const cosine = Math.cos(controls.heading);
    const sine = Math.sin(controls.heading);
    const limbCondition = this.swimming ? this.wounds.arms : this.wounds.legs;
    const pace = (this.swimming ? 2.8 : controls.sprint ? 5.7 : 2.35) * (0.48 + limbCondition * 0.52);
    const targetX = (side * cosine - forward * sine) * pace;
    const targetZ = (-forward * cosine - side * sine) * pace;
    const response = this.swimming ? 10 : 24;
    this.velocity.x = approach(this.velocity.x, targetX, response * dt);
    this.velocity.z = approach(this.velocity.z, targetZ, response * dt);

    const dx = this.velocity.x * dt;
    const dz = this.velocity.z * dt;
    const nearWaterSurface = this.swimming && this.position.y >= start.height - 1.15;
    horizontalSweep(this.position, dx, dz, (x, z) => {
      if (world.blocks(x, z, .34 * this.stature / 1.78)) return false;
      const surface = world.sample(x, z);
      const stepLimit = nearWaterSurface ? start.height + stepHeight : this.position.y + stepHeight;
      return surface.water || surface.height <= stepLimit;
    });

    if (horizontalInput > 0.025) {
      const desiredYaw = Math.atan2(-targetX, -targetZ);
      const difference = desiredYaw - this.yaw;
      this.yaw += Math.atan2(Math.sin(difference), Math.cos(difference)) * Math.min(1, dt * 13);
    }

    const surface = world.sample(this.position.x, this.position.z);
    if (surface.water && this.position.y <= surface.height + 0.02) {
      if (!this.swimming && this.velocity.y < 0) this.applyImpact(-this.velocity.y, true);
      this.swimming = true;
      this.onGround = false;
      this.velocity.y = approach(this.velocity.y, verticalInput * 2.15 / inputScale, 14 * dt);
      const upperLimit = surface.height - 0.9;
      const lowerLimit = Math.min(upperLimit, (surface.floor ?? surface.height - 18) + 0.12);
      const nextY = this.position.y + this.velocity.y * dt;
      this.position.y = clamp(nextY, lowerLimit, upperLimit);
      if (this.position.y !== nextY) this.velocity.y = 0;
    } else {
      const keepGroundContact = this.onGround && this.position.y - surface.height <= stepHeight;
      this.swimming = false;
      this.velocity.y -= gravity * dt;
      const nextY = this.position.y + this.velocity.y * dt;
      const reachedShore = nearWaterSurface && !surface.water;
      if (nextY <= surface.height || reachedShore || (!surface.water && keepGroundContact)) {
        this.applyImpact(-this.velocity.y, surface.water);
        this.onGround = !surface.water;
        this.swimming = surface.water;
        this.position.y = surface.water ? surface.height - 0.9 : surface.height;
        this.velocity.y = 0;
      } else {
        this.onGround = false;
        this.position.y = nextY;
      }
    }

    this.speed = Math.hypot(
      (this.position.x - this.previousPosition.x) / dt,
      (this.position.z - this.previousPosition.z) / dt,
      this.velocity.y,
    );
  }

  private applyImpact(speed: number, water: boolean) {
    const safeSpeed = water ? 9 : 6;
    const fatalSpeed = water ? 26 : 20;
    if (speed > safeSpeed) {
      const severity = clamp((speed - safeSpeed) / (fatalSpeed - safeSpeed), 0, 1);
      this.hurt(severity ** 1.65, water ? 'torso' : 'legs');
    }
  }
}

const surfacePerformance = {
  car: { topSpeed: 43, reverseSpeed: 8, drive: 8.5, coast: 1.4, brake: 15, steer: 1.45, footprintRadius: 1.04 },
  boat: { topSpeed: 21, reverseSpeed: 4, drive: 4.2, coast: 0.85, brake: 5.8, steer: 0.95, footprintRadius: 1.45 },
};

export class SurfaceVehicle {
  readonly kind: SurfaceKind;
  readonly position: Vector3;
  readonly previousPosition: Vector3;
  readonly parts: Record<SurfacePart, number> = { engine: 1, steering: 1, frame: 1, window: 1 };
  readonly footprintRadius: number;
  yaw: number;
  previousYaw: number;
  fuel: 'conventional' | 'experimental' = 'conventional';
  upgradedEngine = false;
  reinforced = false;
  private signedSpeed = 0;

  constructor(kind: SurfaceKind, position: Vector3, heading = 0) {
    this.kind = kind;
    this.position = position.clone();
    this.previousPosition = position.clone();
    this.yaw = heading;
    this.previousYaw = heading;
    this.footprintRadius = surfacePerformance[kind].footprintRadius;
  }

  get speed() {
    return Math.abs(this.signedSpeed);
  }

  get condition() {
    return (this.parts.engine + this.parts.steering + this.parts.frame + this.parts.window) / 4;
  }

  repair() {
    for (const part of Object.keys(this.parts) as SurfacePart[]) this.parts[part] = 1;
  }

  reset(position: Vector3, heading = this.yaw) {
    this.position.copy(position);
    this.previousPosition.copy(position);
    this.yaw = heading;
    this.previousYaw = heading;
    this.signedSpeed = 0;
  }

  step(dt: number, controls: SurfaceControls, world: GroundWorld) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.previousPosition.copy(this.position);
    this.previousYaw = this.yaw;
    const profile = surfacePerformance[this.kind];
    const onWater = this.kind === 'boat';
    const currentSurface = world.sample(this.position.x, this.position.z);
    if (currentSurface.water !== onWater) {
      this.signedSpeed = 0;
      return;
    }

    const experimental = this.upgradedEngine && this.fuel === 'experimental';
    const power = this.parts.engine * (this.parts.frame > 0 ? 1 : 0);
    const topSpeed = profile.topSpeed * (experimental ? 2.8 : 1) * Math.sqrt(power);
    const input = clamp(controls.forward, -1, 1);
    const requestedSpeed = input >= 0 ? input * topSpeed : input * profile.reverseSpeed * power;
    const reversing = input !== 0 && Math.sign(input) !== Math.sign(this.signedSpeed) && this.speed > 0;
    const decelerating = controls.brake || reversing;
    const acceleration = decelerating ? profile.brake : input === 0 ? profile.coast : profile.drive * (experimental ? 1.65 : 1);
    this.signedSpeed = approach(this.signedSpeed, decelerating ? 0 : requestedSpeed, acceleration * dt);

    const steering = clamp(controls.side, -1, 1) * this.parts.steering;
    const steerResponse = Math.min(1, this.speed / (onWater ? 5 : 2)) / (1 + this.speed / (onWater ? 35 : 22));
    this.yaw -= steering * profile.steer * steerResponse * Math.sign(this.signedSpeed) * dt;

    const distance = this.signedSpeed * dt;
    const dx = -Math.sin(this.yaw) * distance;
    const dz = -Math.cos(this.yaw) * distance;
    const blocked = horizontalSweep(this.position, dx, dz, (x, z, previousX, previousZ) => {
      if (world.blocks(x, z, this.footprintRadius)) return false;
      const nextSurface = world.sample(x, z);
      return nextSurface.water === onWater && (onWater || Math.abs(nextSurface.height - world.sample(previousX, previousZ).height) < 0.52);
    });

    if (blocked) {
      const intendedDistance = Math.abs(distance);
      const actualDistance = Math.hypot(this.position.x - this.previousPosition.x, this.position.z - this.previousPosition.z);
      const lostSpeed = this.speed * clamp(1 - actualDistance / Math.max(0.001, intendedDistance), 0, 1);
      if (lostSpeed > 3) {
        this.parts.frame = Math.max(0, this.parts.frame - lostSpeed / 65);
        this.parts.window = Math.max(0, this.parts.window - lostSpeed / 42);
        this.parts.steering = Math.max(0, this.parts.steering - lostSpeed / 105);
      }
      this.signedSpeed = Math.sign(this.signedSpeed) * Math.max(0, this.speed - lostSpeed);
    }

    const safeSpeed = profile.topSpeed * (this.reinforced ? 2.6 : 1.12);
    if (this.speed > safeSpeed) {
      const load = (this.speed / safeSpeed - 1) ** 2 * dt;
      this.parts.frame = Math.max(0, this.parts.frame - load * 0.88);
      this.parts.steering = Math.max(0, this.parts.steering - load * 0.34);
    }

    this.position.y = world.sample(this.position.x, this.position.z).height;
  }
}
