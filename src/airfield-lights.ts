import {
  BoxGeometry, Color, Group, InstancedMesh, MathUtils, Mesh, MeshStandardMaterial, Object3D,
  SphereGeometry, Vector3,
} from 'three';

type ApproachLights = { x: number; z: number; y: number; end: number; lamps: Mesh[] };
const lightGeometry = new SphereGeometry(1, 8, 6);
const poleGeometry = new BoxGeometry(.1, 3.8, .1);
const white = new Color('#fff7e2');
const red = new Color('#f74930');

function emitter(color: Color | number, intensity: number) {
  return new MeshStandardMaterial({ color: 0x384043, emissive: color, emissiveIntensity: intensity, roughness: .35 });
}

export class AirfieldLights {
  readonly group = new Group();
  readonly beacon = new Group();
  private readonly spots: ApproachLights[] = [];
  private readonly polePositions: Vector3[] = [];
  private readonly bulbPositions: Vector3[] = [];
  private readonly transform = new Object3D();
  private readonly edge = emitter(white, .65);
  private readonly threshold = emitter(0x5cffa5, .82);
  private readonly end = emitter(red, .68);
  private readonly street = emitter(0xffbf73, .03);
  private readonly beaconWhite = emitter(white, .75);
  private readonly beaconGreen = emitter(0x65ffbd, .75);
  private readonly pole = new MeshStandardMaterial({ color: '#334446', metalness: .44, roughness: .58 });
  private lightLevel = .32;

  constructor() {
    this.beacon.position.set(-72, 15.75, 447);
    for (const [index, material] of [this.beaconWhite, this.beaconGreen].entries()) {
      const lamp = new Mesh(lightGeometry, material);
      lamp.position.x = index === 0 ? -.38 : .38;
      lamp.scale.set(.36, .18, .16);
      this.beacon.add(lamp);
    }
    this.group.add(this.beacon);
  }

  private bulbs(points: Vector3[], material: MeshStandardMaterial, width: number, height: number) {
    if (!points.length) return;
    const batch = new InstancedMesh(lightGeometry, material, points.length);
    points.forEach((point, index) => {
      this.transform.position.copy(point);
      this.transform.scale.set(width, height, width);
      this.transform.updateMatrix();
      batch.setMatrixAt(index, this.transform.matrix);
    });
    this.group.add(batch);
  }

  addRunway(x: number, y: number, z: number, length: number, width: number) {
    const edges: Vector3[] = [], thresholds: Vector3[] = [], ends: Vector3[] = [];
    for (const side of [-1, 1]) {
      const edgeX = x + side * (width * .5 + .32);
      for (let distance = 15; distance < length - 10; distance += 36) {
        edges.push(new Vector3(edgeX, y + .14, z - length / 2 + distance));
      }
      const thresholdZ = z + side * (length / 2 - 7);
      for (let column = -.43; column < .46; column += .1) {
        thresholds.push(new Vector3(x + width * column, y + .15, thresholdZ));
        ends.push(new Vector3(x + width * column, y + .14, thresholdZ + side * 4.5));
      }
      const approach: ApproachLights = {
        x: x - (width / 2 + 5.2) * side, z: thresholdZ - side * 42, y: y + .38, end: side, lamps: [],
      };
      for (let i = 0; i < 4; i++) {
        const lamp = new Mesh(lightGeometry, emitter(red, .15));
        lamp.position.set(approach.x - side * (i * 1.36), approach.y, approach.z);
        lamp.scale.set(.36, .22, .39);
        approach.lamps.push(lamp);
        this.group.add(lamp);
      }
      this.spots.push(approach);
    }
    this.bulbs(edges, this.edge, .20, .14);
    this.bulbs(thresholds, this.threshold, .24, .15);
    this.bulbs(ends, this.end, .18, .12);
  }

  addStreet(x: number, y: number, z: number) {
    this.polePositions.push(new Vector3(x, y + 1.9, z));
    this.bulbPositions.push(new Vector3(x, y + 3.86, z));
  }

  finishStreets() {
    if (!this.polePositions.length) return;
    const poles = new InstancedMesh(poleGeometry, this.pole, this.polePositions.length);
    this.polePositions.forEach((point, index) => {
      this.transform.position.copy(point);
      this.transform.scale.setScalar(1);
      this.transform.updateMatrix();
      poles.setMatrixAt(index, this.transform.matrix);
    });
    this.group.add(poles);
    this.bulbs(this.bulbPositions, this.street, .24, .12);
  }

  setTime(lamps: number) {
    this.lightLevel = lamps;
    this.edge.emissiveIntensity = .36 + lamps * 4.8;
    this.threshold.emissiveIntensity = .54 + lamps * 4.4;
    this.end.emissiveIntensity = .42 + lamps * 4.3;
    this.street.emissiveIntensity = .02 + lamps * 3.2;
    this.beaconWhite.emissiveIntensity = .52 + lamps * 5.6;
    this.beaconGreen.emissiveIntensity = .52 + lamps * 5.6;
  }

  update(position: Vector3, elapsed: number) {
    this.beacon.rotation.y = elapsed * 1.52;
    for (const { x, y, z, end, lamps } of this.spots) {
      const along = (position.z - z) * end;
      const inApproach = along > 5 && along < 4800 && Math.abs(position.x - x) < Math.max(70, along * .36);
      const angle = MathUtils.radToDeg(Math.atan2(position.y - y, Math.hypot(position.x - x, position.z - z)));
      lamps.forEach((lamp, index) => {
        const finish = lamp.material as MeshStandardMaterial;
        finish.emissive.copy(angle >= 3 + (index - 1.5) * .19 ? white : red);
        finish.emissiveIntensity = inApproach ? 2.0 + this.lightLevel * 3.3 : .11 + this.lightLevel * .35;
      });
    }
  }
}
