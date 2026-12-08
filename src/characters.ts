import { Bone, Box3, Group, MathUtils, Material, Mesh, Quaternion, SkinnedMesh, Vector3 } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { readPreference, savePreference } from './controls'
import { makeHumanVisual } from './models'

export const castIds = ['M1', 'M2', 'M3', 'M4', 'M5', 'F1', 'F2', 'F3', 'F4', 'F5'] as const
export type CastId = typeof castIds[number]
const heights = [1.78, 1.70, 1.86, 1.74, 1.81, 1.68, 1.58, 1.77, 1.63, 1.72]
export const heightOf = (id: CastId) => heights[castIds.indexOf(id)]
const asset = (id: CastId, extension: string) => import.meta.env.BASE_URL + 'cast/' + id + '.' + extension
const models = new Map<CastId, Promise<Group>>()

function loadModel(id: CastId) {
  let model = models.get(id)
  if (!model) {
    model = import('three/addons/loaders/GLTFLoader.js')
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(asset(id, 'glb')))
      .then(gltf => gltf.scene)
    models.set(id, model)
    model.catch(() => models.delete(id))
  }
  return model
}

export function avatarPicker(onSelect: (id: CastId) => void) {
  const panel = document.querySelector<HTMLElement>('#avatar-picker')!
  const options = panel.querySelector<HTMLElement>('.avatar-options')!
  let selected = readPreference('avatar', castIds, 'M1')
  for (const id of castIds) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.avatar = id
    const img = new Image(144, 174)
    img.src = asset(id, 'webp')
    img.alt = ''
    button.append(img, id)
    button.setAttribute('aria-pressed', String(id === selected))
    button.setAttribute('aria-label', id + ', ' + Math.round(heightOf(id) * 100) + ' centimeters')
    button.addEventListener('click', () => {
      selected = id
      savePreference('avatar', id)
      for (const element of options.querySelectorAll('button')) element.setAttribute('aria-pressed', String(element === button))
      onSelect(id)
    })
    options.append(button)
  }
  document.querySelectorAll<HTMLButtonElement>('[data-avatar-open]').forEach(button => button.addEventListener('click', () => {
    panel.hidden = !panel.hidden
    if (!panel.hidden) options.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
  }))
  return selected
}

const pitchAxis = new Vector3(1, 0, 0)
const spreadAxis = new Vector3(0, 0, 1)
const delta = new Quaternion()

type StridePose = readonly [phase: number, thigh: number, knee: number, ankle: number]

const walk: readonly StridePose[] = [
  [0, .39, -.13, .11],
  [.14, .23, -.28, -.02],
  [.34, -.15, -.17, -.08],
  [.52, -.37, -.33, -.30],
  [.65, -.13, -1.03, -.09],
  [.79, .37, -.77, .05],
  [1, .39, -.13, .11],
]

const sprint: readonly StridePose[] = [
  [0, .67, -.32, .08],
  [.14, .15, -.52, -.26],
  [.33, -.50, -.44, -.41],
  [.47, -.71, -.78, -.33],
  [.62, -.08, -1.88, -.26],
  [.76, 1.04, -1.29, .10],
  [1, .67, -.32, .08],
]

function stridePose(poses: readonly StridePose[], phase: number): [number, number, number] {
  const end = poses.findIndex(pose => pose[0] > phase)
  const from = poses[end - 1], to = poses[end]
  const ratio = (phase - from[0]) / (to[0] - from[0])
  const mix = ratio * ratio * (3 - 2 * ratio)
  return [MathUtils.lerp(from[1], to[1], mix), MathUtils.lerp(from[2], to[2], mix), MathUtils.lerp(from[3], to[3], mix)]
}

export class CharacterVisual {
  readonly group = new Group()
  readonly fallback = makeHumanVisual()
  private model?: Group
  private id?: CastId
  private joints = new Map<string, { bone: Bone; rest: Quaternion; pitch: Vector3; spread: Vector3 }>()
  private floor = 0
  private lastTime = 0
  private phase = 0
  private readonly footPosition = new Vector3()
  private readonly rootPosition = new Vector3()

  constructor(private readonly crew = false) {
    this.group.add(this.fallback.group)
  }

  async select(id: CastId) {
    if (this.id === id && this.model) return
    this.id = id
    const source = await loadModel(id)
    if (this.id !== id) return
    const model = clone(source) as Group
    model.rotation.y = Math.PI
    model.updateMatrixWorld(true)
    this.floor = -new Box3().setFromObject(model).min.y
    model.position.y = this.floor
    this.joints.clear()
    model.traverse(object => {
      if (object instanceof Mesh) {
        object.castShadow = true
        object.receiveShadow = true
        if (object instanceof SkinnedMesh) object.frustumCulled = false
        if (this.crew && object.name.startsWith('Outfit') && !Array.isArray(object.material)) {
          const material = (object.material as Material).clone()
          material.onBeforeCompile = shader => {
            shader.vertexShader = 'varying float uniformHeight;\n' + shader.vertexShader.replace(
              '#include <begin_vertex>', '#include <begin_vertex>\nuniformHeight = position.y;')
            shader.fragmentShader = 'varying float uniformHeight;\n' + shader.fragmentShader.replace(
              '#include <color_fragment>', `#include <color_fragment>
                float workHeight = uniformHeight / ${heightOf(id).toFixed(3)};
                if (workHeight > .55 && workHeight < .82) {
                  float stripe = step(.624, workHeight) * (1.0-step(.65, workHeight));
                  diffuseColor.rgb = mix(vec3(.96,.41,.023), vec3(.79,.82,.77), stripe);
                }`)
          }
          object.material = material
        }
      }
      if (!(object instanceof Bone)) return
      const axisTransform = object.getWorldQuaternion(new Quaternion()).invert()
      this.joints.set(object.name, {
        bone: object, rest: object.quaternion.clone(),
        pitch: pitchAxis.clone().applyQuaternion(axisTransform), spread: spreadAxis.clone().applyQuaternion(axisTransform),
      })
    })
    this.model?.removeFromParent()
    this.model = model
    this.group.add(model)
    this.fallback.group.visible = false
    this.group.userData.avatar = id
  }

