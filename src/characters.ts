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

export class CharacterVisual {
  readonly group = new Group()
  readonly fallback = makeHumanVisual()
  private model?: Group
  private id?: CastId
  private joints = new Map<string, { bone: Bone; rest: Quaternion; pitch: Vector3; spread: Vector3 }>()
  private floor = 0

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
    const running = MathUtils.smoothstep(speed, 2.4, 5.3)
    const pace = Math.min(1, speed / 1.6)
    const phase = time * MathUtils.lerp(7.5, 12, running)
    const stroke = time * (swimming && speed < .2 ? 3.2 : 5.2)
    this.model.rotation.x = swimming ? -.42 - pace * .63 - vertical * .20 : -.12 * running
    this.model.position.y = this.floor + (swimming ? .035 * Math.sin(stroke) : .014 * pace * Math.abs(Math.sin(phase)))
    this.pose('head', swimming ? .25 : .02 * Math.sin(time * 1.7))
    this.pose('torso', .015 * Math.sin(time * 2.1))
    for (const side of ['L', 'R']) {
      const sign = side === 'L' ? 1 : -1
      const step = Math.sin(phase) * sign
      const swim = Math.sin(stroke + sign * .9)
      this.pose('arm' + side, this.crew && side === 'R' ? -1.3 + .16 * Math.sin(time * 2.2)
        : swimming ? -.52 - swim * (.42 + pace * .55) - vertical * .14 : -.09 + step * pace * (.42 + .24 * running),
        this.crew && side === 'R' ? .37 : swimming ? sign * (.43 + .19 * Math.cos(stroke)) : 0)
      this.pose('fore' + side, swimming ? -.47 - .20 * swim : -.16 - running * .47)
      this.pose('leg' + side, swimming ? swim * .33 : -step * pace * (.43 + .23 * running))
      this.pose('shin' + side, swimming ? .25 + .22 * swim : Math.max(0, step) * pace * (.55 + .52 * running))
      this.pose('foot' + side, swimming ? -.24 : .13 * step * pace)
    }
  }
}

export function conditionRegion(bone: string): 'head' | 'torso' | 'arms' | 'legs' {
  if (bone === 'head') return 'head'
  if (bone.startsWith('arm') || bone.startsWith('fore')) return 'arms'
  if (/^(leg|shin|foot)/.test(bone)) return 'legs'
  return 'torso'
}
