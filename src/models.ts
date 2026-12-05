import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture, CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial, MeshPhysicalMaterial,
  PlaneGeometry,
  SphereGeometry,
  SRGBColorSpace, ShaderMaterial, MathUtils,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { aircraftSpecs, type AircraftId, type AircraftSpec } from './flight';
import type { TextureLibrary } from './textures';

type Profile = {
  width: number;
  paint: number;
  accent: number;
  wingHeight: number;
  sweep: number;
  engines: 'nose' | 'twin' | 'four' | 'jet' | 'singleJet';
  floats?: boolean;
  twinTail?: boolean;
  fighter?: boolean;
};

const profiles: Record<AircraftId, Profile> = {
  alder: { width: .66, paint: 0xe9e9dc, accent: 0xd78132, wingHeight: .82, sweep: 0, engines: 'nose' },
  meridian: { width: .68, paint: 0xe5eaf0, accent: 0x365985, wingHeight: -.24, sweep: .12, engines: 'nose' },
  strait: { width: .80, paint: 0xe6eee9, accent: 0x259e97, wingHeight: .91, sweep: .07, engines: 'twin', floats: true },
  summit: { width: .77, paint: 0xe2dfd7, accent: 0x76513e, wingHeight: -.49, sweep: .11, engines: 'nose' },
  vela: { width: .89, paint: 0xe6e1d8, accent: 0x514b78, wingHeight: -.46, sweep: .42, engines: 'jet' },
  tern: { width: .57, paint: 0xb9c2c8, accent: 0xc47637, wingHeight: -.21, sweep: .22, engines: 'singleJet', fighter: true },
  kestrel: { width: .79, paint: 0x81909b, accent: 0xd1d4d1, wingHeight: -.19, sweep: .65, engines: 'singleJet', fighter: true, twinTail: true },
  peregrine: { width: 1.02, paint: 0x647682, accent: 0xa2abb1, wingHeight: -.17, sweep: .65, engines: 'jet', fighter: true, twinTail: true },
  osprey: { width: 1.05, paint: 0x9d987f, accent: 0x6a6e5d, wingHeight: .93, sweep: .03, engines: 'twin', twinTail: true },
  atlas: { width: 1.42, paint: 0x818e95, accent: 0x536673, wingHeight: 1.16, sweep: .10, engines: 'four' },
};

const sphereGeometry = new SphereGeometry(1, 16, 10);
const boxGeometry = new BoxGeometry(1, 1, 1);
const up = new Vector3(0, 1, 0);

function material(color: number, metalness = .08, roughness = .56) {
  return new MeshStandardMaterial({ color, metalness, roughness });
}

const blackRubber = material(0x22262b, .03, .86);
const bareMetal = material(0x8c98a4, .45, .40);
const darkSteel = material(0x354152, .36, .51);
const propMaterial = material(0x222a32, .25, .48);
let textures: TextureLibrary | undefined;
const glassMaterial = new MeshPhysicalMaterial({
  color: 0x769db4, metalness: .16, roughness: .16, transparent: true, opacity: .57, side: DoubleSide,
  clearcoat: .91, clearcoatRoughness: .11, envMapIntensity: 1.35,
  depthWrite: false,
});
const darkWindow = material(0x284959, .27, .23);
const navRed = new MeshStandardMaterial({ color: 0xc3262e, emissive: 0x8a1117, emissiveIntensity: .72 });
const navGreen = new MeshStandardMaterial({ color: 0x55d691, emissive: 0x277455, emissiveIntensity: .74 });
const navWhite = new MeshStandardMaterial({ color: 0xdde8ec, emissive: 0x95b2cc, emissiveIntensity: .4 });

export function configureModelTextures(library: TextureLibrary) {
  textures = library;
  library.apply(blackRubber, 'rubber', .87);
  library.apply(bareMetal, 'aluminum', .51);
  library.apply(darkSteel, 'aluminum', .22);
}

