import {
  Group,
  Line3,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Scene,
} from 'three';
import { makeAircraftVisual } from './models';

export type TrainingProjectile = 'round' | 'rocket';

const rangeCenter = new Vector3(1800, 230, 260);
const nose = new Vector3(0, 0, -1);
const wing = new Vector3(1, 0, 0);
const tracerAxis = new Vector3(0, 0, 1);
const flightPath = {
  round: { speed: 335, duration: 2.8, bend: 0, length: 4.5, width: 0.22, color: 0xffe7a4 },
  rocket: { speed: 185, duration: 4.2, bend: 20, length: 6.5, width: 0.55, color: 0xff863b },
};

type Projectile = {
  kind: TrainingProjectile;
  mesh: Mesh;
  origin: Vector3;
  forward: Vector3;
  sideways: Vector3;
  age: number;
};

export class TrainingRange {
  readonly targetPosition = new Vector3();
  shots = 0;
  hits = 0;
  private readonly root = new Group();
  private readonly target = makeAircraftVisual('tern');
  private readonly marker = new Mesh(
    new TorusGeometry(12, 0.28, 8, 48),
    new MeshBasicMaterial({ color: 0x7be6ff, transparent: true, opacity: 0.85, toneMapped: false }),
  );
  private readonly projectileGeometry = new SphereGeometry(1, 10, 6);
  private readonly projectileMaterials = {
    round: new MeshBasicMaterial({ color: flightPath.round.color, toneMapped: false }),
    rocket: new MeshBasicMaterial({ color: flightPath.rocket.color, toneMapped: false }),
  };
  private readonly projectiles: Projectile[] = [];
  private readonly courseOffset = new Vector3();
  private readonly nearestPoint = new Vector3();
  private readonly segment = new Line3();
  private time = 0;
  private resetAt = 0;

  constructor(scene: Scene) {
    this.marker.rotation.x = Math.PI / 2;
    this.target.group.add(this.marker);
    this.root.add(this.target.group);
    scene.add(this.root);
    this.placeTarget();
  }

  fire(kind: TrainingProjectile, origin: Vector3, rotation: Quaternion) {
    if (this.projectiles.length >= 80) return false;

    const profile = flightPath[kind];
    const mesh = new Mesh(this.projectileGeometry, this.projectileMaterials[kind]);
    const forward = nose.clone().applyQuaternion(rotation);
    const sideways = wing.clone().applyQuaternion(rotation);
    const firePoint = origin.clone().addScaledVector(forward, 4);
    const relativeToRange = this.courseOffset.copy(rangeCenter).sub(firePoint);
    const onCourse = relativeToRange.lengthSq() < 720 ** 2 && relativeToRange.dot(forward) > 40;
    const bendSide = Math.sign(relativeToRange.dot(sideways));
    sideways.multiplyScalar(onCourse ? bendSide : 0);
    mesh.scale.set(profile.width, profile.width, profile.length);
    mesh.position.copy(firePoint);
    mesh.quaternion.copy(rotation);
    this.root.add(mesh);
    this.projectiles.push({ kind, mesh, origin: firePoint, forward, sideways, age: 0 });
    this.shots++;
    return true;
  }

  step(dt: number) {
    this.time += dt;
    this.placeTarget();

    for (let index = this.projectiles.length - 1; index >= 0; index--) {
      const projectile = this.projectiles[index];
      const profile = flightPath[projectile.kind];
      projectile.age += dt;
      const { mesh, age } = projectile;
      const curve = Math.max(0, Math.min(1, (age - 0.18) / 1.1));
      const offset = profile.bend * curve * curve * (3 - 2 * curve);

      this.segment.start.copy(mesh.position);
      mesh.position.copy(projectile.origin)
        .addScaledVector(projectile.forward, profile.speed * age)
        .addScaledVector(projectile.sideways, offset);
      this.segment.end.copy(mesh.position);
      this.courseOffset.subVectors(this.segment.end, this.segment.start);
      if (this.courseOffset.lengthSq() > 0) {
        mesh.quaternion.setFromUnitVectors(tracerAxis, this.courseOffset.normalize());
      }

      const activeTarget = this.target.group.visible;
      const hit = activeTarget && this.segment.closestPointToPoint(this.targetPosition, true, this.nearestPoint)
        .distanceToSquared(this.targetPosition) < 11 ** 2;
      if (hit) {
        this.hits++;
        this.resetAt = this.time + 1.4;
        this.target.group.visible = false;
      }

      if (hit || age >= profile.duration) {
        this.root.remove(mesh);
        this.projectiles.splice(index, 1);
      }
    }
  }

  reset() {
    for (const projectile of this.projectiles) this.root.remove(projectile.mesh);
    this.projectiles.length = 0;
    this.time = 0;
    this.resetAt = 0;
    this.shots = 0;
    this.hits = 0;
    this.placeTarget();
  }

  private placeTarget() {
    const angle = this.time * 0.20;
    this.targetPosition.copy(rangeCenter).add(this.courseOffset.set(
      Math.cos(angle) * 146,
      Math.sin(angle * 2) * 14,
      Math.sin(angle) * 196,
    ));
    const group = this.target.group;
    group.position.copy(this.targetPosition);
    group.rotation.order = 'YXZ';
    group.rotation.y = Math.atan2(146 * Math.sin(angle), -196 * Math.cos(angle));
    group.rotation.z = 0.22;
    group.visible = this.time >= this.resetAt;
    this.target.animate(28, 0.65, this.time);
  }
}
