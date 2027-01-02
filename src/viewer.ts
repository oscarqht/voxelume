import { creatureEditor } from './creature-editor.ts'
import { circuitPanel } from './circuit-panel.ts'
import { bindInventories } from './inventory-view.ts'
import { refraction } from './refraction.ts'
import { atmosphere, solar } from './atmosphere.ts'
import { lavaShader } from './lava.ts'
import { markers } from './markers.ts'
import { emptyGuide, type PlacementGuide } from './placement.ts'
import { hinges } from './hinges.ts'
import { exploration } from './explore.ts'
import { fallingLeaves } from './leaves.ts'
import type { World } from './movement.ts'
import * as T from 'three'
import { AnchoredOrbitControls, OrbitCamera, orbitDoubleTap } from './orbit-anchor.ts'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { surfaces, type Pack } from './textures.ts'
import { simulate } from './fluids.ts'
import { ghostExterior } from './xray.ts'
import { mesh, stride, type Batch } from './mesh.ts'
import { fitOrbitProjection, orbitCapture, rotationSize, type RotationPath } from './orbit-capture.ts'

// The directional camera spans 72 units across and 235 in depth, regardless
// of orbit/walk scale. Keep hardware depth comparisons and the existing map.
const softShadows = `
#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
  float softShadow(sampler2DShadow mapDepth, vec2 mapSize, float intensity,
                   float bias, float radius, vec4 coord) {
    vec3 p = coord.xyz / coord.w;
    p.z += bias;
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
    float angle = PI2 * interleavedGradientNoise(gl_FragCoord.xy);
    #ifdef SHADOW_FLOOR
      float gap = length(max(abs(floorPoint) - halfFootprint, vec2(0.0)));
      float strength = 1.0 - smoothstep(1.0, 40.0, gap);
      if (strength <= 0.0) return 1.0;
      float spread = radius / mapSize.x + gap * .105 / 72.0;
      const int taps = 24;
    #else
      // Probe toward the light at increasing depths. A nearby blocker stops
      // occluding quickly; a distant one warrants a wider filter.
      float gap = 0.0;
      for (int i = 0; i < 8; i++) {
        float d = (float(i) + .5) * 2.0;
        vec2 uv = p.xy + vogelDiskSample(i, 8, angle) * .006;
        gap += 2.0 * (1.0 - texture(mapDepth, vec3(uv, p.z - d / 235.0)));
      }
      float strength = 1.0 - .24 * smoothstep(1.0, 16.0, gap);
      float spread = radius / mapSize.x + gap * .035 / 72.0;
      const int taps = 12;
    #endif
    float shade = 0.0;
    for (int i = 0; i < taps; i++) {
      vec2 offset = vogelDiskSample(i, taps, angle) * spread;
      shade += 1.0 - texture(mapDepth, vec3(p.xy + offset, p.z));
    }
    return 1.0 - intensity * strength * shade / float(taps);
  }
  #define getShadow softShadow
#endif
`

const directions = [
  [0.57, 0.5, 1],
  [0, 0, 1],
  [1, 0, 0],
  [0, 1, 0.0001],
  [1, 1, 1],
]
function geometry(vertices: Float32Array) {
  const g = new T.BufferGeometry(),
    buf = new T.InterleavedBuffer(vertices, stride)
  for (const [name, size, offset] of [
    ['position', 3, 0],
    ['normal', 3, 3],
    ['color', 3, 6],
    ['uv', 2, 9],
    ['shade', 1, 11],
    ['spill', 1, 12],
    ['flow', 1, 13],
  ] as const)
    g.setAttribute(name, new T.InterleavedBufferAttribute(buf, size, offset))
  const index = new Uint16Array((buf.count / 4) * 6)
  for (let i = 0, j = 0; i < buf.count; i += 4, j += 6) index.set([i, i + 1, i + 2, i, i + 2, i + 3], j)
  g.setIndex(new T.BufferAttribute(index, 1))
  return g
}