  setDetail(high: boolean) {
    if (this.model) this.model.visible = high
    this.fallback.group.visible = !this.model || !high
  }

  private pose(name: string, pitch: number, spread = 0) {
    const joint = this.joints.get(name)
    if (!joint) return
    joint.bone.quaternion.copy(joint.rest).multiply(delta.setFromAxisAngle(joint.pitch, pitch))
    if (spread) joint.bone.quaternion.multiply(delta.setFromAxisAngle(joint.spread, spread))
  }

  animate(speed: number, time: number, swimming = false, vertical = 0) {
    if (!this.model?.visible) {
      this.fallback.animate(speed, time, swimming)
      return
    }
    const dt = MathUtils.clamp(time - this.lastTime, 0, .1)
    this.lastTime = time
    const running = MathUtils.smoothstep(speed, 2.6, 5.4)
    const pace = MathUtils.smoothstep(speed, .12, 1.65)
    const strideLength = MathUtils.lerp(1.48, 2.75, running) * (this.id ? heightOf(this.id) / 1.78 : 1)
    this.phase = (this.phase + dt * speed / strideLength) % 1
    const stroke = time * (speed < .25 ? 4.1 : 5.55)
    const dive = swimming ? MathUtils.smoothstep(-vertical, .1, 1.5) : 0
    const rise = swimming ? MathUtils.smoothstep(vertical, .08, 1.35) : 0
    const forwardSwim = swimming ? MathUtils.smoothstep(speed, .4, 2.15) * (1 - rise * .75) : 0
    this.model.rotation.x = swimming ? -.12 - forwardSwim * .80 - dive * .48 + rise * .10 : -.28 * running
    this.model.position.y = this.floor + (swimming ? -.13 + .026 * Math.sin(stroke) : 0)
    this.pose('head', swimming ? .10 + forwardSwim * .24 - dive * .08 : .16 * running + .016 * Math.sin(time * 1.7))
    this.pose('torso', swimming ? -.05 : -.07 * running)
    let lowestFoot = Infinity
    this.group.getWorldPosition(this.rootPosition)
    for (const side of ['L', 'R']) {
      const sign = side === 'L' ? -1 : 1
      const phase = (this.phase + (side === 'L' ? 0 : .5)) % 1
      const swing = Math.cos(phase * Math.PI * 2)
      if (swimming) {
        const sweep = Math.sin(stroke + sign * .55)
        const pull = .5 + .5 * Math.cos(stroke + sign * .55)
        const kick = Math.sin(stroke * 1.45 + sign * 1.6)
        this.pose('arm' + side, .22 + (rise * .31 + .37) * sweep + 1.24 * dive * pull + forwardSwim * .44,
          sign * (.26 + .34 * (1 - pull) + rise * .42 * (1 - pull)))
        this.pose('fore' + side, .14 + (.76 + dive * .19) * (1 - pull))
        this.pose('leg' + side, .27 * kick + dive * .42 * pull, sign * (.04 + rise * .13) * pull)
        this.pose('shin' + side, -.25 - Math.max(0, kick) * (.46 + .25 * dive))
        this.pose('foot' + side, -.31 + .13 * kick)
      } else {
        const [walkThigh, walkKnee, walkAnkle] = stridePose(walk, phase)
        const [runThigh, runKnee, runAnkle] = stridePose(sprint, phase)
        this.pose('leg' + side, MathUtils.lerp(walkThigh, runThigh, running) * pace)
        this.pose('shin' + side, MathUtils.lerp(walkKnee, runKnee, running) * pace)
        this.pose('foot' + side, MathUtils.lerp(walkAnkle, runAnkle, running) * pace)
        const signaling = this.crew && side === 'R'
        this.pose('arm' + side, signaling ? 1.3 + .16 * Math.sin(time * 2.2)
          : (.11 - swing * MathUtils.lerp(.41, .81, running)) * pace, signaling ? .37 : -sign * .13)
        this.pose('fore' + side, .12 + running * (.75 - swing * .19) + .10 * pace)
        const ankle = this.joints.get('foot' + side)?.bone
        if (ankle) {
          ankle.getWorldPosition(this.footPosition)
          lowestFoot = Math.min(lowestFoot, this.footPosition.y - this.rootPosition.y)
        }
      }
    }
    if (!swimming && Number.isFinite(lowestFoot)) {
      const restAnkle = (this.id ? heightOf(this.id) : 1.78) * .055 + this.floor
      const suspension = Math.max(0, -Math.cos(this.phase * Math.PI * 4)) * .055 * running
      this.model.position.y += pace * MathUtils.clamp(restAnkle - lowestFoot, -.08, .08) + suspension
    }

  }
}

export function conditionRegion(bone: string): 'head' | 'torso' | 'arms' | 'legs' {
  if (bone === 'head') return 'head'
  if (bone.startsWith('arm') || bone.startsWith('fore')) return 'arms'
  if (/^(leg|shin|foot)/.test(bone)) return 'legs'
  return 'torso'
}
