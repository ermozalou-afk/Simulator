import {
  CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping,
  RGBAFormat, SRGBColorSpace, type MeshStandardMaterial, type Texture,
} from 'three';

type Surface = 'asphalt' | 'concrete' | 'brick' | 'corrugated' | 'paint' | 'aluminum'
  | 'rubber' | 'glass' | 'grass' | 'rock' | 'sand' | 'snow';

type SurfaceDetail = { color: DataTexture; normal: DataTexture; finish: DataTexture };

const colors: Record<Surface, [number, number, number, number, number]> = {
  asphalt: [146, 150, 146, .91, 0],
  concrete: [199, 193, 179, .88, 0],
  brick: [224, 196, 176, .86, 0],
  corrugated: [209, 217, 215, .53, .42],
  paint: [242, 242, 239, .48, .25],
  aluminum: [217, 223, 229, .38, .68],
  rubber: [150, 153, 153, .88, 0],
  glass: [195, 220, 228, .24, .24],
  grass: [142, 175, 114, .9, 0],
  rock: [153, 147, 141, .86, 0],
  sand: [193, 171, 126, .76, 0],
  snow: [230, 239, 248, .72, 0],
};

const wrap = (index: number, size: number) => ((index % size) + size) % size;
const fraction = (value: number) => value - Math.floor(value);
const clampByte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));

function hash(x: number, y: number, seed: number) {
  let bits = Math.imul(x + seed, 374761393) + Math.imul(y - seed, 668265263);
  bits = Math.imul(bits ^ (bits >>> 13), 1274126177);
  return ((bits ^ (bits >>> 16)) >>> 0) / 4294967295;
}

function noise(u: number, v: number, cells: number, seed: number) {
  const x = Math.floor(u * cells), y = Math.floor(v * cells);
  const sx = fraction(u * cells), sy = fraction(v * cells);
  const fx = sx ** 2 * (3 - 2 * sx), fy = sy ** 2 * (3 - 2 * sy);
  const a = hash(wrap(x, cells), wrap(y, cells), seed);
  const b = hash(wrap(x + 1, cells), wrap(y, cells), seed);
  const c = hash(wrap(x, cells), wrap(y + 1, cells), seed);
  const d = hash(wrap(x + 1, cells), wrap(y + 1, cells), seed);
  return a + (b - a) * fx + ((c - a) + (a - b - c + d) * fx) * fy;
}

function grain(kind: Surface, u: number, v: number, seed: number) {
  const coarse = noise(u, v, 5, seed) - .5;
  const fine = noise(u, v, 42, seed + 3) - .5;
  const noiseFloor = coarse * .15 + fine * .15;
  let height = noiseFloor, shade = noiseFloor;
  switch (kind) {
    case 'asphalt': {
      const crack = Math.abs(fraction(u * 3 + .24 * Math.sin(v * 12.566) + coarse * .38) - .5) < .016 && coarse > -.29;
      height += crack ? -.21 : fine * .14;
      shade += crack ? -.26 : fine * .21;
      break;
    }
    case 'concrete': {
      const joint = fraction(u * 2) < .019 || fraction(v * 2) < .019;
      height += joint ? -.27 : 0;
      shade += coarse * .13 - (joint ? .25 : 0);
      break;
    }
    case 'brick': {
      const row = Math.floor(v * 8);
      const mortar = fraction(v * 8) < .095 || fraction(u * 5 + row * .5) < .055;
      height += mortar ? -.31 : .05;
      shade += mortar ? -.29 : (hash(Math.floor(u * 5 + row * .5) % 5, row, seed) - .5) * .19;
      break;
    }
    case 'corrugated':
      height += Math.sin(u * 40 * Math.PI) * .12;
      shade += Math.sin(u * 40 * Math.PI) * .055;
      break;
    case 'paint': {
      const seam = fraction(u * 4) < .012 || fraction(v * 5) < .019;
      const rivet = fraction(u * 4) < .045 && Math.abs(fraction(v * 40) - .5) < .09;
      height = fine * .015 + (rivet ? .1 : seam ? -.075 : 0);
      shade = fine * .022 - (seam ? .14 : 0) + (rivet ? .045 : 0);
      break;
    }
    case 'aluminum':
      height = (noise(u, v, 78, seed) - .5) * .03;
      shade = fine * .06 + (noise(u, .02, 100, seed) - .5) * .12;
      break;
    case 'rubber': {
      const tread = fraction(u * 12 + Math.abs(v - .5) * 2) < .14;
      height += tread ? -.28 : .02;
      shade += tread ? -.25 : .02;
      break;
    }
    case 'glass':
      height = 0;
      shade = coarse * .04;
      break;
    case 'rock':
      height += Math.sin(v * 37.699 + coarse * 7) * .14;
      shade += coarse * .23;
      break;
    case 'grass':
      height += fine * .23;
      shade += fine * .24;
      break;
    case 'sand':
    case 'snow':
      height += fine * .1;
      shade += Math.sin(v * 37.699 + coarse * 5) * .034;
      break;
  }
  return { height, shade };
}