function addMesh(parent: Object3D, geometry: BufferGeometry, surface: Material, x = 0, y = 0, z = 0) {
  const mesh = new Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function ellipsoid(parent: Object3D, surface: Material, position: [number, number, number], size: [number, number, number]) {
  const mesh = addMesh(parent, sphereGeometry, surface, ...position);
  mesh.scale.set(...size);
  return mesh;
}

function box(parent: Object3D, surface: Material, position: [number, number, number], size: [number, number, number]) {
  const mesh = addMesh(parent, boxGeometry, surface, ...position);
  mesh.scale.set(...size);
  return mesh;
}

function addComponent(parent: Object3D, name: string) {
  const component = new Group();
  component.name = name;
  parent.add(component);
  return component;
}

function strut(parent: Object3D, surface: Material, start: Vector3, end: Vector3, radius: number, endRadius = radius) {
  const vector = end.clone().sub(start);
  const mid = start.clone().addScaledVector(vector, .5);
  const mesh = addMesh(parent, new CylinderGeometry(endRadius, radius, vector.length(), 8), surface, mid.x, mid.y, mid.z);
  mesh.quaternion.setFromUnitVectors(up, vector.normalize());
  return mesh;
}

type Ring = [z: number, radiusX: number, radiusY: number, y?: number];

function loft(rings: Ring[], segments = 22, capped = true) {
  const vertices: number[] = [];
  const triangles: number[] = [];
  const uvs: number[] = [];
  const stride = segments + 1;
  for (const [z, rx, ry, center = 0] of rings) {
    for (let angle = 0; angle <= segments; angle++) {
      const t = angle * Math.PI * 2 / segments;
      vertices.push(Math.cos(t) * rx, center + Math.sin(t) * ry, z);
      uvs.push(angle / segments, (z - rings[0][0]) * .31);
    }
  }
  for (let row = 0; row < rings.length - 1; row++) {
    for (let angle = 0; angle < segments; angle++) {
      const current = row * stride + angle;
      const next = current + 1;
      triangles.push(current, next, current + stride, next, next + stride, current + stride);
    }
  }
  if (capped) {
    const first = rings[0];
    const last = rings[rings.length - 1];
    const frontCenter = vertices.length / 3;
    const rearCenter = frontCenter + 1;
    const rearRing = (rings.length - 1) * stride;
    vertices.push(0, first[3] ?? 0, first[0], 0, last[3] ?? 0, last[0]);
    uvs.push(.5, 0, .5, (last[0] - first[0]) * .31);
    for (let angle = 0; angle < segments; angle++) {
      const next = angle + 1;
      triangles.push(frontCenter, next, angle, rearCenter, rearRing + angle, rearRing + next);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');
  const normal = new Vector3();
  for (let row = 0; row < rings.length; row++) {
    const first = row * stride, last = first + segments;
    normal.set(normals.getX(first) + normals.getX(last), normals.getY(first) + normals.getY(last),
      normals.getZ(first) + normals.getZ(last)).normalize();
    normals.setXYZ(first, normal.x, normal.y, normal.z);
    normals.setXYZ(last, normal.x, normal.y, normal.z);
  }
  return geometry;
}

type AirfoilStation = [span: number, height: number, lead: number, chord: number, thickness: number];

function airfoil(stations: AirfoilStation[], side: number) {
  const vertices: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const samples = 14;
  for (const [span, height, lead, chord, thickness] of stations) {
    for (let angle = 0; angle < samples; angle++) {
      const t = angle * Math.PI * 2 / samples;
      const fraction = (1 - Math.cos(t)) * .5;
      const camber = Math.sin(fraction * Math.PI) * thickness * .17;
      const curve = Math.sin(t) * thickness * (1.19 - fraction * .48);
      vertices.push(span * side, height + camber + curve, lead + fraction * chord);
      uvs.push(span * .38, (lead + fraction * chord) * .4);
    }
  }
  for (let row = 0; row < stations.length - 1; row++) {
    for (let angle = 0; angle < samples; angle++) {
      const first = row * samples + angle;
      const second = row * samples + (angle + 1) % samples;
      const third = first + samples;
      const fourth = second + samples;
      if (side > 0) indices.push(first, second, third, second, fourth, third);
      else indices.push(first, third, second, second, third, fourth);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const decalMaterials = new Map<string, Material>();

function decal(parent: Group, text: string, side: number, x: number, y: number, z: number, width: number, ink: string) {
  if (typeof document === 'undefined') return;
  const cacheKey = ink + text;
  let surface = decalMaterials.get(cacheKey);
  if (!surface) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = ink;
    context.font = 'bold 43px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 128, 33);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    surface = new MeshStandardMaterial({ map: texture, transparent: true, depthWrite: false, roughness: .76 });
    decalMaterials.set(cacheKey, surface);
  }
  const mesh = addMesh(parent, new PlaneGeometry(width, width * .25), surface, x * side, y, z);
  mesh.rotation.y = side * Math.PI / 2;
  mesh.castShadow = false;
  mesh.renderOrder = 2;
}

type AircraftPose = {
  pitchInput: number;
  rollInput: number;
  yawInput: number;
  pitch: number;
  altitude: number;
  gear: number;
  lamps: number;
};

const restingPose: AircraftPose = { pitchInput: 0, rollInput: 0, yawInput: 0, pitch: 0, altitude: 0, gear: 1, lamps: .32 };

export type AircraftVisual = {
  group: Group;
  parts: Partial<Record<string, Object3D>>;
  cockpitEye: Vector3;
  setCockpitView(active: boolean): void;
  exhausts: readonly Vector3[];
  animate(speed: number, throttle: number, time: number, pose?: AircraftPose): void;
};

export function makeAircraftVisual(key: AircraftId): AircraftVisual {
  const profile = profiles[key];
  const spec: AircraftSpec = aircraftSpecs[key];
  const { span, length, gearHeight } = spec;
  const group = new Group();
  const { width, wingHeight, sweep, engines, floats, fighter, twinTail } = profile;
  const halfSpan = span / 2, halfLength = length / 2;
  const paint = material(profile.paint, .26, .39);
  textures?.apply(paint, 'paint', .44);
  const accent = material(profile.accent, .23, .42);
  const highlight = material(new Color(profile.accent).lerp(new Color(0xfaf0d7), .38).getHex(), .24, .45);
  const dashboardSurface = material(0x232e37, .1, .67);
  const parts: Record<string, Group> = {};
  for (const name of ['engine', 'leftWing', 'rightWing', 'controls', 'gear', 'cockpit', 'airframe']) {
    parts[name] = addComponent(group, name);
  }
  const props: Object3D[] = [];
  const propBlades: Group[] = [];
  const propDiscs: Mesh[] = [];
  const exhausts: Vector3[] = [];
  const ailerons: Object3D[] = [], elevators: Object3D[] = [], rudders: Object3D[] = [];
  const needles: Object3D[] = [];
  const positionLights: MeshStandardMaterial[] = [];
  const bladeFinish = propMaterial.clone();
  bladeFinish.transparent = true;
  const tipFinish = bladeFinish.clone();
  tipFinish.color.set(0xe4c087);
  const discFinish = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide,
    uniforms: { opacity: { value: 0 } },
    vertexShader: `
      varying vec2 discUv;
      void main() {
        discUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float opacity;
      varying vec2 discUv;
      void main() {
        float radius = length((discUv - .5) * 2.0);
        float falloff = smoothstep(.08,.27,radius) * (1.0-smoothstep(.88,1.0,radius));
        float blur = .58 + .035 * cos(radius * 40.0) + .17 * smoothstep(.79,.96,radius);
        gl_FragColor = vec4(vec3(.25,.28,.31) + vec3(.16,.12,.04) * smoothstep(.83,.96,radius), falloff * opacity * blur);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  function lightFinish(base: MeshStandardMaterial) {
    const finish = base.clone();
    positionLights.push(finish);
    return finish;
  }
  const wheels: Object3D[] = [];
  const canopyObjects: Object3D[] = [];
  const belly = fighter ? .45 : Math.min(.93, width * .94);
  const bodyRings: Ring[] = [
    [-halfLength, .025, .04, -.04], [-halfLength * .91, width * (fighter ? .17 : .62), belly * .46],
    [-halfLength * .73, width * .72, belly * .71], [-halfLength * .51, width * .94, belly * .86],
    [-halfLength * .25, width, belly], [halfLength * .15, width * .995, belly * .96],
    [halfLength * .40, width * .87, belly * .80], [halfLength * .62, width * .69, belly * .67],
    [halfLength * .83, width * .40, belly * .45, .06], [halfLength * .99, width * .15, belly * .22, .10],
    [halfLength * 1.015, .02, .04, .11],
  ];
  if (engines === 'nose') {
    bodyRings[0] = [-halfLength * .97, width * .65, belly * .52];
    bodyRings[1] = [-halfLength * .87, width * .74, belly * .66];
  }
  addMesh(parts.airframe, loft(bodyRings), paint);
  const band = bodyRings.map(([z, rx, ry, y = 0]): Ring => [z, rx * 1.011, .06 + .020 * ry, y - .12]);
  addMesh(parts.airframe, loft(band), accent);

  const canopyFront = -halfLength * (fighter ? .62 : .56);
  const canopyBack = halfLength * (fighter ? .01 : .23);
  const cabinHeight = belly * (fighter ? 1.05 : .96);
  const glass = addMesh(parts.cockpit, loft([
    [canopyFront, width * .18, .02, cabinHeight * .74],
    [canopyFront * .78, width * .68, .245, cabinHeight * .95],
    [canopyFront * .47, width * .88, .42, cabinHeight],
    [canopyFront * .12, width * .92, .45, cabinHeight],
    [canopyBack * .38, width * .90, .43, cabinHeight],
    [canopyBack, width * .53, .10, cabinHeight * .91],
    [canopyBack + .08, width * .24, .04, cabinHeight * .8],
  ]), glassMaterial);
  glass.castShadow = false;
  canopyObjects.push(glass);
  const cockpitEye = new Vector3(0, cabinHeight + .28, canopyFront * .46);
  const boardZ = canopyFront * .84;
  const dashboard = ellipsoid(parts.cockpit, dashboardSurface, [0, cabinHeight * .84, boardZ], [width * .77, .23, .25]);
  dashboard.castShadow = false;
  for (const offset of [-.28, 0, .28]) {
    const dial = addMesh(parts.cockpit, new CylinderGeometry(.085, .085, .022, 16), bareMetal, width * offset * 1.5, cabinHeight + .09, boardZ + .18);
    dial.rotation.x = Math.PI / 2;
    const face = addMesh(parts.cockpit, new CylinderGeometry(.068, .068, .027, 16), dashboardSurface, dial.position.x, dial.position.y, dial.position.z + .015);
    face.rotation.x = Math.PI / 2;
    const pointer = new Group();
    pointer.position.set(face.position.x, face.position.y, face.position.z + .019);
    box(pointer, navWhite, [0, .020, 0], [.006, .060, .008]);
    parts.cockpit.add(pointer);
    needles.push(pointer);
  }
  for (const side of [-1, 1]) {
    strut(parts.cockpit, paint, new Vector3(side * width * .47, cabinHeight * .79, canopyFront * .93),
      new Vector3(side * width * .60, cabinHeight + .364, canopyFront * .49), .025);
    strut(parts.cockpit, paint, new Vector3(side * width * .89, cabinHeight * .94, canopyFront * .77),
      new Vector3(side * width * .86, cabinHeight * .96, canopyBack * .86), .028);
    if (!fighter && length > 9) {
      const count = key === 'atlas' ? 3 : key === 'vela' ? 6 : 4;
      for (let index = 0; index < count; index++) {
        const z = -halfLength * .02 + index * halfLength * .10;
        const window = ellipsoid(parts.airframe, darkWindow, [side * width * (.99 - index * .013), .30, z], [.042, key === 'vela' ? .13 : .16, .155]);
        window.castShadow = false;
      }
    }
    decal(parts.airframe, key === 'alder' ? 'ALDER 120' : key.toUpperCase(), side, width * 1.015, -.07,
      halfLength * .16, Math.min(1.46, halfLength * .36), fighter ? '#273541' : '#26343d');
  }

  const rootChord = (fighter ? .31 : .205) * length;
  const wingLead = -rootChord * .53;
  const tipLead = wingLead + sweep * halfSpan;
  const outerChord = rootChord * (fighter ? .31 : key === 'alder' ? .74 : .53);
  const wingTip = halfSpan * .962;
  for (const side of [-1, 1]) {
    const wing = parts[side < 0 ? 'leftWing' : 'rightWing'];
    addMesh(wing, airfoil([
      [0, wingHeight, wingLead, rootChord, .14],
      [halfSpan * .18, wingHeight + .015, wingLead - .04, rootChord, .16],
      [halfSpan * .58, wingHeight + .13, wingLead + (tipLead - wingLead) * .55, (rootChord + outerChord) * .52, .11],
      [wingTip, wingHeight + .25, tipLead, outerChord, .056],
    ], side), paint);
    addMesh(wing, airfoil([
      [wingTip, wingHeight + .25, tipLead, outerChord, .056],
      [halfSpan * .991, wingHeight + .28, tipLead + .06, outerChord * .90, .041],
      [halfSpan, wingHeight + .30, tipLead + outerChord * .30, .035, .012],
    ], side), accent);
    const wingLight = ellipsoid(wing, lightFinish(side < 0 ? navRed : navGreen),
      [side * wingTip * 1.03, wingHeight + .28, tipLead + outerChord * .35], [.12, .07, .15]);
    wingLight.castShadow = false;
    const hinge = new Group();
    hinge.position.set(side * halfSpan * .6, wingHeight + .14, wingLead + (tipLead - wingLead) * .58 + (rootChord + outerChord) * .48);
    const surface = airfoil([
      [halfSpan * .60, wingHeight + .14, hinge.position.z, .16, .025],
      [wingTip * .95, wingHeight + .23, tipLead + outerChord * .89, .22, .024],
      [wingTip, wingHeight + .25, tipLead + outerChord * .88, .11, .008],
    ], side);
    surface.translate(-hinge.position.x, -hinge.position.y, -hinge.position.z);
    addMesh(hinge, surface, highlight);
    parts.controls.add(hinge);
    ailerons.push(hinge);
    if (key === 'alder') {
      strut(wing, paint, new Vector3(.43 * side, -.39, -.22),
        new Vector3(halfSpan * .67 * side, wingHeight + .13, wingLead + rootChord * .40), .039);
      strut(wing, darkSteel, new Vector3(.52 * side, -.31, .12),
        new Vector3(halfSpan * .54 * side, wingHeight + .12, wingLead + rootChord * .57), .024);
    }
  }

  const tailLead = halfLength * .61;
  const tailChord = halfLength * .38;
  const tailHeight = key === 'vela' || key === 'atlas' ? 1.83 : .33;
  const tailSpan = halfSpan * (fighter ? .43 : .37);
  for (const side of [-1, 1]) {
    const stations: AirfoilStation[] = [
      [0, tailHeight, tailLead, tailChord, .08],
      [tailSpan * .74, tailHeight + .04, tailLead + tailChord * .25, tailChord * .65, .05],
      [tailSpan, tailHeight + .08, tailLead + tailChord * .63, tailChord * .20, .026],
    ];
    addMesh(parts.controls, airfoil(stations.map(([x, y, z, chord, depth]) =>
      [x, y, z, chord * .72, depth]), side), paint);
    const hinge = new Group();
    hinge.position.set(0, tailHeight, tailLead + tailChord * .72);
    const elevator = airfoil(stations.map(([x, y, z, chord, depth]) =>
      [x, y, z + chord * .72, chord * .28, depth * .52]), side);
    elevator.translate(0, -hinge.position.y, -hinge.position.z);
    addMesh(hinge, elevator, highlight);
    parts.controls.add(hinge);
    elevators.push(hinge);
  }
  for (const side of twinTail ? [-1, 1] : [0]) {
    const stations: AirfoilStation[] = [
      [0, 0, tailLead - tailChord * .31, tailChord * 1.28, .10],
      [(fighter ? 1.31 : 1.45), 0, tailLead + tailChord * .20, tailChord * .72, .072],
      [(fighter ? 1.48 : 1.66), 0, tailLead + tailChord * .36, tailChord * .53, .031],
    ];
    const fin = addMesh(parts.controls, airfoil(stations.map(([x, y, z, chord, depth]) =>
      [x, y, z, chord * .74, depth]), 1), accent, side * (fighter ? width * 1.23 : tailSpan * .64), .19, 0);
    fin.rotation.z = Math.PI / 2 - side * .15;
    const hinge = new Group();
    hinge.position.z = stations[0][2] + stations[0][3] * .74;
    const rudder = airfoil(stations.map(([x, y, z, chord, depth]) =>
      [x, y, z + chord * .74, chord * .26, depth * .58]), 1);
    rudder.translate(0, 0, -hinge.position.z);
    addMesh(hinge, rudder, highlight);
    fin.add(hinge);
    rudders.push(hinge);
  }
  ellipsoid(parts.controls, lightFinish(navWhite), [0, .22, halfLength * 1.01], [.073, .058, .078]).castShadow = false;

  function addProp(x: number, y: number, z: number, size: number, blades: number) {
    const hub = new Group();
    hub.position.set(x, y, z);
    parts.engine.add(hub);
    props.push(hub);
    ellipsoid(hub, accent, [0, 0, -.10], [size * .14, size * .14, size * .22]);
    const bladesGroup = new Group();
    hub.add(bladesGroup);
    propBlades.push(bladesGroup);
    const disc = addMesh(hub, new CircleGeometry(size * 1.045, 32), discFinish, 0, 0, -.014);
    disc.castShadow = disc.receiveShadow = disc.visible = false;
    propDiscs.push(disc);
    for (let blade = 0; blade < blades; blade++) {
      const vane = new Group();
      vane.rotation.z = blade * 2 * Math.PI / blades;
      bladesGroup.add(vane);
      ellipsoid(vane, bladeFinish, [0, size * .51, 0], [size * .095, size * .52, size * .038]).rotation.z = -.13;
      ellipsoid(vane, tipFinish, [.058 * size, size * .95, 0], [size * .060, size * .102, size * .026]);
    }
  }
  function addEngine(x: number, y: number, z: number, radius: number, jet: boolean) {
    const nacelleLength = radius * (jet ? 3.8 : 3.1);
    addMesh(parts.engine, loft([
      [-nacelleLength * .55, radius * .82, radius * .82],
      [-nacelleLength * .46, radius, radius], [-nacelleLength * .19, radius * 1.04, radius * 1.02],
      [nacelleLength * .22, radius, radius * .95], [nacelleLength * .59, radius * .65, radius * .72],
    ], 22, !jet), paint, x, y, z);
    if (jet) {
      exhausts.push(new Vector3(x, y, z + nacelleLength * .57));
      const intake = addMesh(parts.engine, new CylinderGeometry(radius * .77, radius * .77, .04, 22), darkSteel,
        x, y, z - nacelleLength * .548);
      intake.rotation.x = Math.PI / 2;
      const turbine = new Group();
      turbine.position.set(x, y, z - nacelleLength * .56);
      parts.engine.add(turbine);
      props.push(turbine);
      ellipsoid(turbine, bareMetal, [0, 0, -.02], [radius * .20, radius * .20, radius * .12]);
      for (let blade = 0; blade < 9; blade++) {
        const fan = new Group();
        fan.rotation.z = blade * Math.PI * 2 / 9;
        turbine.add(fan);
        const slat = box(fan, bareMetal, [0, radius * .43, 0], [radius * .07, radius * .49, .03]);
        slat.rotation.z = .24;
      }
    } else {
      addProp(x, y, z - nacelleLength * .55, radius * 2.26, 4);
    }
  }

  if (engines === 'nose') {
    addProp(0, 0, -halfLength * .99, key === 'alder' ? 1.03 : 1.12, key === 'alder' ? 2 : 3);
    for (const side of [-1, 1]) {
      ellipsoid(parts.engine, darkSteel, [side * width * .43, -.17, -halfLength * .936], [width * .21, .075, .13]);
    }
  } else if (engines === 'twin' || engines === 'four') {
    for (const side of [-1, 1]) {
      addEngine(halfSpan * .38 * side, wingHeight -.04, wingLead + rootChord * .14, key === 'atlas' ? .63 : .47, false);
      if (engines === 'four') addEngine(halfSpan * .65 * side, wingHeight + .07, wingLead + rootChord * .26, .57, false);
    }
  } else if (engines === 'jet') {
    for (const side of [-1, 1]) {
      addEngine((width + .36) * side, fighter ? -.11 : .48, halfLength * (fighter ? .48 : .56), fighter ? .57 : .49, true);
    }
  } else {
    addEngine(0, -.05, halfLength * .63, width * .76, true);
    for (const side of [-1, 1]) {
      ellipsoid(parts.engine, darkSteel, [side * width * .89, -.075, -halfLength * .12], [.18, .22, .34]);
    }
  }

  function addWheel(x: number, z: number, radius: number, mountX = x) {
    const y = -gearHeight + radius;
    const mountHeight = key === 'alder' ? -.28 : -.35;
    strut(parts.gear, bareMetal, new Vector3(mountX, mountHeight, z - .12), new Vector3(x, y + .09, z), .036 + width * .032);
    strut(parts.gear, darkSteel, new Vector3(mountX, mountHeight - .1, z + .34), new Vector3(x, y + .11, z), .024);
    const wheel = new Group();
    wheel.position.set(x, y, z);
    parts.gear.add(wheel);
    wheels.push(wheel);
    const tireWidth = radius * .54;
    const tire = addMesh(wheel, new CylinderGeometry(radius, radius, tireWidth, 20), blackRubber);
    tire.rotation.z = Math.PI / 2;
    const rim = addMesh(wheel, new CylinderGeometry(radius * .58, radius * .58, tireWidth * 1.045, 16), bareMetal);
    rim.rotation.z = Math.PI / 2;
    for (const side of [-1, 1]) ellipsoid(wheel, darkSteel, [side * tireWidth * .53, 0, 0], [.033, radius * .20, radius * .20]);
  }
  if (floats) {
    for (const side of [-1, 1]) {
      const x = width * 1.65 * side;
      addMesh(parts.gear, loft([
        [-halfLength * .94, .03, .05, -.87], [-halfLength * .79, .37, .20, -1.08],
        [-halfLength * .36, .42, .24, -1.30], [halfLength * .22, .40, .245, -1.305],
        [halfLength * .52, .32, .19, -1.29], [halfLength * .73, .03, .04, -1.12],
      ]), accent, x);
      for (const z of [-halfLength * .42, halfLength * .22]) {
        strut(parts.gear, bareMetal, new Vector3(width * side * .58, -.35, z), new Vector3(x, -1.12, z + .20), .048);
      }
    }
  } else {
    for (const side of [-1, 1]) addWheel(width * (key === 'alder' ? 1.82 : 1.63) * side, key === 'alder' ? -.76 : .48, key === 'alder' ? .40 : .33, width * .78 * side);
    const taildragger = key === 'alder';
    addWheel(0, taildragger ? halfLength * .86 : -halfLength * .65, taildragger ? .19 : .28);
  }

  let previousTime = 0;
  let propAngle = 0;
  let wheelAngle = 0;
  return {
    group, parts, cockpitEye, exhausts,
    setCockpitView(active) {
      for (const object of canopyObjects) object.visible = !active;
    },
    animate(speed, throttle, time, pose = restingPose) {
      const elapsed = Math.min(.065, Math.max(0, time - previousTime));
      previousTime = time;
      propAngle += elapsed * (throttle * 49 + speed * .12);
      wheelAngle -= elapsed * speed * 2.6;
      for (const [index, prop] of props.entries()) prop.rotation.z = propAngle * (index % 2 === 0 ? 1 : -1);
      for (const wheel of wheels) wheel.rotation.x = wheelAngle;
      const fade = MathUtils.smoothstep(throttle * .9 + speed / 220, .46, .78);
      discFinish.uniforms.opacity.value = fade * .33;
      bladeFinish.opacity = tipFinish.opacity = 1 - fade;
      for (const disc of propDiscs) disc.visible = fade > .01;
      for (const blade of propBlades) blade.visible = fade < .99;
      const smoothing = 1 - Math.exp(-elapsed * 17);
      ailerons.forEach((hinge, index) => {
        hinge.rotation.x = MathUtils.lerp(hinge.rotation.x, pose.rollInput * (index ? -.34 : .34), smoothing);
      });
      for (const hinge of elevators) hinge.rotation.x = MathUtils.lerp(hinge.rotation.x, pose.pitchInput * .32, smoothing);
      for (const hinge of rudders) hinge.rotation.x = MathUtils.lerp(hinge.rotation.x, pose.yawInput * .38, smoothing);
      if (spec.retractableGear) {
        parts.gear.visible = pose.gear > .035;
        parts.gear.scale.y = .22 + pose.gear * .78;
        parts.gear.position.y = .48 * (1 - pose.gear);
      }
      needles[0].rotation.z = 2.15 - MathUtils.clamp(speed / 275, 0, 1) * 4.3;
      needles[1].rotation.z = 2.15 - MathUtils.clamp(pose.altitude / 3500, 0, 1) * 4.3;
      needles[2].rotation.z = -pose.pitch * 2.6;
      positionLights.forEach((surface, index) => {
        const pulse = index === 2 && time % 1.67 < .09 ? 1.3 : 0;
        surface.emissiveIntensity = .37 + pose.lamps * 1.85 + pulse;
      });
    },
  };
}

export type HumanVisual = {
  group: Group;
  animate(speed: number, time: number, swimming?: boolean): void;
};

export function makeHumanVisual(): HumanVisual {
  const group = new Group();
  const rig = new Group();
  group.add(rig);
  const head = addComponent(rig, 'head');
  const torso = addComponent(rig, 'torso');
  const armParts = addComponent(rig, 'arms');
  const legParts = addComponent(rig, 'legs');
  const jacket = material(0x797c66, .05, .86);
  const lightJacket = material(0x97937b, .03, .84);
  const denim = material(0x35434e, .02, .87);
  const skin = material(0xa87255, .02, .65);
  const hair = material(0x322c25, .02, .85);
  const sole = material(0x212226, .04, .87);
  const shoe = material(0x574b3f, .05, .83);
  const collar = material(0xc8c6b5, .02, .79);
  const eyes = material(0x3c3029, .03, .64);

  ellipsoid(torso, denim, [0, .85, .01], [.181, .155, .107]);
  ellipsoid(torso, jacket, [0, 1.14, 0], [.203, .302, .126]);
  ellipsoid(torso, jacket, [0, 1.34, .024], [.234, .12, .107]);
  box(torso, lightJacket, [0, 1.168, -.115], [.022, .39, .012]);
  box(torso, lightJacket, [.083, 1.245, -.113], [.070, .045, .012]);
  ellipsoid(torso, collar, [0, 1.417, 0], [.086, .056, .073]);
  ellipsoid(head, skin, [0, 1.468, -.005], [.062, .10, .061]);
  ellipsoid(head, skin, [0, 1.599, -.018], [.098, .137, .091]);
  ellipsoid(head, skin, [0, 1.549, -.041], [.075, .072, .070]);
  ellipsoid(head, hair, [0, 1.655, .010], [.103, .091, .094]);
  ellipsoid(head, hair, [-.055, 1.696, -.025], [.052, .043, .070]);
  ellipsoid(head, skin, [0, 1.604, -.106], [.023, .034, .032]);
  ellipsoid(head, hair, [0, 1.557, -.107], [.032, .003, .005]);
  for (const side of [-1, 1]) {
    ellipsoid(head, skin, [side * .098, 1.596, -.010], [.018, .035, .021]);
    ellipsoid(head, eyes, [side * .035, 1.627, -.101], [.013, .006, .004]);
  }

  const arms: { top: Group, lower: Group }[] = [];
  const legs: { top: Group, lower: Group }[] = [];
  for (const side of [-1, 1]) {
    const arm = new Group();
    arm.position.set(side * .207, 1.36, .018);
    arm.rotation.z = side * .09;
    armParts.add(arm);
    ellipsoid(arm, jacket, [side * .023, -.111, 0], [.073, .192, .071]);
    const forearm = new Group();
    forearm.position.set(side * .038, -.278, -.005);
    arm.add(forearm);
    ellipsoid(forearm, jacket, [0, -.100, 0], [.054, .131, .053]);
    ellipsoid(forearm, skin, [0, -.227, -.003], [.043, .075, .032]);
    arms.push({ top: arm, lower: forearm });

    const leg = new Group();
    leg.position.set(side * .095, .864, 0);
    legParts.add(leg);
    ellipsoid(leg, denim, [0, -.18, -.003], [.095, .235, .084]);
    const calf = new Group();
    calf.position.y = -.414;
    leg.add(calf);
    ellipsoid(calf, denim, [0, -.155, .014], [.069, .214, .065]);
    ellipsoid(calf, shoe, [0, -.359, -.056], [.073, .061, .128]);
    box(calf, sole, [0, -.426, -.055], [.137, .039, .218]);
    legs.push({ top: leg, lower: calf });
  }
  return {
    group,
    animate(speed, time, swimming = false) {
      const movement = Math.min(1, speed / 1.6);
      const walkingPhase = time * (speed > 4 ? 12 : 7.5);
      const swimmingPhase = time * (speed > 0.1 ? 5.2 : 2);
      rig.position.y = swimming ? .035 * Math.sin(swimmingPhase) : .014 * movement * (Math.cos(walkingPhase * 2) - 1);
      rig.rotation.x = swimming ? -.31 : -Math.min(.22, speed * .028);
      for (const [index, arm] of arms.entries()) {
        const side = index === 0 ? -1 : 1;
        const step = Math.sin(walkingPhase) * side;
        arm.top.rotation.x = swimming ? -.68 - .5 * Math.sin(swimmingPhase) : step * movement * (speed > 4 ? .71 : .40);
        arm.top.rotation.z = side * (swimming ? .64 + .40 * Math.sin(swimmingPhase + index * .3) : .09);
        arm.lower.rotation.x = swimming ? -.62 - .24 * Math.cos(swimmingPhase) : -.16 - movement * (speed > 4 ? .95 : .24) * (step + 1) * .5;
        const leg = legs[index];
        leg.top.rotation.x = swimming ? .23 + side * .30 * Math.sin(swimmingPhase * 1.7) : -step * movement * (speed > 4 ? .83 : .42);
        leg.lower.rotation.x = swimming ? .34 + .26 * (1 + side * Math.sin(swimmingPhase * 1.7)) : Math.max(0, step) * movement * (speed > 4 ? 1.27 : .54);
      }
    },
  };
}

export function makeCarVisual() {
  const group = new Group();
  const frame = addComponent(group, 'frame');
  const window = addComponent(group, 'window');
  const steering = addComponent(group, 'steering');
  const motor = addComponent(group, 'engine');
  const paint = material(0xa7492e, .29, .45);
  const trim = material(0x221f21, .11, .56);
  addMesh(frame, loft([
    [-2.27, .72, .18, .62], [-2.01, .93, .26, .69], [-1.22, .97, .30, .69],
    [.8, .97, .30, .68], [1.73, .91, .27, .65], [2.16, .73, .19, .62],
  ]), paint);
  addMesh(window, loft([
    [-1.33, .71, .05, .93], [-.81, .79, .28, 1.11], [-.25, .79, .31, 1.12],
    [.75, .77, .26, 1.10], [1.19, .75, .15, .96],
  ]), darkWindow);
  box(frame, paint, [0, 1.423, .1], [1.23, .055, 1.20]);
  box(motor, paint, [0, .991, -1.60], [1.25, .02, .44]).rotation.x = -.07;
  box(motor, trim, [0, .655, -2.242], [.62, .14, .055]);
  for (const side of [-1, 1]) {
    box(frame, trim, [side * .824, 1.12, .16], [.07, .33, .06]);
    box(frame, paint, [side * 1.016, 1.01, -.65], [.26, .12, .16]);
    for (const z of [-1.36, 1.40]) {
      const axle = z < 0 ? steering : frame;
      const tire = addMesh(axle, new CylinderGeometry(.38, .38, .24, 20), blackRubber, side * .89, .38, z);
      tire.rotation.z = Math.PI / 2;
      const rim = addMesh(axle, new CylinderGeometry(.23, .23, .25, 16), bareMetal, side * .89, .38, z);
      rim.rotation.z = Math.PI / 2;
    }
    ellipsoid(frame, navWhite, [side * .68, .71, -2.215], [.19, .085, .055]);
    ellipsoid(frame, navRed, [side * .67, .72, 2.085], [.17, .086, .08]);
  }
  box(frame, trim, [0, .52, -2.19], [1.51, .12, .12]);
  box(frame, trim, [0, .49, 2.115], [1.54, .12, .12]);
  return group;
}

export function makeBoatVisual() {
  const group = new Group();
  const frame = addComponent(group, 'frame');
  const window = addComponent(group, 'window');
  const steering = addComponent(group, 'steering');
  const motor = addComponent(group, 'engine');
  const paint = material(0xdcdad0, .19, .46);
  const hull = material(0x294e62, .20, .47);
  const deck = material(0x8a7355, .08, .73);
  addMesh(frame, loft([
    [-7.2, .04, .14, .44], [-6.4, 1.23, .61, .15], [-5.1, 2.22, .79, .03],
    [-3.6, 2.82, .81, 0], [4.6, 2.82, .81, 0], [6.9, 2.41, .68, -.04],
    [7.05, 2.27, .58, -.06],
  ]), hull);
  box(frame, deck, [0, .72, .85], [4.86, .24, 10.6]);
  box(frame, paint, [0, .52, 6.56], [4.55, .21, 2.48]).rotation.x = .18;
  box(frame, paint, [0, 1.38, -3.4], [3.58, 1.45, 2.50]);
  box(window, darkWindow, [0, 1.69, -4.67], [3.18, .58, .08]);
  box(frame, paint, [0, 2.25, -3.40], [3.93, .20, 2.87]);
  box(motor, darkSteel, [0, -.32, 7.07], [1.05, .34, .48]);
  box(steering, bareMetal, [0, -.77, 7.13], [.08, .68, .37]);
  for (const side of [-1, 1]) {
    box(window, darkWindow, [side * 1.80, 1.68, -3.58], [.08, .52, 1.31]);
    for (const z of [-1.8, .6, 3.0, 5.4]) {
      strut(frame, bareMetal, new Vector3(side * 2.37, .84, z), new Vector3(side * 2.37, 1.79, z), .041);
    }
    strut(frame, bareMetal, new Vector3(side * 2.37, 1.77, -1.80), new Vector3(side * 2.37, 1.77, 5.4), .049);
  }
  strut(frame, bareMetal, new Vector3(0, 2.31, -3.55), new Vector3(0, 3.52, -3.55), .036);
  ellipsoid(frame, navWhite, [0, 3.53, -3.55], [.085, .085, .085]);
  return group;
}
