// Object-space texels keep the pattern continuous across blocks and camera scales.
export const lavaShader = `
varying vec2 lavaUV;
uniform bool packedLava;
float lavaHash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float lavaNoise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(lavaHash(cell), lavaHash(cell+vec2(1,0)), f.x),
             mix(lavaHash(cell+vec2(0,1)), lavaHash(cell+1.0), f.x), f.y);
}
vec3 molten(float t, float flow) {
  vec2 p = floor(lavaUV * 16.0) / 16.0;
  // Stretch the falling sheet; horizontal currents carry ripples across pools.
  if (flow < 0.0) p.y = p.y * .62 + t * .34;
  else p += .038 * sin(floor((flow-4096.0)*16.0)*.32 - t*1.6);
  float swell = lavaNoise(p*2.1 + vec2(.12,-.09)*t);
  vec2 warped = p*3.6 + vec2(swell, lavaNoise(p*2.7-t*.11));
  float heat = .56*lavaNoise(warped + t*.13) + .29*swell + .15*lavaNoise(p*9.0 - t*.25);
  // Linear-light ramp: cooling red rind, orange liquid, yellow fissures.
  vec3 body = mix(vec3(.42,.014,.002), vec3(1.18,.155,.003), smoothstep(.21,.49,heat));
  return mix(body, vec3(1.65,1.04,.065), smoothstep(.49,.79,heat));
}`
