import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { transmission } from './refraction.ts'
import * as T from 'three'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { fluid } from './fluids.ts'
import type { World } from './movement.ts'

export function solar(minutes: number, heading: number) {
  const a = (minutes - 720) * Math.PI / 720
  const sun = new T.Vector3(Math.sin(a), .88 * Math.cos(a), .475 * Math.cos(a))
    .normalize().applyAxisAngle(new T.Vector3(0, 1, 0), T.MathUtils.degToRad(heading))
  const day = T.MathUtils.smoothstep(sun.y, -.23, .21)
  const gold = 1 - T.MathUtils.smoothstep(Math.abs(sun.y - .055), 0, .42)
  const key = sun.clone().multiplyScalar(sun.y < 0 ? -1 : 1)
  return { sun, key, day, gold }
}

// Java Overworld minecraft:visual/cloud_height, measured from world zero.
const cloudBase = 192.33

// Build one shell, with a narrow bevel only where the grid meets open sky.
function cloudGeometry(cells: Uint8Array, n: number) {
  const positions: number[] = [], normals: number[] = [], indices: number[] = []
  const filled = (x: number, z: number) => x >= 0 && z >= 0 && x < n && z < n && !!cells[z * n + x]
  const steps = [0, 1.2, 10.8, 12]
  function quad(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, a, c, d)
  }
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    if (!filled(x, z)) continue
    const base = positions.length / 3
    // Paired bottom/top vertices. At a reentrant corner all three cells
    // must agree on the rim normal, including the one opposite the gap.
    for (const v of steps) for (const u of steps) {
      const dx = u === 0 ? -1 : u === 12 ? 1 : 0
      const dz = v === 0 ? -1 : v === 12 ? 1 : 0
      const openX = !filled(x + dx, z), openZ = !filled(x, z + dz)
      const diagonal = filled(x + dx, z + dz)
      const nx = openX ? dx : diagonal ? (openZ ? -dx : 0) : (openZ ? 0 : dx)
      const nz = openZ ? dz : diagonal ? (openX ? -dz : 0) : (openX ? 0 : dz)
      const inset = openX && openZ ? .38 : 0
      const rim = nx || nz ? .72 : 0
      for (const side of [-1, 1]) {
        positions.push((x - n / 2) * 12 + u - inset * dx, 2 + side * (2 - rim), (z - n / 2) * 12 + v - inset * dz)
        normals.push(nx, side * .28, nz)
      }
    }
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
      const a = base + j * 8 + i * 2
      quad(a, a + 2, a + 10, a + 8)
      quad(a + 1, a + 9, a + 11, a + 3)
    }
    function wall(start: number, step: number) {
      for (let i = 0; i < 3; i++) {
        const a = base + start + step * i, b = a + step
        quad(a, a + 1, b + 1, b)
      }
    }
    if (!filled(x, z - 1)) wall(0, 2)
    if (!filled(x + 1, z)) wall(6, 8)
    if (!filled(x, z + 1)) wall(30, -2)
    if (!filled(x - 1, z)) wall(24, -8)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geometry.normalizeNormals()
  geometry.setIndex(indices)
  return geometry
}

// Each cell is 12 blocks across. The same occupancy map projects onto the terrain.
export function cloudMask(n: number) {
  const cells = new Uint8Array(n * n), noise = new ImprovedNoise()
  const center = (n - 1) / 2
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    // Fixed noise slices keep broad clusters and finer outlines stable across views.
    const clusters = noise.noise(x * .19, z * .23, 7.37)
    const detail = noise.noise(x * .46, z * .41, 19.6)
    const radius = Math.hypot(x - center, z - center) / (n / 2)
    if (clusters + .5 * detail > .1 + .44 * radius * radius) cells[z * n + x] = 255
  }
  return cells
}

function cloudField() {
  const n = 64, cells = cloudMask(n)
  const clouds = new T.Mesh(cloudGeometry(cells, n), new T.MeshLambertMaterial())
  clouds.name = 'Clouds'
  const map = new T.DataTexture(cells, n, n, T.RedFormat)
  map.magFilter = map.minFilter = T.LinearFilter
  map.needsUpdate = true
  return { clouds, map }
}

