import { lavaShader } from './lava.ts'
import { markers } from './markers.ts'
import type { PlacementGuide } from './placement.ts'
import { exploration } from './explore.ts'
import type { World } from './movement.ts'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { surfaces, type Pack } from './textures.ts'
import { simulate } from './fluids.ts'
import { mesh, stride, type Batch } from './mesh.ts'

const directions = [
  [0.57, 0.5, 1],
  [0, 0, 1],
  [1, 0, 0],
  [0, 1, 0.0001],
  [1, 1, 1],
]
const lights = [
  { sun: 0xffe8c5, sky: 0xd0e6ff, bounce: 0xf0d9d1, power: 3.1, fill: 1.65, height: 1.12 },
  { sun: 0xffb269, sky: 0xc2cdff, bounce: 0xffb29a, power: 4.6, fill: 1.34, height: 0.48 },
  { sun: 0x92baff, sky: 0x829dff, bounce: 0xa58abb, power: 1.55, fill: 0.86, height: 0.92 },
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
  const camera = new T.PerspectiveCamera(31, 1, 0.025, 5000)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.14
  controls.autoRotateSpeed = 0.75
  controls.minDistance = 0.2
  controls.maxDistance = 1500
  let tiles: string[] = [], pack: Pack = new Map()
  const occlusion = { value: 1 }
  const materials = [0, 1, 2, 3].map((group) => {
    const m = new T.MeshStandardMaterial({
      vertexColors: true,
      alphaTest: group === 0 || group === 3 ? 0.38 : 0,
      roughness: [0.78, 0.17, 0.22, 0.65][group],
      transparent: group === 1 || group === 2,
      opacity: [1, 0.85, 0.8, 1][group],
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
      if (group === 2)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          'outgoingLight += vec3(.17,.36,.50)*pow(1.0-abs(dot(normal,normalize(vViewPosition))),2.0);\n#include <opaque_fragment>',
        )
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
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  floor.renderOrder = -1
  scene.add(model, sun, hemi, rim, floor)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.radius = 5
  sun.shadow.bias = -0.00016
  const target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 2 })
  const composer = new EffectComposer(renderer, target)
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0, 0, 0)
  const pass = new RenderPass(scene, camera)
  composer.addPass(pass)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())
  let dirty = true,
    last = 0
  const invalidate = () => {
    dirty = true
  }
  controls.addEventListener('change', invalidate)
  const explore = exploration(renderer, () => {
    controls.enabled = explore.mode === 'orbit'
    pass.camera = controls.enabled ? camera : explore.camera
    setScale()
    lighting()
    canvas.dispatchEvent(new Event('modechange'))
  })
  scene.add(explore.rig)
  renderer.setAnimationLoop((time, frame) => {
    const dt = T.MathUtils.clamp((time - last) / 1000, 0, 0.08)
    last = time
    if (simulation && !saved && time >= nextWave) {
      clock.value = time / 1000
      nextWave = time + 50
      if (time >= nextTick) {
        nextTick = time + 250
        if (simulation.step()) replaceMeshes(mesh(simulation.world), true)
      }
      invalidate()
    }
    if (controls.enabled) controls.update(dt)
    else if (explore.update(dt, frame)) invalidate()
    if (explore.presenting) {
      // WebXR supplies its own per-eye framebuffers, projection and timing.
      renderer.render(scene, explore.camera)
    } else if (dirty) {
      composer.render()
      if (controls.enabled && guide && !overlay.hidden)
        drawMarkers(renderer, camera, model, guide, heading)
      dirty = false
    }
  })
  let preset = 0,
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
    const unit = scale / orbitScale,
      r = 36 * unit
    // Allow for the entire projected height even at the lowest sun (Sunset).
    const reach = size.y / Math.min(...lights.map((light) => light.height))
    floor.scale.setScalar((Math.max(size.x, size.z) + 2 * reach) * scale + 4 * unit)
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
    const l = lights[preset],
      angle = (azimuth * Math.PI) / 180
    sun.position
      .set(Math.sin(angle), l.height, Math.cos(angle))
      .normalize()
      .multiplyScalar((80 * model.scale.x) / orbitScale)
    sun.color.set(l.sun)
    sun.intensity = l.power
    hemi.color.set(l.sky)
    hemi.groundColor.set(l.bounce)
    hemi.intensity = l.fill
    rim.intensity = [0.9, 1.03, 0.45][preset]
    // Bloom runs before tone mapping: keep sunlit white blocks below its threshold.
    Object.assign(
      bloom,
      preset === 0
        ? { strength: 0.16, radius: 0.24, threshold: 1.35 }
        : { strength: 0.42, radius: 0.48, threshold: 0.92 },
    )
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  function offset(exporting = false) {
    camera.setViewOffset(w, h, exporting ? 0 : (side - guideLeft) / 2, exporting ? 0 : offsetY, w, h)
    invalidate()
  }
  function frame() {
    if (overlay.hidden) return { x: ((w - side) * 0.89) / h, y: Math.max(0.43, (h - 152) / h) }
    const bottom = h < 450 ? 48 : w <= 940 ? 135 : 86
    const top = guideLeft ? 60 : Math.min(guideTop, h * 0.45)
    return {
      x: Math.max(100, w - side - guideLeft - 128) / h,
      y: Math.max(80, h - top - bottom - 90) / h,
      offset: (bottom - top) / 2,
    }
  }
  function fit(index = view, selection?: PlacementGuide) {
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
    // Fit exposed vertices in Orbit. Placement needs the full selection, including air,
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
    if (selection) {
      for (const corner of selection.corners) include(p.copy(corner))
    } else if (placement) {
      for (const corner of placement.corners) include(p.copy(corner))
      if (placement.feet) {
        for (const x of [-0.5, 0.5])
          for (const z of [-0.5, 0.5])
            for (const y of [0, 1.8]) include(new T.Vector3(x, y, z).add(placement.feet))
      }
    } else {
      for (const child of model.children) {
        const pos = (child as T.Mesh).geometry.getAttribute('position')
        for (let i = 0; i < pos.count; i++) include(p.fromBufferAttribute(pos, i))
      }
    }
    if (!isFinite(x0)) return
    const distance = Math.max((x1 - x0) / (2 * sx), (y1 - y0) / (2 * sy), zmax + 1)
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = true
    controls.target.copy(right.multiplyScalar((x1 + x0) / 2)).addScaledVector(up, (y1 + y0) / 2)
    camera.position.copy(controls.target).addScaledVector(forward, distance)
    controls.maxDistance = Math.max(distance * 6, 250)
    camera.far = Math.max(5000, controls.maxDistance * 2)
    camera.updateProjectionMatrix()
    controls.update()
    invalidate()
  }
  function resize(reserved: number, placementTop: number, placementRight: number) {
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
    guideLeft = !overlay.hidden && h < 490 && w - side - placementRight > 195 ? placementRight : 0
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
    for (const m of children) (m as T.Mesh).geometry.dispose()
  }
  function applyTextures(keys: string[], overrides: Pack) {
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
  function replaceMeshes(batches: Batch[], ticking = false) {
    const keys = batches[0]?.tiles ?? []
    if (!ticking || keys.length !== tiles.length || keys.some((key, i) => key !== tiles[i]))
      applyTextures(keys, pack)
    renderer.shadowMap.needsUpdate = true
    dispose(model.children)
    model.clear()
    const bounds = new T.Box3()
    for (const { vertices, group } of batches) {
      const g = geometry(vertices)
      g.computeBoundingBox()
      bounds.union(g.boundingBox!)
      const m = new T.Mesh(g, materials[group])
      m.castShadow = group === 0 || group === 3
      m.receiveShadow = true
      model.add(m)
    }
    invalidate()
    return bounds
  }

  // Keep the committed geometry and physics grid until the final file succeeds.
  function snapshot() {
    return { tiles, children: model.children.slice(), center: center.clone(), size: size.clone(),
      position: camera.position.clone(), target: controls.target.clone(), orbitScale, view, guide }
  }
  let saved: ReturnType<typeof snapshot> | undefined
  function draft(world: World & { batches: Batch[] }, placement: PlacementGuide, refining: boolean) {
    const first = !saved
    if (first) {
      explore.setMode('orbit')
      saved = snapshot()
      model.clear()
      guide = placement
      center.setScalar(0)
      size.set(world.width, world.height, world.length)
      orbitScale = 59 / size.length()
      setScale()
      lighting()
    }
    replaceMeshes(world.batches)
    if (first && !refining) fit(0, placement)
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
    controls.target.copy(saved.target)
    ;({ orbitScale, view, guide } = saved)
    saved = undefined
    setScale()
    lighting()
    controls.update()
    invalidate()
  }
  function load(world: World & { batches: Batch[] }, placement: PlacementGuide) {
    explore.setMode('orbit')
    guide = placement
    const preservedView = !!saved
    pack = new Map()
    const bounds = replaceMeshes(world.batches)
    if (!saved) {
      bounds.getCenter(center)
      bounds.getSize(size)
      orbitScale = 59 / size.length()
      setScale()
      lighting()
      fit(0)
    } else {
      dispose(saved.children)
      saved = undefined
    }
    const { batches: _, ...grid } = world
    simulation = simulate(grid)
    nextTick = performance.now() + 250
    explore.load(simulation?.world ?? grid, center, size)
    return preservedView
  }
  function save(name: string) {
    if (explore.presenting) return
    offset(true)
    composer.render()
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
  lighting()
  return {
    get tiles() { return tiles },
    textures(overrides: Pack) { applyTextures(tiles, overrides) },
    load,
    draft,
    rollback,
    thumbnail(batches?: Batch[]) {
      const current = model.children.slice(), original = tiles
      if (batches) {
        model.clear()
        replaceMeshes(batches)
      }
      // Render the centered scene only, never the DOM or placement overlay.
      offset(true)
      try {
        composer.render()
        const image = document.createElement('canvas')
        const scale = 640 / Math.max(canvas.width, canvas.height)
        image.width = Math.round(canvas.width * scale)
        image.height = Math.round(canvas.height * scale)
        image.getContext('2d')!.drawImage(canvas, 0, 0, image.width, image.height)
        return image.toDataURL('image/jpeg', 0.9).split(',')[1]
      } finally {
        offset()
        if (batches) {
          dispose(model.children)
          model.clear()
          applyTextures(original, pack)
          for (const child of current) model.add(child)
          composer.render()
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
      scene.background = new T.Color(color)
      invalidate()
    },
    environment(i: number) {
      preset = i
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
      if (id === 'ao') occlusion.value = Number(on)
      if (id === 'bloom') bloom.enabled = on
      invalidate()
    },
  }
}