export function viewer(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
  const windTime = { value: 0 }
  let hasWind = false
  const clock = { value: 0 }, packedLava = { value: false }
  let simulation: ReturnType<typeof simulate<World>>, nextTick = 0, nextWave = 0
  const drawMarkers = markers(overlay)
  let guide: PlacementGuide | undefined
  let heading = 0,
    guideTop = 0,
    guideLeft = 0
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.toneMapping = T.NeutralToneMapping
  const scene = new T.Scene(),
    model = new T.Group(),
    sun = new T.DirectionalLight(),
    hemi = new T.HemisphereLight()
  const sky = atmosphere(scene, model, renderer)
  const camera = new OrbitCamera(31, 1, 0.025, 5000)
  const controls = new AnchoredOrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.14
  controls.autoRotateSpeed = 0.75
  controls.minDistance = 0.2
  controls.maxDistance = 1500
  let tiles: string[] = [], pack: Pack = new Map()
  const occlusion = { value: 1 }
  const builtInGrain = { value: true }
  const optics = refraction(renderer, scene, clock)
  const materials = [0, 1, 2, 3].map((group) => {
    const m = new T.MeshStandardMaterial({
      vertexColors: true,
      alphaTest: group === 0 || group === 3 ? 0.38 : 0,
      roughness: [0.78, 0.17, 0.22, 0.65][group],
      transparent: group === 1 || group === 2,
      opacity: [1, 0.85, 0.8, 1][group],
      side: group === 2 ? T.DoubleSide : T.FrontSide,
      depthWrite: group !== 1,
    })
    m.onBeforeCompile = (shader) => {
      shader.uniforms.waveTime = clock
      shader.uniforms.occlusion = occlusion
      shader.vertexShader =
        'attribute float flow; varying float phase; attribute float shade; attribute float spill; varying float glow; uniform float occlusion;\n' +
        shader.vertexShader.replace(
          '#include <color_vertex>',
          '#include <color_vertex>\nphase=flow; glow=spill; vColor.rgb *= mix(1.0,shade,occlusion);',
        )
      shader.fragmentShader =
        'varying float glow; varying float phase; uniform float waveTime;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `if (glow < 0.0) {
             float flicker = 1.0 + .045*sin(waveTime*2.3) + .025*sin(waveTime*4.7);
             outgoingLight += (diffuseColor.rgb + .045) * vec3(3.6,.83,.075) * (-glow) * flicker;
           } else outgoingLight += diffuseColor.rgb * vec3(1.75,.58,.13)*glow;
           #include <opaque_fragment>`,
        )
      if (group === 0) {
        shader.uniforms.windTime = windTime
        shader.uniforms.builtInGrain = builtInGrain
        // Project in model space, independent of atlas UVs and batch boundaries.
        shader.vertexShader = 'uniform float windTime; varying vec2 grainUV;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', `#include <begin_vertex>
          if (flow > .5) {
            // A broad travelling breeze plus a shorter ripple, continuous across voxel edges.
            float breeze = sin(1.45 * windTime - dot(position, vec3(.46, .28, .32)));
            float ripple = sin(3.2 * windTime + dot(position, vec3(-1.1, .83, .67)));
            transformed.xz += vec2(.065, .036) * breeze + vec2(.018, -.014) * ripple;
            transformed.y += .016 * ripple;
          }
          grainUV = abs(normal.y) > .5 ? position.xz : vec2(position.x + position.z, position.y);`)
        shader.fragmentShader = `
          uniform bool builtInGrain;
          varying vec2 grainUV;
          float grainHash(vec2 cell) {
            vec3 p = fract(cell.xyx * vec3(.1031, .1030, .0973));
            p += dot(p, p.yzx + 33.33);
            return fract((p.x + p.y) * p.z) - .5;
          }
          float grainNoise(vec2 uv) {
            vec2 cell = floor(uv), f = smoothstep(0., 1., fract(uv));
            return mix(mix(grainHash(cell), grainHash(cell + vec2(1,0)), f.x),
                       mix(grainHash(cell + vec2(0,1)), grainHash(cell + vec2(1)), f.x), f.y);
          }
        ` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          vec2 footprint = fwidth(grainUV);
          float scale = max(footprint.x, footprint.y);
          if (builtInGrain && scale < .25) {
            float tone = .046 * grainNoise(grainUV * 3.7) * (1. - smoothstep(.08, .25, scale));
            if (scale < .032)
              tone += .16 * grainNoise(grainUV * 31.3) * (1. - smoothstep(.01, .032, scale));
            diffuseColor.rgb *= 1. + tone;
          }`)
      }
      if (group === 2)
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
          float wave = (phase - 4096.0) * 7.0 - waveTime * 4.5;
          outgoingLight *= 1.0 + 0.14*sin(wave) + 0.08*cos(wave*2.3);
          #include <opaque_fragment>`)
      if (group === 3) {
        shader.uniforms.packedLava = packedLava
        shader.vertexShader = 'varying vec2 lavaUV;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', `#include <begin_vertex>
          lavaUV = abs(normal.y) > .5 ? position.xz : vec2(position.x + position.z, position.y);`)
        shader.fragmentShader = lavaShader + shader.fragmentShader.replace('#include <opaque_fragment>', `
          if (phase != 0.0) {
            float t = floor(waveTime*12.0)/12.0;
            outgoingLight = packedLava ? diffuseColor.rgb * (1.55 + .12*sin(t*2.0)) : molten(t, phase);
          }
          #include <opaque_fragment>`)
      }
      if (group === 3)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          'totalEmissiveRadiance = diffuseColor.rgb * vec3(3.7,2.45,1.25);',
        )
      if (group === 2) Object.assign(shader.uniforms, optics.uniforms)
      sky.shade(shader, group)
      shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', softShadows)
    }
    m.customProgramCacheKey = () => `voxel-${group}`
    return m
  })
  const rim = new T.DirectionalLight(0xffecc9, 1.25)
  rim.position.set(3, 4, -5)
  // Only shadowed pixels contribute; keep the receiver out of model bounds and physics.
  const floor = new T.Mesh(
    new T.PlaneGeometry(),
    new T.ShadowMaterial({ opacity: 0.36, depthWrite: false }),
  )
  const halfFootprint = new T.Vector2()
  const floorSpan = { value: 1 }
  floor.material.onBeforeCompile = (shader) => {
    shader.uniforms.halfFootprint = { value: halfFootprint }
    shader.uniforms.floorSpan = floorSpan
    shader.vertexShader = 'varying vec2 floorPoint; uniform float floorSpan;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        floorPoint = position.xy * floorSpan;`)
    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', `
      #define SHADOW_FLOOR
      varying vec2 floorPoint;
      uniform vec2 halfFootprint;
      ${softShadows}`)
  }
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  floor.renderOrder = -1
  const foliage = new T.Group()
  let leaves: ReturnType<typeof fallingLeaves>, leafTime = 0
  scene.add(foliage, model, sun, hemi, rim, floor)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.radius = 1.5
  sun.shadow.bias = -0.00016
  const target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 2 })
  target.depthTexture = new T.DepthTexture(1, 1)
  const composer = new EffectComposer(renderer, target)
  const sunlight = sky.sunlight(sun)
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0, 0, 0)
  const pass = new RenderPass(scene, camera)
  composer.addPass(pass)
  composer.addPass(optics.underwater)
  composer.addPass(sunlight.pass)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())
  let dirty = true,
    last = 0
  const invalidate = () => {
    dirty = true
  }
  controls.addEventListener('change', invalidate)
  const explore = exploration(renderer, camera, () => orbitScale, () => {
    controls.enabled = explore.mode === 'orbit'
    pass.camera = controls.enabled ? camera : explore.camera
    setScale()
    lighting()
    canvas.dispatchEvent(new Event('modechange'))
  })
  scene.add(explore.rig)
  let doors: ReturnType<typeof hinges> | undefined
  const prompt = document.createElement('button')
  prompt.id = 'walk-action'
  prompt.hidden = true
  prompt.innerHTML = '<kbd>E</kbd><span></span>'
  document.getElementById('pov')!.append(prompt)
  const direction = new T.Vector3()
  function aimed() {
    if (!doors || doors.busy || explore.mode !== 'walk' || explore.presenting || document.querySelector('dialog[open]')) return
    const target = doors.target(explore.pos, explore.camera.getWorldDirection(direction))
    if (target !== undefined && !panel?.wired.has(target)) return target
  }
  function interact() {
    const i = aimed()
    if (i === undefined) return false
    doors!.toggle(i, explore.pos)
    return true
  }
  prompt.onclick = interact
  window.addEventListener('keydown', e => {
    if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.altKey || e.metaKey ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))) return
    if (interact()) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, true)
  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2 && interact()) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }, true)
  function bindDoors(batches: Batch[]) {
    doors?.bind(batches, model.children.map(child =>
      ((child as T.Mesh).geometry.getAttribute('position') as T.InterleavedBufferAttribute).data))
  }
  function remesh(batches: Batch[], ticking = false) {
    replaceMeshes(batches, ticking)
    bindDoors(batches)
  }
  let panel: ReturnType<typeof circuitPanel> | undefined
  let gridWorld: World | undefined, draftWorld: World | undefined
  const ghost = ghostExterior(model, materials[2])
  let xray = false
  function renderScene(normal = false, pipeline = composer, renderPass = pass) {
    const world = saved ? draftWorld : simulation?.world ?? gridWorld
    ghost(xray && !normal ? world : undefined)
    sky.frame(renderPass.camera, world, materials[2], false)
    const wet = sky.submerged.value
    const active = wet || (model.children.length < 32 && model.children.some(m => (m as T.Mesh).material === materials[2]))
    optics.prepare(renderPass.camera, materials[2], model.scale.x, wet, active)
    // The submerged pass reuses its depth capture instead of rendering twice.
    renderPass.enabled = !optics.underwater.enabled
    sunlight.prepare(renderPass.camera, pipeline.readBuffer.depthTexture)
    pipeline.render()
  }
  let capturing = false
  renderer.setAnimationLoop((time, frame) => {
    const dt = T.MathUtils.clamp((time - last) / 1000, 0, 0.08)
    last = time
    if (!capturing && !saved && (hasWind || leaves)) {
      leafTime += dt
      if (dirty || explore.presenting || leafTime >= 1 / 30) {
        windTime.value += leafTime
        leaves?.update(leafTime)
        leafTime = 0
        invalidate()
      }
    }
    if (!capturing && !saved && time >= nextWave && (simulation || model.children.some(m => (m as T.Mesh).material === materials[2]))) {
      clock.value = time / 1000
      nextWave = time + (simulation ? 50 : 100)
      if (simulation && time >= nextTick) {
        nextTick = time + 250
        if (simulation.step()) remesh(mesh(simulation.world), true)
      }
      invalidate()
    }
    if (controls.enabled) controls.update(dt)
    else if (explore.update(dt, frame)) invalidate()
    if (!capturing && doors?.step(dt, explore.pos)) {
      renderer.shadowMap.needsUpdate = true
      invalidate()
    }
    const target = aimed()
    prompt.hidden = target === undefined
    if (target !== undefined) {
      const text = doors!.open(target) ? 'Close' : 'Open'
      if (prompt.lastChild!.textContent !== text) prompt.lastChild!.textContent = text
    }
    if (explore.presenting) {
      // WebXR supplies its own per-eye framebuffers, projection and timing.
      sky.frame(explore.camera, simulation?.world ?? gridWorld, materials[2], true)
      optics.uniforms.useTransmission.value = false
      renderer.render(scene, explore.camera)
    } else if (dirty) {
      renderScene()
      if (controls.enabled && guide && !overlay.hidden)
        drawMarkers(renderer, camera, model, guide, heading)
      dirty = false
    }
  })
  let minutes = 720,
    azimuth = 332,
    view = 0,
    side = 0,
    w = 1,
    h = 1,
    offsetY = 0
  const center = new T.Vector3()
  const size = new T.Vector3()
  let orbitScale = 1
  function setScale() {
    const scale = controls.enabled ? orbitScale : 1
    model.scale.setScalar(scale)
    model.position.copy(center).multiplyScalar(-scale)
    creatures.group.scale.copy(model.scale)
    creatures.group.position.copy(model.position)
    foliage.scale.copy(model.scale)
    foliage.position.copy(model.position)
    const unit = scale / orbitScale,
      r = 36 * unit
    // Keep the receiver beyond the fade even for thin models at grazing angles.
    halfFootprint.set(size.x, size.z).multiplyScalar(orbitScale * .5)
    floorSpan.value = 2 * (Math.max(halfFootprint.x, halfFootprint.y) + 41)
    floor.scale.setScalar(floorSpan.value * unit)
    floor.position.y = -size.y * scale * 0.5 - 0.01 * unit
    Object.assign(sun.shadow.camera, {
      left: -r,
      right: r,
      top: r,
      bottom: -r,
      near: 5 * unit,
      far: 240 * unit,
    })
    sun.shadow.normalBias = 0.034 * unit
    sun.shadow.camera.updateProjectionMatrix()
  }
  function lighting() {
    const cycle = solar(minutes, azimuth)
    const { day, gold, key } = cycle
    sky.light(cycle)
    sun.position.copy(key).multiplyScalar((80 * model.scale.x) / orbitScale)
    sun.color.set(0x96baff).lerp(new T.Color(0xfff2d8), day).lerp(new T.Color(0xff994d), gold)
    sun.intensity = (1.12 + 2.32 * day + gold) * T.MathUtils.smoothstep(key.y, 0, .105)
    floor.material.opacity = .36 * T.MathUtils.smoothstep(key.y, 0, .105)
    hemi.color.set(0x718de3).lerp(new T.Color(0xd0e6ff), day)
    hemi.groundColor.set(0x826995).lerp(new T.Color(0xf5c8a3), day)
    hemi.intensity = .62 + day * 1.05
    rim.color.copy(hemi.color)
    rim.intensity = .23 + day * .48
    Object.assign(bloom, { strength: .34 - .2 * day, radius: .36, threshold: 1.1 + .3 * day })
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  function offset(exporting = false) {
    camera.setViewOffset(w, h, exporting ? 0 : (side - guideLeft) / 2, exporting ? 0 : offsetY, w, h)
    invalidate()
  }
  function frame() {
    if (overlay.hidden) return { x: ((w - side - guideLeft) * 0.89) / h, y: Math.max(0.43, (h - 152) / h) }
    const bottom = h < 450 ? 48 : w <= 940 ? 135 : 86
    const top = guideLeft ? 60 : Math.min(guideTop, h * 0.45)
    return {
      x: Math.max(100, w - side - guideLeft - 128) / h,
      y: Math.max(80, h - top - bottom - 90) / h,
      offset: (bottom - top) / 2,
    }
  }
  function fit(index = view, frameDraft = false) {
    view = index
    const forward = new T.Vector3(...directions[index]).normalize()
    // In perspective, start on the player's side of the selection.
    const placement = overlay.hidden ? undefined : guide
    if (index === 0 && placement?.feet) {
      if (placement.feet.x < 0) forward.x *= -1
      if (placement.feet.z < 0) forward.z *= -1
    }
    const right = new T.Vector3().crossVectors(camera.up, forward).normalize()
    const up = new T.Vector3().crossVectors(forward, right)
    const fov = Math.tan((camera.fov * Math.PI) / 360)
    const area = frame()
    const sx = fov * area.x,
      sy = fov * area.y
    // Fit exposed vertices in Orbit. Placement needs the occupied bounds,
    // plus the player, whose feet can be well outside the selection.
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      zmax = -Infinity
    const p = new T.Vector3()
    function include(point: T.Vector3) {
      point.sub(center).multiplyScalar(model.scale.x)
      const x = point.dot(right),
        y = point.dot(up),
        z = point.dot(forward)
      x0 = Math.min(x0, x - z * sx)
      x1 = Math.max(x1, x + z * sx)
      y0 = Math.min(y0, y - z * sy)
      y1 = Math.max(y1, y + z * sy)
      zmax = Math.max(zmax, z)
    }
    if (frameDraft) {
      // Reserve space for later operations without measuring the unbuilt area.
      for (let i = 0; i < 8; i++)
        include(p.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).multiply(size))
    } else if (placement) {
      for (const corner of placement.corners) include(p.copy(corner))
      if (placement.feet) {
        for (const x of [-0.5, 0.5])
          for (const z of [-0.5, 0.5])
            for (const y of [0, 1.8]) include(new T.Vector3(x, y, z).add(placement.feet))
      }
    } else {
      for (const child of model.children) {
        if (child.userData.beam) continue
        const pos = (child as T.Mesh).geometry.getAttribute('position')
        for (let i = 0; i < pos.count; i++) include(p.fromBufferAttribute(pos, i))
      }
    }
    if (!isFinite(x0)) return
    const distance = Math.max((x1 - x0) / (2 * sx), (y1 - y0) / (2 * sy), zmax + 1)
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = true
    cancelAnchorTap()
    camera.aimAtAnchor()
    controls.minDistance = .2
    controls.target.copy(right.multiplyScalar((x1 + x0) / 2)).addScaledVector(up, (y1 + y0) / 2)
    camera.position.copy(controls.target).addScaledVector(forward, distance)
    controls.maxDistance = Math.max(distance * 6, 250)
    camera.far = Math.max(5000, controls.maxDistance * 2)
    camera.updateProjectionMatrix()
    controls.update()
    invalidate()
  }
  function resize(reserved: number, placementTop: number, placementRight: number, chatWidth: number) {
    if (explore.presenting || !canvas.clientWidth || !canvas.clientHeight) return
    const previous = frame()
    const prev = Math.min(previous.x, previous.y)
    guideTop = placementTop
    overlay.hidden = !guideTop
    w = canvas.clientWidth
    h = canvas.clientHeight
    explore.camera.aspect = w / h
    explore.camera.updateProjectionMatrix()
    side = reserved
    guideLeft = chatWidth
    if (!overlay.hidden && h < 490 && w - side - placementRight > 195) {
      guideLeft = Math.max(chatWidth, placementRight)
    }
    const area = frame()
    offsetY = area.offset ?? (w < 740 ? 12 : 17)
    const pixels = !controls.enabled && matchMedia('(any-pointer: coarse)').matches ? 1400000 : 3200000
    const ratio = Math.min(window.devicePixelRatio, 2, Math.sqrt(pixels / (w * h)))
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    composer.setSize(Math.floor(w * ratio), Math.floor(h * ratio))
    offset()
    if (prev > 0 && model.children.length) {
      const k = prev / Math.min(area.x, area.y)
      camera.position.sub(controls.target).multiplyScalar(k).add(controls.target)
      controls.update()
    }
  }
  function dispose(children: T.Object3D[]) {
    for (const m of children) {
      if (m instanceof T.InstancedMesh) m.dispose()
      ;(m as T.Mesh).geometry.dispose()
    }
  }
  function applyTextures(keys: string[], overrides: Pack) {
    builtInGrain.value = overrides.size === 0
    packedLava.value = overrides.has('lava_still')
    const map = keys.length ? surfaces(keys, overrides) : null
    materials[0].map?.dispose()
    for (const material of materials) {
      material.map = map
      material.needsUpdate = true
    }
    tiles = keys
    pack = overrides
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  const beamMaterials = [
    new T.MeshBasicMaterial({ color: 0xf2ffff, toneMapped: false }),
    new T.MeshBasicMaterial({ color: 0x65faff, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }),
  ]
  function replaceMeshes(batches: Batch[], ticking = false) {
    const keys = batches[0]?.tiles ?? []
    if (!ticking || keys.length !== tiles.length || keys.some((key, i) => key !== tiles[i]))
      applyTextures(keys, pack)
    renderer.shadowMap.needsUpdate = true
    dispose(model.children)
    model.clear()
    const bounds = new T.Box3()
    const levels = new Map<number, number>()
    for (const { vertices, group, waterDepth, hinges } of batches) {
      // Exports retain the original buffers, including while a panel is moving.
      const g = geometry(hinges ? vertices.slice() : vertices)
      if (group === 2) {
        g.setAttribute('waterDepth', new T.BufferAttribute(waterDepth ?? new Uint8Array(vertices.length / stride), 1))
        for (let i = 0; i < vertices.length; i += stride * 4) {
          const y = vertices[i + 1]
          if (vertices[i + 4] > 0) levels.set(y, (levels.get(y) ?? 0) + 1)
        }
      }
      g.computeBoundingBox()
      bounds.union(g.boundingBox!)
      const m = new T.Mesh(g, materials[group])
      m.castShadow = group === 0 || group === 3
      m.receiveShadow = true
      model.add(m)
    }
    // Viewer-only light: keep it out of the build bounds and camera fit.
    const beams = batches[0]?.beams
    if (beams) {
      const height = Math.max(512, bounds.getSize(new T.Vector3()).length() * 2)
      beamMaterials.forEach((material, layer) => {
        const width = layer ? 0.55 : 0.26
        const light = new T.InstancedMesh(new T.BoxGeometry(width, height, width), material, beams.length)
        const matrix = new T.Matrix4()
        beams.forEach(([x, y, z], i) => light.setMatrixAt(i, matrix.makeTranslation(x, y + height / 2, z)))
        light.userData.beam = true
        model.add(light)
      })
    }
    const pool = model.children.find(m => (m as T.Mesh).material === materials[2])
    if (pool) pool.userData.level = [...levels].sort((a, b) => b[1] - a[1])[0]?.[0]
    invalidate()
    return bounds
  }

  // Keep the committed geometry and physics grid until the final file succeeds.
  function snapshot() {
    return { tiles, children: model.children.slice(), center: center.clone(), size: size.clone(),
      position: camera.position.clone(), orientation: camera.quaternion.clone(), anchor: camera.anchor,
      target: controls.target.clone(), minDistance: controls.minDistance, maxDistance: controls.maxDistance,
      orbitScale, view, guide }
  }
  let saved: ReturnType<typeof snapshot> | undefined
  const creatures = creatureEditor(canvas, model, () => pass.camera, () => {
    renderer.shadowMap.needsUpdate = true
    invalidate()
  })
  scene.add(creatures.group)
  bindInventories(canvas, model, () => pass.camera, () => saved ? draftWorld : panel?.inventoryWorld ?? gridWorld)
  const anchorRay = new T.Raycaster(), anchorCursor = new T.Vector2(), eyePoint = new T.Vector3()
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    anchorCursor.set(2 * (x - rect.left) / rect.width - 1, 1 - 2 * (y - rect.top) / rect.height)
    camera.updateMatrixWorld()
    model.updateWorldMatrix(true, true)
    anchorRay.setFromCamera(anchorCursor, camera)
    return anchorRay.intersectObjects(model.children.filter(child => child.visible && !child.userData.beam), false)
      .find(({ point }) => {
        const depth = -eyePoint.copy(point).applyMatrix4(camera.matrixWorldInverse).z
        return depth >= camera.near && depth <= camera.far
      })
  }
  const cancelAnchorTap = orbitDoubleTap(canvas, e => !!gridWorld && !saved && !capturing &&
    controls.enabled && !explore.presenting && !creatures.active &&
    !document.pointerLockElement && !document.querySelector('dialog[open]') &&
    (e.pointerType === 'touch' ? controls.touches.ONE === T.TOUCH.ROTATE : controls.mouseButtons.LEFT === T.MOUSE.ROTATE), (x, y) => {
    const hit = pick(x, y)
    if (!hit) return
    // Finish any old gesture inertia before framing the new pivot.
    controls.enableDamping = false
    controls.update(0)
    controls.enableDamping = true
    // Slide the camera parallel to the screen, retaining heading and depth.
    // Unproject through the actual canvas center, including panel view offsets.
    const depth = eyePoint.copy(hit.point).project(camera).z
    camera.position.add(hit.point).sub(eyePoint.set(0, 0, depth).unproject(camera))
    camera.aimAtAnchor(hit.point)
    controls.target.copy(hit.point)
    const distance = camera.position.distanceTo(hit.point)
    controls.minDistance = Math.min(.2, distance)
    controls.maxDistance = Math.max(controls.maxDistance, distance)
    controls.update(0)
    invalidate()
  }, (x, y) => {
    if (!panel?.press || !gridWorld || explore.mode !== 'orbit') return false
    const hit = pick(x, y)
    if (!hit?.face) return false
    const { width, height, length } = gridWorld
    const p = model.worldToLocal(hit.point).addScaledVector(hit.face.normal, -.0001)
    p.add(new T.Vector3(width / 2, height / 2, length / 2)).floor()
    if (p.x < 0 || p.x >= width || p.y < 0 || p.y >= height || p.z < 0 || p.z >= length) return false
    return panel.press(p.x + width * (p.z + length * p.y))
  })
  function clearStage() {
    if (saved) return
    cancelAnchorTap()
    explore.setMode('orbit')
    creatures.group.visible = false
    saved = snapshot()
    guide = emptyGuide
    foliage.visible = false
    model.clear()
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  function draft(world: World & { batches: Batch[] }, placement: PlacementGuide, refining: boolean) {
    const first = !draftWorld
    draftWorld = world
    if (first) {
      clearStage()
      center.setScalar(0)
      size.set(world.width, world.height, world.length)
      orbitScale = 59 / size.length()
      setScale()
      lighting()
    }
    guide = placement
    replaceMeshes(world.batches)
    if (first && !refining) fit(0, true)
  }
  function rollback() {
    if (!saved) return
    dispose(model.children)
    model.clear()
    for (const child of saved.children) model.add(child)
    applyTextures(saved.tiles, pack)
    center.copy(saved.center)
    size.copy(saved.size)
    camera.position.copy(saved.position)
    camera.quaternion.copy(saved.orientation)
    camera.aimAtAnchor(saved.anchor)
    controls.target.copy(saved.target)
    controls.minDistance = saved.minDistance
    controls.maxDistance = saved.maxDistance
    ;({ orbitScale, view, guide } = saved)
    creatures.group.visible = true
    saved = undefined
    foliage.visible = true
    draftWorld = undefined
    setScale()
    lighting()
    controls.update()
    invalidate()
    return guide
  }
  function load(world: World & { batches: Batch[] }, placement: PlacementGuide) {
    explore.setMode('orbit')
    cancelAnchorTap()
    guide = placement
    const preservedView = !!draftWorld && !camera.anchor
    pack = new Map()
    const bounds = replaceMeshes(world.batches)
    if (!preservedView) {
      bounds.getCenter(center)
      bounds.getSize(size)
      orbitScale = 59 / size.length()
      setScale()
      lighting()
      fit(0)
    }
    if (saved) {
      dispose(saved.children)
      creatures.group.visible = true
      saved = undefined
    }
    const { batches: _, ...grid } = world
    draftWorld = undefined
    gridWorld = grid
    simulation = simulate(grid)
    nextTick = performance.now() + 250
    // The export source must never acquire simulated palette entries or piston positions.
    const interactive = grid.palette.some(s => /^(lever|\w+_button|\w+_pressure_plate)(?:\[|$)/.test(s))
    const live = simulation?.world ?? (interactive ? { ...grid, ids: grid.ids.slice(), palette: grid.palette.slice() } : grid)
    leaves?.dispose()
    hasWind = world.batches.some(batch => batch.wind)
    leaves = fallingLeaves(live)
    leafTime = 0
    foliage.visible = true
    if (leaves) foliage.add(leaves.mesh)
    panel?.dispose()
    panel = circuitPanel(live, next => { remesh(mesh(next)); invalidate() },
      () => !!saved || capturing || !!document.querySelector('dialog[open]'), () => explore.mode === 'walk' ? explore.pos : undefined)
    explore.load(live, center, size)
    doors = hinges(live, explore.overrides)
    bindDoors(world.batches)
    return preservedView
  }
  function encodeThumbnail() {
    const image = document.createElement('canvas')
    const scale = 640 / Math.max(canvas.width, canvas.height)
    image.width = Math.round(canvas.width * scale)
    image.height = Math.round(canvas.height * scale)
    image.getContext('2d')!.drawImage(canvas, 0, 0, image.width, image.height)
    return image.toDataURL('image/jpeg', 0.9).split(',')[1]
  }
  function save(name: string) {
    if (explore.presenting) return
    offset(true)
    renderScene()
    canvas.toBlob((blob) => {
      if (!blob) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = name.replace(/\.schem$/i, '') + '.png'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    })
    offset()
  }
  const exportSize = (longEdge: number) => rotationSize(canvas.width, canvas.height, longEdge)
  function captureRotation(path: RotationPath, [width, height]: readonly [number, number], widescreen: boolean) {
    if (!gridWorld || saved || explore.mode !== 'orbit' || explore.presenting || capturing)
      throw Error('A loaded model in Orbit mode is required.')
    const original = gridWorld
    const orbit = orbitCapture(camera, controls.target, path)
    const gl = renderer.getContext()
    const limit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
    if (Math.max(width, height) > limit) throw Error('This device cannot render that size. Choose a smaller size.')
    if (widescreen) fitOrbitProjection(orbit.camera, width / height)
    const pixels = new Uint8Array(width * height * 4)
    const hdr = new T.WebGLRenderTarget(width, height, {
      // At 4K, multisampling both HDR buffers greatly increases GPU memory use.
      type: T.HalfFloatType, samples: height > 1080 ? 0 : 2, depthTexture: new T.DepthTexture(width, height),
    })
    const rgba = new T.WebGLRenderTarget(width, height, { depthBuffer: false })
    const pipeline = new EffectComposer(renderer, hdr)
    pipeline.renderToScreen = false
    pipeline.setPixelRatio(1)
    const renderPass = new RenderPass(scene, orbit.camera)
    const glow = new UnrealBloomPass(new T.Vector2(width, height), bloom.strength, bloom.radius, bloom.threshold)
    glow.enabled = bloom.enabled
    const output = new OutputPass()
    pipeline.addPass(renderPass)
    pipeline.addPass(optics.underwater)
    pipeline.addPass(sunlight.pass)
    pipeline.addPass(glow)
    // Freeze simulation and effects during sampling, not the live controls.
    capturing = true
    let closed = false, image: ImageData | undefined
    return {
      width, height,
      frame(progress: number, context: CanvasRenderingContext2D) {
        if (closed || renderer.getContext().isContextLost()) throw Error('The 3D view is unavailable.')
        if (saved || gridWorld !== original) throw Error('The model changed during export.')
        const previous = renderer.getRenderTarget()
        try {
          orbit.frame(progress)
          renderScene(false, pipeline, renderPass)
          output.render(renderer, rgba, pipeline.readBuffer, 0, false)
          renderer.readRenderTargetPixels(rgba, 0, 0, width, height, pixels)
          image ??= context.createImageData(width, height)
          const row = width * 4
          for (let y = 0; y < height; y++)
            image.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row)
          return image
        } finally {
          renderer.setRenderTarget(previous)
        }
      },
      close() {
        if (closed) return
        closed = true
        capturing = false
        pipeline.dispose()
        rgba.dispose()
        glow.dispose()
        output.dispose()
        invalidate()
      },
    }
  }
  lighting()
  return {
    creatures,
    exportSize,
    captureRotation,
    setXray(enabled: boolean) { xray = enabled; invalidate() },
    get texturePack() { return pack },
    get tiles() { return tiles },
    textures(overrides: Pack) { applyTextures(tiles, overrides) },
    load,
    clearStage,
    draft,
    rollback,
    currentThumbnail() {
      if (saved || explore.presenting || renderer.getContext().isContextLost()) throw Error('View unavailable')
      // Keep the live projection, including the panel offset. Overlays use a separate canvas.
      renderScene()
      return encodeThumbnail()
    },
    thumbnail(batches?: Batch[]) {
      const current = model.children.slice(), original = tiles
      const showCreatures = creatures.group.visible
      if (batches) creatures.group.visible = false
      const showLeaves = foliage.visible
      foliage.visible = false
      if (batches) {
        model.clear()
        replaceMeshes(batches)
      }
      // Render the centered scene only, never the DOM or placement overlay.
      offset(true)
      try {
        renderScene(true)
        return encodeThumbnail()
      } finally {
        if (xray) invalidate()
        creatures.group.visible = showCreatures
        foliage.visible = showLeaves
        offset()
        if (batches) {
          dispose(model.children)
          model.clear()
          applyTextures(original, pack)
          for (const child of current) model.add(child)
          renderScene()
        }
      }
    },
    save,
    resize,
    fit,
    controls,
    explore,
    face(index: number) {
      heading = index
      invalidate()
    },
    background(color: string) {
      sky.dome.visible = color === 'sky'
      scene.background = sky.dome.visible ? null : new T.Color(color)
      invalidate()
    },
    elevation(y: number) {
      sky.options.elevation = y
      invalidate()
    },
    environment(time: number) {
      minutes = time
      lighting()
    },
    angle(degrees: number) {
      azimuth = degrees
      lighting()
    },
    exposure(value: number) {
      renderer.toneMappingExposure = value
      invalidate()
    },
    toggle(id: string, on: boolean) {
      if (id === 'shadows') {
        floor.visible = on
        sun.castShadow = on
        renderer.shadowMap.needsUpdate = true
      }
      if (id === 'clouds' || id === 'cloudShade' || id === 'haze' || id === 'reflections') sky.options[id] = on
      if (id === 'ao') occlusion.value = Number(on)
      if (id === 'bloom') bloom.enabled = on
      invalidate()
    },
  }
}