const skyShader = `
varying vec3 direction;
uniform vec3 solarDir, horizon, zenith;
uniform float daylight;
uniform bool submerged;
void main(){
  vec3 d = normalize(direction);
  float mu = dot(d,solarDir);
  vec3 c = mix(horizon, zenith, pow(clamp(d.y,0.,1.),.56));
  c *= 1. + min(d.y,0.)*.48;
  vec3 cell = floor(d*430.);
  float star = fract(sin(dot(cell,vec3(73.4,13.1,37.7)))*4383.);
  c += step(.9988,star)*(1.-daylight)*smoothstep(0.,.24,d.y)*.85;
  // Measure square edges in the plane facing each body, not in screen pixels.
  vec3 right = normalize(vec3(solarDir.z,0.,-solarDir.x));
  vec3 up = cross(solarDir,right);
  float edge = max(abs(dot(d,right)),abs(dot(d,up)));
  float aa = max(.0001,.5*fwidth(edge));
  float sun = step(0.,mu)*(1.-smoothstep(.028-aa,.028+aa,edge));
  float moon = step(mu,0.)*(1.-smoothstep(.023-aa,.023+aa,edge));
  c += vec3(1.,.76,.43)*smoothstep(-.025,.025,solarDir.y)*(sun*6. + pow(max(mu,0.),90.)*.42);
  c += vec3(.6,.78,1.)*smoothstep(-.025,.025,-solarDir.y)*(moon*1.8 + pow(max(-mu,0.),140.)*.14);
  if(submerged) c = mix(vec3(.014,.04,.105),vec3(.09,.3,.56),max(d.y,0.))*(.2+.8*daylight);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

// Integrate direct sunlight only along the visible part of each camera ray.
const scatteringShader = `
varying vec2 vUv;
uniform sampler2D tDiffuse, sceneDepth, cloudMap;
uniform highp sampler2DShadow sunDepth;
uniform mat4 inverseProjection, eyeWorld, lightSpace;
uniform vec3 solarDir, lightColor;
uniform vec2 cloudOrigin;
uniform float cloudHeight, blockSize, daylight;
uniform bool cloudShade;
void main(){
  vec4 color = texture2D(tDiffuse,vUv);
  float z = texture2D(sceneDepth,vUv).r;
  vec4 view = inverseProjection * vec4(vec3(vUv,z)*2.-1.,1.);
  vec3 path = mat3(eyeWorld) * (view.xyz/view.w);
  vec3 dir = normalize(path);
  float mu = max(dot(dir,solarDir),0.);
  float phase = .12 + .88*pow(mu,5.);
  float reach = min(length(path)/blockSize,144.);
  // Sample equal portions of exponential falloff: jitter only affects
  // occlusion boundaries, never the brightness of an unobstructed sky.
  float scatter = 1.-exp(-reach/72.);
  float jitter = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  const int steps = 24;
  float lit = 0.;
  for(int i=0; i<steps; ++i){
    float distanceBlocks = -72.*log(1.-scatter*(float(i)+jitter)/float(steps));
    vec3 p = eyeWorld[3].xyz + dir*(distanceBlocks*blockSize);
    vec3 q = (lightSpace*vec4(p,1.)).xyz;
    vec3 edge = abs(q-.5);
    float border = max(max(edge.x,edge.y),edge.z);
    float visibility = 1.;
    if(border < .5){
      q.z -= .00016;
      visibility = mix(texture(sunDepth,q),1.,smoothstep(.45,.5,border));
    }
    if(cloudShade && p.y < cloudHeight){
      vec2 uv = (p.xz-cloudOrigin+solarDir.xz*(cloudHeight-p.y)/solarDir.y)/(768.*blockSize)+.5;
      if(max(abs(uv.x-.5),abs(uv.y-.5)) < .5)
        visibility *= 1.-.82*texture2D(cloudMap,uv).r;
    }
    lit += visibility;
  }
  float strength = daylight*smoothstep(0.,.12,solarDir.y)*phase;
  color.rgb += lightColor * strength * lit * (scatter*.17/float(steps));
  gl_FragColor = color;
}`

const waterShader = `
  vec3 eye = normalize(cameraPosition-worldPoint);
  vec2 p = worldPoint.xz / blockSize;
  vec2 ripple = vec2(sin(p.x*3.+p.y*1.7+waveTime),cos(p.y*5.-waveTime*1.4+p.x))
    + .45*sin(p.yx*11.+p*4.-waveTime*2.);
  vec3 n = normalize(vec3(.032*ripple.x,1.,.032*ripple.y));
  vec3 ray = reflect(-eye,n);
  float fresnel = .24+.74*pow(1.-clamp(dot(eye,n),0.,1.),3.);
  vec3 reflected = mix(horizon,zenith,sqrt(max(ray.y,0.)));
  if(useMirror && abs(worldPoint.y-waterLine)<.07*blockSize){
    vec4 projected = mirrorMatrix * vec4(worldPoint,1.);
    reflected = texture2D(mirrorMap, projected.xy/projected.w + ripple*.005).rgb;
  }
  float glint = pow(max(dot(ray,keyDir),0.),460.)*(.4+3.*daylight);
  float depthTint = 1.-exp(-.24*columnDepth);
  vec3 body = mix(outgoingLight*.62, vec3(.006,.09,.16)*(.18+daylight),depthTint);
  if(surfaceUp>.5 && !submerged){
    outgoingLight = mix(body,reflected,fresnel) + glint*vec3(1.,.84,.64);
    diffuseColor.a = min(.97,.31+.4*depthTint+.46*fresnel);
  }else { outgoingLight = body; diffuseColor.a=.48; }
  if(useTransmission && gl_FrontFacing){
    vec2 uv = gl_FragCoord.xy / waterViewport;
    float entry = length(vViewPosition);
    float path = max(0.,(waterDistance(uv)-entry)/blockSize);
    // Cap open-sided pools where the background is sky, not a submerged block.
    path = min(path,columnDepth/max(abs(eye.y),.18));
    vec3 behind = throughWater(uv,ripple,path,entry,blockSize);
    vec3 clarity = exp(-path*vec3(.23,.095,.055));
    vec3 transmitted = mix(body,behind,clarity);
    float reflection = surfaceUp>.5 ? fresnel : .08;
    outgoingLight = mix(transmitted,reflected,reflection);
    if(surfaceUp>.5) outgoingLight += glint*vec3(1.,.84,.64);
    // The captured background is already included; avoid blending a sharp copy.
    diffuseColor.a = 1.;
  }
