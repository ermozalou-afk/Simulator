import {
  ACESFilmicToneMapping, Color, CubeCamera, HalfFloatType, MathUtils, Mesh,
  PCFSoftShadowMap, PerspectiveCamera, PMREMGenerator, Scene, SRGBColorSpace,
  Vector2, Vector3, WebGLCubeRenderTarget, type Material, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { World } from './world';

export const qualities = ['low', 'medium', 'high', 'ultra', 'auto'] as const;
export type Quality = typeof qualities[number];
export const times = ['golden', 'midday', 'dusk', 'night'] as const;
export type TimeOfDay = typeof times[number];

export const timeNames: Record<TimeOfDay,string> = {
  golden: 'Golden Hour', midday: 'Midday', dusk: 'Dusk', night: 'Night',
};

const qualityProfiles = {
  auto: { ratio: .85, cascades: 0, shadowSize: 0, ao: 0 },
  low: { ratio: 1, cascades: 0, shadowSize: 0, ao: 0 },
  medium: { ratio: 1.25, cascades: 3, shadowSize: 1024, ao: 0 },
  high: { ratio: 1.5, cascades: 3, shadowSize: 1536, ao: .5 },
  ultra: { ratio: 1.65, cascades: 4, shadowSize: 2048, ao: 1 },
} satisfies Record<Quality, { ratio: number; cascades: number; shadowSize: number; ao: number }>;

const lighting = {
  golden: { elevation: .19, azimuth: -2.40, direct: '#ffd0a0', fog: '#b28f81', sky: '#bed5ec', ground: '#8f765c', sun: 2.45, bounce: 1.1, exposure: .88, turbidity: 5.4, rayleigh: 1.4, mie: .008, lamps: .32 },
  midday: { elevation: 1.02, azimuth: -1.78, direct: '#fff2dd', fog: '#a5becc', sky: '#d8eaff', ground: '#7a765e', sun: 2.65, bounce: 1.3, exposure: .96, turbidity: 2.0, rayleigh: 2.1, mie: .004, lamps: 0 },
  dusk: { elevation: .025, azimuth: -2.54, direct: '#faba9b', fog: '#706479', sky: '#9e9ee6', ground: '#4f4658', sun: .45, bounce: .85, exposure: .97, turbidity: 5.8, rayleigh: 1.4, mie: .007, lamps: .94 },
  night: { elevation: -.18, azimuth: -2.70, direct: '#97aee9', fog: '#202e4c', sky: '#7894dc', ground: '#36364e', sun: .12, bounce: .43, exposure: 1.05, turbidity: 2.3, rayleigh: .52, mie: .001, lamps: 1 },
} satisfies Record<TimeOfDay, {
  elevation: number; azimuth: number; direct: string; fog: string; sky: string; ground: string;
  sun: number; bounce: number; exposure: number; turbidity: number; rayleigh: number; mie: number; lamps: number;
}>;

const grade = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `
    varying vec2 uvScreen;
    void main() {
      uvScreen = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 uvScreen;
    void main() {
      vec4 source = texture2D(tDiffuse, uvScreen);
      vec2 edge = (uvScreen - .5) * 2.0;
      float shade = 1.0 - smoothstep(.3, 1.35, dot(edge, edge)) * .13;
      vec3 color = source.rgb;
      float luma = dot(color, vec3(.2126, .7152, .0722));
      color = mix(vec3(luma), color, 1.045);
      gl_FragColor = vec4(max(color, vec3(0.0)) * shade, source.a);
    }
  `,
};

class ScaledAO extends GTAOPass {
  scale = .5;

  override setSize(width: number, height: number) {
    super.setSize(Math.max(1, Math.floor(width * this.scale)), Math.max(1, Math.floor(height * this.scale)));
  }
}

