import * as T from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'

// Linear scene color, before bloom/tone mapping. Reconstruct view space so the
// distance is in blocks even with the orbit camera's off-center projection.
export const transmission = `
  uniform sampler2D waterScene, waterDepthMap;
  uniform mat4 waterInverseProjection;
  uniform vec2 waterViewport;
  uniform bool useTransmission;

  float waterDistance(vec2 uv) {
    float depth = texture2D(waterDepthMap, uv).r;
    vec4 point = waterInverseProjection * vec4(uv*2.-1.,depth*2.-1.,1.);
    return length(point.xyz) / max(point.w, 1e-7);
  }

  vec3 throughWater(vec2 uv, vec2 waves, float blocks, float entry, float scale) {
    float amount = 1.-exp(-.13*max(blocks-.45,0.));
    vec2 texels = 1./vec2(textureSize(waterScene,0));
    vec2 offset = waves * amount * .011 * texels / texels.y;
    vec2 sampleUV = clamp(uv+offset, texels, 1.-texels);
    // Don't pull a foreground bank across the surface or smear a nearby object
    // over the background. Fade the filter out at these depth discontinuities.
    float gap = (waterDistance(sampleUV)-entry)/scale;
    float safe = smoothstep(0.,max(.05,blocks*.6),gap);
    float radius = amount * amount * .014 / texels.y * safe;
    float lod = .5*log2(1.+radius*radius);
    return textureLod(waterScene,mix(uv,sampleUV,safe),lod).rgb;
  }
`

export function refraction(renderer: T.WebGLRenderer, scene: T.Scene, clock: { value: number }) {
  const uniforms = {
    waterScene: { value: null as T.Texture | null },
    waterDepthMap: { value: null as T.DepthTexture | null },
    waterInverseProjection: { value: new T.Matrix4() },
    waterViewport: { value: new T.Vector2() },
    useTransmission: { value: false },
    waterScale: { value: 1 },
    waveTime: clock,
  }
  const underwater = new ShaderPass(new T.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 screenUV;
      void main(){ screenUV=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `${transmission}
      varying vec2 screenUV;
      uniform float waterScale, waveTime;
      void main(){
        vec2 p = screenUV * waterViewport / waterViewport.y;
        vec2 waves = sin(p.yx*25.+waveTime*1.2) + .48*cos(p*41.-waveTime*1.7+p.yx*17.);
        float blocks = waterDistance(screenUV)/waterScale;
        gl_FragColor = vec4(throughWater(screenUV,waves*.55,blocks,0.,waterScale),1.);
      }`,
  }))
  let capture: T.WebGLRenderTarget | undefined
  function prepare(camera: T.Camera, water: T.Material, scale: number, wet: boolean, active: boolean) {
    underwater.enabled = wet && active
    uniforms.useTransmission.value = false
    uniforms.waterScene.value = uniforms.waterDepthMap.value = null
    if (!active) return
    const { x, y } = renderer.getDrawingBufferSize(uniforms.waterViewport.value)
    const ratio = Math.min(1, Math.sqrt(1600000 / (x * y)))
    capture ??= new T.WebGLRenderTarget(1, 1, {
      type: T.HalfFloatType, depthTexture: new T.DepthTexture(1, 1),
      generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    })
    capture.setSize(Math.max(1, Math.round(x * ratio)), Math.max(1, Math.round(y * ratio)))
    uniforms.waterScale.value = scale
    uniforms.waterInverseProjection.value.copy(camera.projectionMatrixInverse)
    const previous = renderer.getRenderTarget(), visible = water.visible
    try {
      // Underwater the first surface is the exit, so keep it in the depth map.
      water.visible = wet
      renderer.setRenderTarget(capture)
      renderer.render(scene, camera)
    } finally {
      renderer.setRenderTarget(previous)
      water.visible = visible
    }
    uniforms.waterScene.value = capture.texture
    uniforms.waterDepthMap.value = capture.depthTexture
    uniforms.useTransmission.value = !wet
  }
  return { prepare, underwater, uniforms }
}