`

export function atmosphere(scene: T.Scene, model: T.Group, renderer: T.WebGLRenderer) {
  const { clouds, map } = cloudField()
  const options = { clouds: true, cloudShade: true, haze: true, reflections: true, elevation: 64 }
  const u = {
    solarDir: { value: new T.Vector3() }, keyDir: { value: new T.Vector3() }, daylight: { value: 1 },
    horizon: { value: new T.Color() }, zenith: { value: new T.Color() },
    cloudOrigin: { value: new T.Vector2() }, cloudMap: { value: map }, cloudHeight: { value: 0 }, cloudShade: { value: true },
    blockSize: { value: 1 }, submerged: { value: false }, waterLine: { value: 0 },
    mirrorMatrix: { value: new T.Matrix4() }, mirrorMap: { value: null as T.Texture | null }, useMirror: { value: false },
  }
  const sky = new T.Mesh(new T.SphereGeometry(1,32,16), new T.ShaderMaterial({
    uniforms: u, side: T.BackSide, depthWrite: false,
    vertexShader: `varying vec3 direction;
      void main(){direction=position; gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;}`,
    fragmentShader: skyShader,
  }))
  sky.frustumCulled = false
  sky.renderOrder = -100
  scene.add(sky, clouds)
  const fog = new T.FogExp2(0xffffff)
  let mirror: Reflector | undefined
  const eye = new T.Vector3()
  function light({ sun, key, day, gold }: ReturnType<typeof solar>) {
    u.solarDir.value.copy(sun)
    u.keyDir.value.copy(key)
    u.daylight.value = day
    u.horizon.value.set(0x25365c).lerp(new T.Color(0xc9e5ff),day).lerp(new T.Color(0xffaf72),gold)
    u.zenith.value.set(0x060d26).lerp(new T.Color(0x477fdb),day).lerp(new T.Color(0x865989),gold)
  }
  function frame(camera: T.Camera, world: World | undefined, water: T.Material, xr: boolean) {
    const scale = model.scale.x
    camera.getWorldPosition(eye)
    const local = eye.clone().sub(model.position).divideScalar(scale)
    let wet = false
    if (world) {
      const { width:w, height:h, length:d, ids, palette } = world
      const x = Math.floor(local.x+w/2), z = Math.floor(local.z+d/2), y = local.y+h/2
      if (x>=0 && x<w && z>=0 && z<d && y>=0 && y<h) {
        const i = x+w*(z+d*Math.floor(y)), f = fluid(palette[ids[i]])
        wet = f?.kind === 'water' && (f.level>=8 || y%1<(8-f.level)/9 || fluid(palette[ids[i+w*d]] ?? '')?.kind==='water')
      }
    }
    u.submerged.value = wet
    u.blockSize.value = scale
    clouds.visible = options.clouds && sky.visible && !wet
    clouds.scale.setScalar(scale)
    clouds.position.copy(model.position)
    clouds.position.y += (cloudBase - options.elevation - (world?.height ?? 0) / 2) * scale
    u.cloudOrigin.value.set(model.position.x, model.position.z)
    u.cloudHeight.value = clouds.position.y
    u.cloudShade.value = clouds.visible && options.cloudShade
    fog.color.copy(u.horizon.value)
    if (wet) fog.color.set(0x376796).multiplyScalar(.24+.76*u.daylight.value)
    fog.density = wet ? .099/scale : .17/Math.max(90*scale,eye.length())
    scene.fog = options.haze || wet ? fog : null
    const pool = model.children.find(m => (m as T.Mesh).material === water)
    const level = pool?.userData.level ?? Infinity
    u.waterLine.value = model.position.y + scale*level
    u.useMirror.value = options.reflections && !wet && !xr && eye.y>u.waterLine.value && model.children.length < 32
    if (!u.useMirror.value) return
    // One clipped pass for the largest pool. Other levels use the analytic sky.
    mirror ??= new Reflector(new T.PlaneGeometry(), { textureWidth: 640, textureHeight: 384, multisample: 0 })
    mirror.rotation.x = -Math.PI/2
    mirror.position.y = u.waterLine.value
    mirror.updateMatrixWorld()
    water.visible = false
    try {
      mirror.onBeforeRender(renderer, scene, camera, mirror.geometry, mirror.material as T.ShaderMaterial, null!)
      u.mirrorMap.value = mirror.getRenderTarget().texture
      u.mirrorMatrix.value.copy((mirror.material as T.ShaderMaterial).uniforms.textureMatrix.value)
        .multiply(mirror.matrixWorld.clone().invert())
    } finally { water.visible = true }
  }
  function shade(shader: T.WebGLProgramParametersWithUniforms, group: number) {
    Object.assign(shader.uniforms,u)
    const vary = 'varying vec3 worldPoint;\n' + (group===2 ? 'varying float surfaceUp,columnDepth;\n' : '')
    shader.vertexShader = vary + (group===2 ? 'attribute float waterDepth;\n' : '') + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      worldPoint=(modelMatrix*vec4(position,1.)).xyz;
      ${group===2 ? 'surfaceUp=normal.y; columnDepth=waterDepth;' : ''}`)
    shader.fragmentShader = vary + (group === 2 ? transmission : '') + `uniform sampler2D cloudMap,mirrorMap;
      uniform vec2 cloudOrigin;
      uniform mat4 mirrorMatrix;
      uniform float cloudHeight,blockSize,waterLine,daylight;
      uniform vec3 keyDir,horizon,zenith;
      uniform bool cloudShade,useMirror,submerged;
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      ${group===2 ? waterShader : ''}
      if(cloudShade && worldPoint.y<cloudHeight && keyDir.y>.02){
        vec2 uvCloud = (worldPoint.xz-cloudOrigin+keyDir.xz*(cloudHeight-worldPoint.y)/keyDir.y)/(768.*blockSize)+.5;
        if(max(abs(uvCloud.x-.5),abs(uvCloud.y-.5))<.5)
          outgoingLight *= 1.-.32*texture2D(cloudMap,uvCloud).r*smoothstep(.02,.15,keyDir.y);
      }
      if(submerged) outgoingLight *= vec3(.32,.71,.95);
      #include <opaque_fragment>`)
  }
  function sunlight(sun: T.DirectionalLight) {
    const uniforms = {
      tDiffuse: { value: null }, sceneDepth: { value: null as T.Texture | null },
      sunDepth: { value: null as T.Texture | null }, lightSpace: { value: sun.shadow.matrix },
      lightColor: { value: sun.color }, inverseProjection: { value: new T.Matrix4() }, eyeWorld: { value: new T.Matrix4() },
      solarDir: u.solarDir, daylight: u.daylight, blockSize: u.blockSize, cloudMap: u.cloudMap,
      cloudShade: u.cloudShade, cloudOrigin: u.cloudOrigin, cloudHeight: u.cloudHeight,
    }
    const material = new T.ShaderMaterial({
      uniforms, depthTest: false, depthWrite: false,
      vertexShader: `varying vec2 vUv; void main(){vUv=uv; gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: scatteringShader,
    })
    // Three creates the shadow target during the scene pass, including on the first frame.
    material.onBeforeRender = () => { uniforms.sunDepth.value = sun.shadow.map?.depthTexture ?? null }
    const pass = new ShaderPass(material)
    function prepare(camera: T.Camera, depth: T.Texture | null) {
      pass.enabled = options.haze && sky.visible && !u.submerged.value && sun.castShadow && u.solarDir.value.y > 0 && !!depth
      uniforms.sceneDepth.value = depth
      uniforms.inverseProjection.value = camera.projectionMatrixInverse
      uniforms.eyeWorld.value = camera.matrixWorld
    }
    return { pass, prepare }
  }
  return { light, frame, shade, sunlight, options, dome: sky, submerged: u.submerged }
}