export class Graphics {
  private readonly sky = new Sky();
  private readonly reflectionSky = new Sky();
  private readonly reflectionScene = new Scene();
  private readonly sun = new Vector3();
  private readonly shadowCamera = new PerspectiveCamera(69, 1, .12, 18000);
  private readonly registered = new Map<Material, {
    compile: Material['onBeforeCompile'];
    cacheKey: Material['customProgramCacheKey'];
  }>();
  private csm?: CSM;
  private composer?: EffectComposer;
  private reflection?: WebGLRenderTarget;
  private skyCube?: WebGLCubeRenderTarget;
  private skyCapture?: CubeCamera;
  private pmrem?: PMREMGenerator;
  private width = 1;
  private height = 1;
  private quality: Quality = 'low';
  private time: TimeOfDay = 'golden';

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly world: World,
  ) {
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.type = PCFSoftShadowMap;
    this.sky.scale.setScalar(17_500);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -20;
    this.sky.material.depthWrite = false;
    this.reflectionSky.scale.setScalar(45);
    for (const sky of [this.sky, this.reflectionSky]) {
      sky.material.uniforms.nightBlend = { value: 0 };
      sky.material.fragmentShader = 'uniform float nightBlend;\n' + sky.material.fragmentShader.replace(
        '#include <tonemapping_fragment>', `
          vec3 moonlight = mix(vec3(.015,.020,.041), vec3(.005,.010,.030),
            smoothstep(.02,.78,normalize(vWorldPosition - cameraPosition).y));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, moonlight, nightBlend);
          #include <tonemapping_fragment>
        `);
    }
    this.reflectionScene.add(this.reflectionSky);
    scene.add(this.sky);
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.shadowCamera.aspect = this.camera.aspect;
    this.shadowCamera.updateProjectionMatrix();
    this.csm?.updateFrustums();
    this.sizeRenderer();
  }

  private autoScale = .85;
  private averageFrame = 1 / 30;
  private adjustment = 0;

  private sizeRenderer() {
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality === 'auto' ? this.autoScale : qualityProfiles[this.quality].ratio);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.composer?.setPixelRatio(ratio);
    this.composer?.setSize(this.width, this.height);
  }

  setQuality(requested: Quality): Quality {
    this.disposePasses();
    this.disposeShadows();
    this.quality = requested !== 'low' && requested !== 'auto' && !this.renderer.extensions.has('EXT_color_buffer_float') ? 'low' : requested;
    try {
      if (this.quality !== 'low' && this.quality !== 'auto') {
        this.configureShadows();
        this.configurePasses();
      }
    } catch (error) {
      console.warn('Post-processing could not start', error);
      this.disposePasses();
      this.disposeShadows();
      this.quality = 'low';
    }
    this.renderer.shadowMap.enabled = !!this.csm;
    this.world.sunlight.visible = !this.csm;
    this.world.sunlight.castShadow = false;
    this.sizeRenderer();
    this.world.setGraphicsDetail(this.quality === 'low' || this.quality === 'auto' ? 0 : this.quality === 'medium' ? 1 : 2);
    this.updateSkyBackground();
    return this.quality;
  }

  setTime(time: TimeOfDay) {
    this.time = time;
    const profile = lighting[time];
    this.sun.set(Math.cos(profile.azimuth) * Math.cos(profile.elevation), Math.sin(profile.elevation),
      Math.sin(profile.azimuth) * Math.cos(profile.elevation));
    for (const sky of [this.sky, this.reflectionSky]) {
      const uniforms = sky.material.uniforms;
      uniforms.sunPosition.value.copy(this.sun);
      uniforms.turbidity.value = profile.turbidity;
      uniforms.rayleigh.value = profile.rayleigh;
      uniforms.mieCoefficient.value = profile.mie;
      uniforms.mieDirectionalG.value = .78;
      uniforms.nightBlend.value = time === 'night' ? .92 : 0;
    }
    const direction = this.sun.y < .12 ? new Vector3(this.sun.x, .14, this.sun.z).normalize() : this.sun;
    this.world.sunlight.position.copy(direction).multiplyScalar(600);
    this.world.sunlight.target.position.set(0, 0, 0);
    this.world.sunlight.color.set(profile.direct);
    this.world.sunlight.intensity = profile.sun;
    this.world.ambientLight.color.set(profile.sky);
    this.world.ambientLight.groundColor.set(profile.ground);
    this.world.ambientLight.intensity = profile.bounce;
    this.renderer.toneMappingExposure = profile.exposure;
    this.world.setAtmosphere(new Color(profile.fog), direction, new Color(profile.direct), profile.lamps);
    this.updateCascadeLights();
    this.bakeReflections();
  }

  private bakeReflections() {
    if (!this.renderer.extensions.has('EXT_color_buffer_float')) return;
    try {
      this.pmrem ??= new PMREMGenerator(this.renderer);
      this.skyCube ??= new WebGLCubeRenderTarget(128, { type: HalfFloatType });
      this.skyCapture ??= new CubeCamera(.1, 100, this.skyCube);
      this.skyCapture.update(this.renderer, this.reflectionScene);
      const next = this.pmrem.fromCubemap(this.skyCube.texture);
      this.world.setSkyReflection(this.skyCube.texture);
      this.updateSkyBackground();
      this.scene.environment = next.texture;
      this.scene.environmentIntensity = this.time === 'night' ? .34 : .65;
      this.reflection?.dispose();
      this.reflection = next;
    } catch (error) {
      console.warn('Sky reflection texture could not be generated', error);
    }
  }

  private updateSkyBackground() {
    const cube = (this.quality === 'low' || this.quality === 'auto') ? this.skyCube?.texture : undefined;
    this.scene.background = cube ?? null;
    this.sky.visible = !cube;
  }

  private configureShadows() {
    const { cascades, shadowSize } = qualityProfiles[this.quality];
    this.csm = new CSM({
      camera: this.shadowCamera, parent: this.scene, cascades, shadowMapSize: shadowSize,
      maxFar: this.quality === 'ultra' ? 3000 : 2100, mode: 'practical', lightIntensity: 1,
      shadowBias: -.000025,
    });
    this.csm.fade = true;
    this.csm.updateFrustums();
    for (const light of this.csm.lights) light.shadow.normalBias = .045;
    this.updateCascadeLights();
    this.registerShadows();
  }

  private updateCascadeLights() {
    if (!this.csm) return;
    const profile = lighting[this.time];
    this.csm.lightDirection.copy(this.world.sunlight.position).normalize().negate();
    for (const light of this.csm.lights) {
      light.color.set(profile.direct);
      light.intensity = profile.sun;
    }
  }

  private registerShadows() {
    const csm = this.csm;
    if (!csm) return;
    this.scene.traverse(object => {
      if (!(object instanceof Mesh) || !object.receiveShadow) return;
      const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (this.registered.has(material)) continue;
        const previous = material.onBeforeCompile;
        const previousCacheKey = material.customProgramCacheKey;
        const programKey = material.customProgramCacheKey();
        this.registered.set(material, { compile: previous, cacheKey: previousCacheKey });
        csm.setupMaterial(material);
        material.customProgramCacheKey = () => programKey + '|alder-csm:' + csm.cascades;
        const shadowHook = material.onBeforeCompile;
        material.onBeforeCompile = function (shader, renderer) {
          previous.call(this, shader, renderer);
          shadowHook.call(this, shader, renderer);
        };
        material.needsUpdate = true;
      }
    });
  }

  private configurePasses() {
    const target = new EffectComposer(this.renderer);
    this.composer = target;
    target.addPass(new RenderPass(this.scene, this.camera));
    const { ao } = qualityProfiles[this.quality];
    if (ao) {
      const contact = new ScaledAO(this.scene, this.camera, this.width, this.height);
      contact.scale = ao;
      contact.blendIntensity = .42;
      contact.updateGtaoMaterial({ radius: 2, thickness: .55, distanceFallOff: .72, samples: 12 });
      target.addPass(contact);
      target.addPass(new UnrealBloomPass(new Vector2(this.width, this.height), .23, .42, 1.3));
    }
    target.addPass(new ShaderPass(grade));
    target.addPass(new SMAAPass());
    target.addPass(new OutputPass());
  }

  private disposePasses() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.composer = undefined;
  }

  private disposeShadows() {
    if (!this.csm) return;
    const lights = [...this.csm.lights];
    this.csm.remove();
    this.csm.dispose();
    for (const light of lights) light.shadow.dispose();
    for (const [material, { compile, cacheKey }] of this.registered) {
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = cacheKey;
      material.needsUpdate = true;
    }
    this.registered.clear();
    this.csm = undefined;
  }

  render(delta: number) {
    if (this.quality === 'auto' && delta > 0) {
      this.averageFrame += (delta - this.averageFrame) * .06;
      this.adjustment += delta;
      if (this.adjustment >= 2.5) {
        const next = MathUtils.clamp(this.autoScale + (this.averageFrame > .038 ? -.10 : this.averageFrame < .025 ? .05 : 0), .45, 1);
        if (next !== this.autoScale) { this.autoScale = next; this.sizeRenderer(); }
        this.adjustment = 0;
      }
    }
    this.sky.position.copy(this.camera.position);
    if (this.csm) {
      this.shadowCamera.position.copy(this.camera.position);
      this.shadowCamera.quaternion.copy(this.camera.quaternion);
      this.shadowCamera.updateMatrixWorld();
      this.csm.update();
    }
    if (this.composer) this.composer.render(MathUtils.clamp(delta, 0, .1));
    else this.renderer.render(this.scene, this.camera);
  }
}
