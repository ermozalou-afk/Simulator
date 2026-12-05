import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, ConeGeometry, DynamicDrawUsage, DoubleSide, Group,
  InstancedBufferAttribute, InstancedMesh, MathUtils, Mesh, MeshBasicMaterial, Object3D,
  PlaneGeometry, Quaternion, Scene, ShaderMaterial, Vector3,
} from 'three';

type ParticleKind = 'smoke' | 'spray' | 'wake';
type Particle = {
  kind: ParticleKind;
  age: number;
  life: number;
  start: number;
  position: Vector3;
  velocity: Vector3;
};
type TrailPoint = { position: Vector3; age: number };

const MAX_PARTICLES = 384;
const MAX_TRAIL_POINTS = 78;
const warm = new Color('#ffc076');
const hot = new Color('#669cf5');
const forward = new Vector3(0, 0, -1);

const particlesVertex = `
  attribute float opacity;
  varying float opacityScale;
  varying vec2 spriteUv;
  void main() {
    opacityScale = opacity;
    spriteUv = uv;
    #ifdef USE_INSTANCING
      vec4 center = modelViewMatrix * instanceMatrix[3];
      center.xy += position.xy * vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
      gl_Position = projectionMatrix * center;
    #else
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
    #endif
  }
`;
const particlesFragment = `
  uniform vec3 tint;
  varying vec2 spriteUv;
  varying float opacityScale;
  void main() {
    vec2 p = (spriteUv - .5) * 2.0;
    float radius = length(p) + sin(p.x * 17.0) * cos(p.y * 13.0) * .095;
    float alpha = (1.0 - smoothstep(.08,1.0,radius)) * opacityScale;
    gl_FragColor = vec4(tint, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

class ParticlePool {
  readonly mesh: InstancedMesh;
  readonly opacity = new InstancedBufferAttribute(new Float32Array(MAX_PARTICLES), 1).setUsage(DynamicDrawUsage);
  private readonly dummy = new Object3D();

  constructor(kind: ParticleKind, geometry: PlaneGeometry, brightness: number) {
    geometry.setAttribute('opacity', this.opacity);
    const shader = new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { tint: { value: new Color(brightness) } },
      vertexShader: kind !== 'wake' ? particlesVertex : particlesVertex.replace(
        'center.xy += position.xy * vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));\n      gl_Position = projectionMatrix * center;',
        'gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0);'),
      fragmentShader: particlesFragment,
    });
    this.mesh = new InstancedMesh(geometry, shader, MAX_PARTICLES);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = 8;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    if (kind === 'wake') this.dummy.rotation.x = -Math.PI / 2;
  }

  update(particles: Particle[], kind: ParticleKind) {
    let count = 0;
    for (const particle of particles) {
      if (particle.kind !== kind || particle.age >= particle.life) continue;
      const life = particle.age / particle.life;
      const size = particle.start * (1 + life * (kind === 'spray' ? .9 : 2.8));
      this.dummy.position.copy(particle.position);
      this.dummy.scale.set(size * (kind === 'wake' ? 2.1 : 1), size, 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(count, this.dummy.matrix);
      this.opacity.setX(count, (1 - life) * (kind === 'smoke' ? .29 : .44));
      count++;
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.opacity.needsUpdate = true;
    }
  }
}

class Trail {
  readonly mesh: Mesh;
  private readonly points: TrailPoint[] = Array.from({ length: MAX_TRAIL_POINTS }, () => ({ position: new Vector3(), age: 0 }));
  private readonly positions = new BufferAttribute(new Float32Array(MAX_TRAIL_POINTS * 6), 3).setUsage(DynamicDrawUsage);
  private readonly opacity = new BufferAttribute(new Float32Array(MAX_TRAIL_POINTS * 2), 1).setUsage(DynamicDrawUsage);
  private readonly tangent = new Vector3();
  private readonly view = new Vector3();
  private readonly across = new Vector3();
  private start = 0;
  private count = 0;

  constructor(tint: number) {
    const geometry = new BufferGeometry();
    const indices = [];
    for (let i = 0; i < MAX_TRAIL_POINTS - 1; i++) {
      const index = i * 2;
      indices.push(index, index + 1, index + 2, index + 2, index + 1, index + 3);
    }
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('opacity', this.opacity);
    const uvs = new Float32Array(MAX_TRAIL_POINTS * 4);
    for (let i = 0; i < MAX_TRAIL_POINTS; i++) uvs.set([0, i / MAX_TRAIL_POINTS, 1, i / MAX_TRAIL_POINTS], i * 4);
    geometry.setAttribute('uv',new BufferAttribute(uvs,2));
    geometry.setIndex(indices);
    const material = new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { tint: { value: new Color(tint) } },
      vertexShader: `
        attribute float opacity;
        varying float opacityScale;
        varying vec2 ribbonUv;
        void main() {
          ribbonUv = uv;
          opacityScale = opacity;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }`,
      fragmentShader: `
        uniform vec3 tint;
        varying float opacityScale;
        varying vec2 ribbonUv;
        void main() {
          float opacity = (1.0 - smoothstep(.05,.5,abs(ribbonUv.x-.5))) * opacityScale;
          gl_FragColor = vec4(tint,opacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  emit(position: Vector3) {
    if (this.count === MAX_TRAIL_POINTS) {
      this.start = (this.start + 1) % MAX_TRAIL_POINTS;
      this.count--;
    }
    const point = this.points[(this.start + this.count++) % MAX_TRAIL_POINTS];
    point.position.copy(position);
    point.age = 0;
  }

  tick(dt: number, lifetime: number, camera: Vector3, width: number, horizontal = false) {
    while (this.count && this.points[this.start].age >= lifetime) {
      this.start = (this.start + 1) % MAX_TRAIL_POINTS;
      this.count--;
    }
    for (let i = 0; i < this.count; i++) {
      const point = this.points[(this.start + i) % MAX_TRAIL_POINTS];
      const other = this.points[(this.start + Math.max(0, i - 1)) % MAX_TRAIL_POINTS];
      const next = this.points[(this.start + Math.min(this.count - 1, i + 1)) % MAX_TRAIL_POINTS];
      point.age += dt;
      this.tangent.subVectors(next.position, other.position).normalize();
      if (horizontal) this.view.set(0,1,0);
      else this.view.subVectors(camera, point.position).normalize();
      this.across.crossVectors(this.tangent, this.view).normalize();
      const scale = width * (1 + point.age * .43);
      for (let side = 0; side < 2; side++) {
        const vertex = i * 2 + side;
        const signed = side ? scale : -scale;
        this.positions.setXYZ(vertex, point.position.x + this.across.x * signed,
          point.position.y + this.across.y * signed, point.position.z + this.across.z * signed);
        this.opacity.setX(vertex, Math.max(0, 1 - point.age / lifetime) * (horizontal ? .35 : .65));
      }
    }
    this.positions.needsUpdate = this.opacity.needsUpdate = true;
    this.mesh.visible = this.count > 1;
    this.mesh.geometry.setDrawRange(0, Math.max(0, (this.count - 1) * 6));
  }

  clear() {
    this.start = this.count = 0;
    this.mesh.visible = false;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}

type Activity = {
  position: Vector3;
  rotation: Quaternion;
  speed: number;
  waterHeight?: number;
  airborne: boolean;
  g: number;
  span: number;
  throttle: number;
  exhausts: readonly Vector3[];
};

export class FlightEffects {
  private readonly pools = {
    smoke: new ParticlePool('smoke', new PlaneGeometry(1,1), 0xd4d8d0),
    spray: new ParticlePool('spray', new PlaneGeometry(1,1), 0xe9fafa),
    wake: new ParticlePool('wake', new PlaneGeometry(1,1), 0xcbeee8),
  };
  private readonly particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
    kind: 'smoke', age: 1, life: 0, start: 0, position: new Vector3(), velocity: new Vector3(),
  }));
  private readonly trails = [new Trail(0xecf5f8), new Trail(0xecf5f8)] as const;
  private readonly wake = new Trail(0xd0f7ee);
  private readonly exhaust = new Group();
  private readonly exhaustColor = new MeshBasicMaterial({ color: hot, transparent: true, opacity: .58, blending: AdditiveBlending, depthWrite: false });
  private readonly cones = [0,1].map(() => {
    const geometry = new ConeGeometry(.5, 1, 16, 1, true).rotateX(Math.PI / 2).translate(0,0,.5);
    const cone = new Mesh(geometry, this.exhaustColor);
    this.exhaust.add(cone);
    return cone;
  });
  private readonly location = new Vector3();
  private readonly velocity = new Vector3();
  private index = 0;
  private emitTime = 0;
  private sprayTime = 0;
  private density = 1;

  constructor(scene: Scene) {
    scene.add(...Object.values(this.pools).map(pool => pool.mesh), ...this.trails.map(trail => trail.mesh),
      this.wake.mesh, this.exhaust);
    this.exhaust.visible = false;
  }

  setDetail(detail: number) {
    this.density = [.40, .72, 1][Math.min(2, detail)];
  }

  private particle(kind: ParticleKind, origin: Vector3, velocity: Vector3, life: number, scale: number) {
    const particle = this.particles[this.index++ % MAX_PARTICLES];
    particle.kind = kind;
    particle.life = life;
    particle.age = 0;
    particle.start = scale;
    particle.position.copy(origin);
    particle.velocity.copy(velocity);
  }

  touchdown(position: Vector3, gearHeight: number) {
    for (let i = 0; i < Math.ceil(12 * this.density); i++) {
      const theta = i * 2.4;
      this.location.copy(position).add(this.velocity.set(Math.cos(theta) * 1.4, .14 - gearHeight, Math.sin(theta) * 1.4));
      this.velocity.set(Math.cos(theta) * 2.1, .6 + (i % 3) * .13, Math.sin(theta) * 2.1);
      this.particle('smoke', this.location, this.velocity, .9 + (i % 4) * .16, .64);
    }
  }

  update(dt: number, activity: Activity | undefined, camera: Vector3) {
    this.emitTime -= dt;
    this.sprayTime -= dt;
    const vapor = !!activity?.airborne && (Math.abs(activity.g) > 3.2 || activity.position.y > 2600);
    if (activity && vapor && this.emitTime <= 0) {
      this.emitTime = .07 / this.density;
      this.trails.forEach((trail, index) => {
        this.location.set(activity.span * (index ? .49 : -.49), 0, 0).applyQuaternion(activity.rotation).add(activity.position);
        trail.emit(this.location);
      });
    }
    if (activity?.waterHeight !== undefined && activity.speed > 2.6 && this.sprayTime <= 0) {
      this.sprayTime = .065 / this.density;
      this.location.copy(activity.position).addScaledVector(this.velocity.copy(forward).applyQuaternion(activity.rotation), -2.6);
      this.location.y = activity.waterHeight + .075;
      this.wake.emit(this.location);
      this.velocity.multiplyScalar(-.5).y = 0;
      this.particle('wake', this.location, this.velocity, 2.2, .8 + Math.min(1.7, activity.speed * .09));
      for (const side of [-1, 1]) {
        this.velocity.set(2.4 * side, 1.9, 2.1).applyQuaternion(activity.rotation);
        this.particle('spray', this.location, this.velocity, .7, .68);
      }
    }
    for (const particle of this.particles) {
      if (particle.age >= particle.life) continue;
      particle.age += dt;
      particle.position.addScaledVector(particle.velocity, dt);
      if (particle.kind === 'spray') particle.velocity.y -= dt * 5.2;
    }
    for (const kind of Object.keys(this.pools) as ParticleKind[]) this.pools[kind].update(this.particles, kind);
    this.trails.forEach(trail => trail.tick(dt, 5.3, camera, .14));
    this.wake.tick(dt, 4.7, camera, .46, true);
    this.updateExhaust(activity);
  }

  private updateExhaust(activity: Activity | undefined) {
    if (!activity || !activity.exhausts.length || activity.throttle < .72) {
      this.exhaust.visible = false;
      return;
    }
    this.exhaust.visible = true;
    this.exhaust.position.copy(activity.position);
    this.exhaust.quaternion.copy(activity.rotation);
    const heat = MathUtils.smoothstep(activity.throttle, .72, 1);
    this.exhaustColor.color.copy(hot).lerp(warm, heat * .6).multiplyScalar(1 + heat * 1.7);
    this.exhaustColor.opacity = heat * .62;
    this.cones.forEach((cone, index) => {
      const nozzle = activity.exhausts[index];
      cone.visible = !!nozzle;
      if (nozzle) cone.position.copy(nozzle);
      cone.scale.set(.5 + .52 * heat, .5 + .52 * heat, .35 + 3.3 * heat);
    });
  }

  clear() {
    for (const particle of this.particles) particle.age = particle.life;
    for (const pool of Object.values(this.pools)) {
      pool.mesh.count = 0;
      pool.mesh.visible = false;
    }
    this.trails.forEach(trail => trail.clear());
    this.wake.clear();
    this.exhaust.visible = false;
    this.emitTime = this.sprayTime = 0;
  }
}