export class TextureLibrary {
  private readonly cache = new Map<Surface, SurfaceDetail>();

  constructor(private readonly anisotropy: number) {}

  get(kind: Surface): SurfaceDetail {
    const saved = this.cache.get(kind);
    if (saved) return saved;
    const size = 128;
    const seed = Object.keys(colors).indexOf(kind) * 127 + 41;
    const albedo = new Uint8Array(size * size * 4);
    const normal = new Uint8Array(size * size * 4);
    const finish = new Uint8Array(size * size * 4);
    const height = new Float32Array(size * size);
    const [red, green, blue, roughness, metalness] = colors[kind];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const detail = grain(kind, x / size, y / size, seed);
      height[i] = detail.height;
      const exposure = 1 + detail.shade;
      albedo.set([clampByte(red * exposure), clampByte(green * exposure), clampByte(blue * exposure), 255], i * 4);
      finish.set([255, clampByte((roughness + detail.shade * .19) * 255), clampByte(metalness * 255), 255], i * 4);
    }
    const at = (x: number, y: number) => height[wrap(y, size) * size + wrap(x, size)];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 1.7;
      const dy = (at(x, y - 1) - at(x, y + 1)) * 1.7;
      const inv = 1 / Math.hypot(dx, dy, 1);
      normal.set([clampByte((.5 + .5 * dx * inv) * 255), clampByte((.5 + .5 * dy * inv) * 255), clampByte((.5 + .5 * inv) * 255), 255], (y * size + x) * 4);
    }
    const configure = (data: Uint8Array<ArrayBuffer>) => {
      const texture = new DataTexture(data, size, size, RGBAFormat);
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.magFilter = LinearFilter;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = Math.min(8, this.anisotropy);
      texture.needsUpdate = true;
      return texture;
    };
    const detail = { color: configure(albedo), normal: configure(normal), finish: configure(finish) };
    detail.color.colorSpace = SRGBColorSpace;
    this.cache.set(kind, detail);
    return detail;
  }

  apply(material: MeshStandardMaterial, kind: Surface, normalStrength = .65) {
    const maps = this.get(kind);
    material.map = maps.color;
    material.normalMap = maps.normal;
    material.roughnessMap = maps.finish;
    material.normalScale.setScalar(normalStrength);
    if (colors[kind][4] > 0) {
      material.metalnessMap = maps.finish;
      material.metalness = 1;
    }
    material.needsUpdate = true;
  }
}

export function touchdownMark(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    for (let i = 0; i < 80; i++) {
      const x = 14 + (i % 2) * 33 + (hash(i, 2, 33) - .5) * 14;
      const y = 20 + hash(i, 3, 32) * 215;
      const length = 11 + hash(i, 5, 48) * 45;
      const gradient = context.createLinearGradient(0, y, 0, y + length);
      gradient.addColorStop(0, 'rgba(23,21,19,0)');
      gradient.addColorStop(.24, 'rgba(23,21,19,.32)');
      gradient.addColorStop(1, 'rgba(23,21,19,0)');
      context.fillStyle = gradient;
      context.fillRect(x, y, 1 + hash(i, 8, 41) * 2, length);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
