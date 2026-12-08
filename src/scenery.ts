import {
  Color, CubeTexture, DataTexture, DoubleSide, Group, LinearFilter, Mesh, PlaneGeometry, RGBAFormat,
  ShaderMaterial, Texture, Vector2, Vector3, type MeshStandardMaterial,
} from 'three';
import type { TextureLibrary } from './textures';

export type TerrainLighting = {
  cloudMap: { value: Texture };
  cloudOffset: { value: Vector2 };
  cloudProjection: { value: Vector2 };
  cloudStrength: { value: number };
  detail: { value: number };
};

export function shadeGroundCover(material: MeshStandardMaterial, texture: { value: Texture }) {
  material.onBeforeCompile = shader => {
    shader.uniforms.groundDetail = texture;
    shader.vertexShader = 'varying vec3 groundPoint;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', 'groundPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>');
    shader.fragmentShader = 'uniform sampler2D groundDetail;\nvarying vec3 groundPoint;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 groundUV = groundPoint.xz * .19;
        vec3 t = texture2D(groundDetail, groundUV).rgb;
        float brightness = dot(t, vec3(.299, .587, .114));
        float closeDetail = 1.0 - smoothstep(90.0, 660.0, length(groundPoint - cameraPosition));
        diffuseColor.rgb *= mix(1.0, clamp(.64 + brightness * 2.4, .58, 1.4), closeDetail * .65);
      `);
  };
}

export function detailTerrain(material: MeshStandardMaterial, library: TextureLibrary, light: TerrainLighting) {
  const grass = library.get('grass'), rock = library.get('rock');
  const sand = library.get('sand'), snow = library.get('snow');
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, light, {
      grassMap: { value: grass.color }, rockMap: { value: rock.color },
      sandMap: { value: sand.color }, snowMap: { value: snow.color },
      surfaceNormalMap: { value: grass.normal }, surfaceFinishMap: { value: grass.finish },
    });
    shader.vertexShader = `
      varying vec3 vTerrainPoint;
      varying vec3 vTerrainNormal;
    ` + shader.vertexShader.replace('#include <project_vertex>', `
      vTerrainPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);
      #include <project_vertex>
    `);
    shader.fragmentShader = `
      varying vec3 vTerrainPoint;
      varying vec3 vTerrainNormal;
      uniform sampler2D grassMap, rockMap, sandMap, snowMap;
      uniform sampler2D surfaceNormalMap, surfaceFinishMap;
      uniform sampler2D cloudMap;
      uniform vec2 cloudOffset, cloudProjection;
      uniform float cloudStrength, detail;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 surfaceNormal = normalize(vTerrainNormal);
      vec2 terrainUv = vTerrainPoint.xz;
      float variation = sin(terrainUv.x * .015 + sin(terrainUv.y * .017)) * cos(terrainUv.y * .012);
      float rockMix = smoothstep(.16, .43, 1.0 - surfaceNormal.y + variation * .08);
      float shoreMix = 1.0 - smoothstep(-1.5, 6.0, vTerrainPoint.y + variation);
      float snowMix = smoothstep(485.0, 645.0, vTerrainPoint.y + variation * 28.0) * (1.0 - rockMix * .84);
      vec2 grassUv = terrainUv * .12;
      vec2 rockUv = mix(vTerrainPoint.zy, vTerrainPoint.xy, step(abs(surfaceNormal.x), abs(surfaceNormal.z))) * .09;
      vec2 beachUv = terrainUv * .17;
      vec2 snowUv = terrainUv * .09;
      if (detail > 0.0) {
        vec3 layer = texture2D(grassMap, grassUv).rgb * 2.45;
        layer = mix(layer, texture2D(rockMap, rockUv).rgb * 2.75, rockMix);
        layer = mix(layer, texture2D(sandMap, beachUv).rgb * 2.45, shoreMix);
        layer = mix(layer, texture2D(snowMap, snowUv).rgb * 1.45, snowMix);
        diffuseColor.rgb *= layer * (1.0 + variation * .08);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.24, .225, .18) * layer, rockMix * .62);
      }
      vec2 cloudUv = (terrainUv + cloudProjection - cloudOffset) / vec2(11500.0, 12750.0) + .5;
      if (all(greaterThan(cloudUv, vec2(0.0))) && all(lessThan(cloudUv, vec2(1.0)))) {
        diffuseColor.rgb *= 1.0 - texture2D(cloudMap, cloudUv).a * cloudStrength;
      }
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      if (detail > 0.0) {
        float surfaceRough = texture2D(surfaceFinishMap, grassUv).g;
        roughnessFactor = mix(surfaceRough, .88, max(rockMix, snowMix));
      }
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      if (detail > 0.0) {
        vec2 roughNormal = texture2D(surfaceNormalMap, mix(grassUv, rockUv, rockMix)).xy * 2.0 - 1.0;
        normal = normalize(normal + mat3(viewMatrix) * vec3(roughNormal.x, 0.0, roughNormal.y) * .28);
      }
    `);
  };
}

const GRID = 96;
const DEPTH_SPAN = 1800;
const surfaceVertex = `
  uniform float t, nearPatch, waveScale;
  uniform vec2 waterCenter;
  varying vec3 waterPoint;
  varying vec2 waveSlope;
  void gerstner(inout vec3 p, inout vec2 slope, vec2 where, vec2 direction, float length, float amplitude, float speed) {
    float waveNumber = 6.28318 / length;
    float phase = dot(direction, where) * waveNumber + t * speed;
    p.xz += direction * cos(phase) * amplitude * .75;
    p.y += sin(phase) * amplitude;
    slope += direction * cos(phase) * amplitude * waveNumber;
  }
  void main() {
    vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
    vec2 where = p.xz;
    float distanceFromCenter = length(where - waterCenter);
    float waves = (1.0 - smoothstep(620.0, 800.0, distanceFromCenter)) * nearPatch * waveScale;
    // The marina ramps remain flat, matching the collision surface.
    waves *= smoothstep(28.0, 94.0, length(where - vec2(-752.0, 120.0)));
    waveSlope = vec2(0.0);
    gerstner(p, waveSlope, where, normalize(vec2(.9, .4)), 69.0, .39 * waves, .84);
    gerstner(p, waveSlope, where, normalize(vec2(-.2, 1.0)), 42.0, .22 * waves, 1.1);
    gerstner(p, waveSlope, where, normalize(vec2(.6, -.8)), 127.0, .49 * waves, .63);
    waterPoint = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const surfaceFragment = `
  uniform sampler2D depthGrid;
  uniform samplerCube reflectedSky;
  uniform float useReflectedSky;
  uniform float t, nearPatch, daylight, depthSpan, waveScale;
  uniform vec3 fogTint, sunDirection, sunlight;
  uniform vec2 waterCenter;
  varying vec3 waterPoint;
  varying vec2 waveSlope;
  void main() {
    float distanceFromCenter = length(waterPoint.xz - waterCenter);
    if ((nearPatch < .5 && distanceFromCenter < 807.0) || (nearPatch > .5 && distanceFromCenter > 830.0)) discard;
    vec3 eye = cameraPosition - waterPoint;
    float dist = length(eye);
    vec3 view = normalize(eye);
    vec2 where = waterPoint.xz;
    vec2 uv = (where - waterCenter) / depthSpan + .5;
    float depth = mix(22.0, texture2D(depthGrid, uv).r * 42.0 - 7.0,
                      1.0 - smoothstep(.40, .49, max(abs(uv.x - .5), abs(uv.y - .5))));
    if (waveScale < .8) {
      vec3 normal = normalize(vec3(-waveSlope.x, 1.0, -waveSlope.y));
      float fresnel = .0204 + .9796 * pow(1.0 - clamp(abs(dot(view,normal)),0.0,1.0),5.0);
      float depthMix = 1.0 - exp(-max(0.0,depth) * .11);
      vec3 water = mix(vec3(.063,.38,.32),vec3(.01,.08,.14),depthMix) * daylight;
      vec3 reflection = fogTint * .87;
      if (useReflectedSky > .5) reflection = mix(reflection,
        textureCube(reflectedSky, reflect(-view,normal)).rgb * .42, .62);
      float ripple = sin(dot(where,vec2(.45,.24)) + t * 1.6) * (1.0 - smoothstep(140.0,950.0,dist));
      float foam = (1.0 - smoothstep(.2,2.4,depth)) * smoothstep(-.4,.15,depth)
        * smoothstep(.35,.8,sin(depth * 2.5 - t * 1.5 + where.x * .11));
      water = mix(water + ripple * .015 * daylight,reflection,fresnel);
      water = mix(water, vec3(.75,.85,.82) * daylight, foam * .6);
      water = mix(water,fogTint,1.0-exp(-dist*dist*.000000041));
      gl_FragColor = vec4(water,1.0);
    } else {
    float fade = 1.0 - smoothstep(180.0, 2400.0, dist);
    vec2 ripple = vec2(sin(dot(where, vec2(.43, .69)) + t * 1.7), cos(dot(where, vec2(.79, -.55)) + t * 1.31));
    ripple += vec2(cos(dot(where, vec2(1.8, .91)) + t * 2.6), sin(dot(where, vec2(.87, -1.84)) - t * 2.2)) * .45;
    vec3 normal = normalize(vec3(-waveSlope.x + ripple.x * .055 * fade, 1.0, -waveSlope.y + ripple.y * .055 * fade));
    if (view.y < 0.0) normal = -normal;
    float facing = max(0.0, dot(view, normal));
    float fresnel = .0204 + .9796 * pow(1.0 - facing, 5.0);
    float absorb = 1.0 - exp(-max(0.0, depth) * .11);
    vec3 water = mix(vec3(.055,.37,.31), vec3(.010,.068,.122), absorb) * daylight;
    vec3 reflection = mix(fogTint * .87, vec3(.24,.43,.62) * daylight, .54);
    if (useReflectedSky > .5) {
      vec3 reflected = reflect(-view, normal);
      reflected.y = max(.015, reflected.y);
      vec3 litSky = textureCube(reflectedSky, reflected).rgb;
      reflection = mix(reflection, litSky * .42, .69);
    }
    water = mix(water, reflection, fresnel);
    float glitter = max(0.0, dot(reflect(-sunDirection, normal), view));
    water += sunlight * (pow(glitter, 44.0) * .18 + pow(glitter, 176.0) * 1.2) * daylight;
    float breakers = sin(depth * 2.45 - t * 1.35 + sin(where.x * .15) + sin(where.y * .09) * .7);
    float foam = (1.0 - smoothstep(.35, 3.2, depth)) * smoothstep(-.4,.15,depth)
      * smoothstep(.37,.88,breakers + ripple.y * .16) * fade;
    water = mix(water, vec3(.77,.89,.83) * daylight, foam * .81);
    water = mix(water, fogTint, 1.0 - exp(-dist * dist * .000000041));
    gl_FragColor = vec4(water, 1.0);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Ocean {
  readonly group = new Group();
  private readonly center = new Vector2(Infinity, Infinity);
  private readonly pixels = new Uint8Array(GRID * GRID * 4);
  private depthWorker?: Worker;
  private pendingDepth?: string;
  private desiredDepth = '';
  private readonly depth = new DataTexture(this.pixels, GRID, GRID, RGBAFormat);
  private readonly nearLow = new PlaneGeometry(1840,1840,48,48).rotateX(-Math.PI / 2);
  private readonly nearHigh = new PlaneGeometry(1840,1840,112,112).rotateX(-Math.PI / 2);
  private readonly uniforms = {
    t: { value: 0 }, daylight: { value: 1 }, depthSpan: { value: DEPTH_SPAN },
    depthGrid: { value: this.depth }, waterCenter: { value: this.center },
    reflectedSky: { value: new CubeTexture() }, useReflectedSky: { value: 0 },
    fogTint: { value: new Color('#a4bfce') }, sunlight: { value: new Color(0xffffff) },
    sunDirection: { value: new Vector3(-.57, .33, -.75).normalize() }, waveScale: { value: 1 },
  };

  constructor(private readonly floorAt: (x: number, z: number) => number, private readonly height: number) {
    this.depth.magFilter = this.depth.minFilter = LinearFilter;
    try {
      this.depthWorker = new Worker(new URL('./terrain-worker.ts', import.meta.url), { type: 'module' });
      this.depthWorker.onmessage = ({ data }: MessageEvent<{ key: string; pixels: Uint8ClampedArray }>) => {
        this.pendingDepth = undefined;
        if (data.key !== this.desiredDepth) return;
        const [x, z] = data.key.split(':').map(Number);
        this.pixels.set(data.pixels);
        this.moveDepth(x, z);
      };
      this.depthWorker.onerror = () => {
        this.depthWorker?.terminate();
        this.depthWorker = undefined;
        this.pendingDepth = undefined;
      };
    } catch { /* Depth samples can be generated without workers. */ }
    for (const near of [false, true]) {
      const geometry = near ? this.nearHigh : new PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2);
      const material = new ShaderMaterial({
        uniforms: { ...this.uniforms, nearPatch: { value: Number(near) } },
        side: DoubleSide, vertexShader: surfaceVertex, fragmentShader: surfaceFragment,
      });
      const mesh = new Mesh(geometry, material);
      mesh.position.y = height - (near ? 0 : .055);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
  }

  update(position: Vector3, elapsed: number) {
    this.uniforms.t.value = elapsed;
    const x = Math.round(position.x / 110) * 110, z = Math.round(position.z / 110) * 110;
    if (x === this.center.x && z === this.center.y) return;
    this.desiredDepth = x + ':' + z;
    if (this.depthWorker) {
      if (!Number.isFinite(this.center.x)) this.moveDepth(x + .01, z);
      if (!this.pendingDepth) {
        this.pendingDepth = this.desiredDepth;
        this.depthWorker.postMessage({ kind: 'water', key: this.pendingDepth, x: x - DEPTH_SPAN / 2, z: z - DEPTH_SPAN / 2, span: DEPTH_SPAN, size: GRID });
      }
      return;
    }
    for (let i = 0; i < GRID * GRID; i++) {
      const wx = x + ((i % GRID + .5) / GRID - .5) * DEPTH_SPAN;
      const wz = z + ((Math.floor(i / GRID) + .5) / GRID - .5) * DEPTH_SPAN;
      const depth = this.height - this.floorAt(wx, wz);
      this.pixels[i * 4] = Math.round(Math.max(0, Math.min(1, (depth + 7) / 42)) * 255);
      this.pixels[i * 4 + 3] = 255;
    }
    this.moveDepth(x, z);
  }

  private moveDepth(x: number, z: number) {
    this.center.set(x, z);
    this.group.position.set(x, 0, z);
    this.depth.needsUpdate = true;
  }

  setAtmosphere(fog: Color, sun: Vector3, light: Color, lamps: number) {
    this.uniforms.fogTint.value.copy(fog);
    this.uniforms.sunDirection.value.copy(sun);
    this.uniforms.sunlight.value.copy(light);
    this.uniforms.daylight.value = 1 - lamps * .81;
  }

  setSkyReflection(sky: CubeTexture) {
    this.uniforms.reflectedSky.value = sky;
    this.uniforms.useReflectedSky.value = 1;
  }

  setDetail(detail: number) {
    this.uniforms.waveScale.value = detail === 0 ? .55 : 1;
    (this.group.children[1] as Mesh).geometry = detail === 0 ? this.nearLow : this.nearHigh;
  }
}
