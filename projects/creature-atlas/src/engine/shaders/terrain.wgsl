struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>, // xyz = world pos, w = intensity
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var shadowMap: texture_depth_2d;
@group(1) @binding(1) var shadowSampler: sampler_comparison;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) info: vec4<f32>, // x: moisture, y: heat, z: biomeId (0..3), w: unused
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) info: vec4<f32>,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(in.pos, 1.0);
  out.worldPos = in.pos;
  out.normal = in.normal;
  out.info = in.info;
  return out;
}

@vertex
fn vs_shadow(in: VertexIn) -> @builtin(position) vec4<f32> {
  return frame.lightViewProj * vec4<f32>(in.pos, 1.0);
}

fn sampleShadow(worldPos: vec3<f32>, n: vec3<f32>, sun: vec3<f32>, dayFactor: f32) -> f32 {
  let biased = worldPos + n * 0.24 + sun * 0.14;
  let ls = frame.lightViewProj * vec4<f32>(biased, 1.0);
  let ndc = ls.xyz / max(0.0001, ls.w);
  let rawUv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let uv = clamp(rawUv, vec2<f32>(0.002), vec2<f32>(0.998));
  let depth = clamp(ndc.z - 0.0012, 0.0, 1.0);
  let t = 1.0 / 2048.0;

  // 5-tap PCF in uniform control flow for soft dappled tree & cliff shadows
  var acc = textureSampleCompare(shadowMap, shadowSampler, uv, depth) * 0.28;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, -t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, -t * 1.4), depth) * 0.18;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  let inRange = (1.0 - smoothstep(0.84, 0.99, edgeDist)) * f32(ndc.z >= 0.0 && ndc.z <= 1.0);
  return mix(1.0, acc, inRange * dayFactor);
}

fn hash21(p_in: vec2<f32>) -> f32 {
  var p = fract(p_in * vec2<f32>(123.34, 456.21));
  let h = dot(p, p + vec2<f32>(45.32, 45.32));
  p += vec2<f32>(h, h);
  return fract(p.x * p.y);
}

// C2-continuous quintic noise with exact analytical (value, d/dx, d/dy) — zero 2x2 quad artifacts
fn noise2Grad(p: vec2<f32>) -> vec3<f32> {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - vec2<f32>(15.0)) + vec2<f32>(10.0));
  let du = 30.0 * f * f * (f * (f - vec2<f32>(2.0)) + vec2<f32>(1.0));

  let a = hash21(i + vec2<f32>(0.0, 0.0));
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));

  let k1 = b - a;
  let k2 = c - a;
  let k3 = a - b - c + d;

  let val = a + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  let dxy = du * vec2<f32>(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3<f32>(val, dxy.x, dxy.y);
}

fn vnoise(p: vec2<f32>) -> f32 {
  return noise2Grad(p).x;
}

// Triplanar single-octave sample returning vec4(value, worldGrad.xyz); skips negligible axes
fn triNoiseGrad(wp: vec3<f32>, w: vec3<f32>, freq: f32) -> vec4<f32> {
  var val = 0.0;
  var grad = vec3<f32>(0.0);
  if (w.x > 0.01) {
    let gx = noise2Grad(wp.zy * freq);
    val += gx.x * w.x;
    grad += vec3<f32>(0.0, gx.z, gx.y) * w.x;
  }
  if (w.y > 0.01) {
    let gy = noise2Grad(wp.xz * freq);
    val += gy.x * w.y;
    grad += vec3<f32>(gy.y, 0.0, gy.z) * w.y;
  }
  if (w.z > 0.01) {
    let gz = noise2Grad(wp.xy * freq);
    val += gz.x * w.z;
    grad += vec3<f32>(gz.y, gz.z, 0.0) * w.z;
  }
  return vec4<f32>(val, grad.x * freq, grad.y * freq, grad.z * freq);
}

// Distance-filtered 4-octave triplanar fBm (value + world-space surface gradient)
fn triFbmDetail(wp: vec3<f32>, w: vec3<f32>, dist: f32) -> vec4<f32> {
  let fMid = 1.0 - smoothstep(42.0, 115.0, dist);
  let fFine = 1.0 - smoothstep(14.0, 48.0, dist);
  let fMicro = 1.0 - smoothstep(4.5, 20.0, dist);

  let o1 = triNoiseGrad(wp, w, 0.36);
  let o2 = triNoiseGrad(wp + vec3<f32>(17.3, 5.1, 29.7), w, 1.15) * (0.48 * (0.28 + 0.72 * fMid));
  var acc = o1 * 0.56 + o2;
  var weightSum = 0.56 + 0.48 * (0.28 + 0.72 * fMid);

  if (fFine > 0.005) {
    let w3 = 0.26 * fFine;
    acc += triNoiseGrad(wp + vec3<f32>(43.1, 19.7, 11.3), w, 3.45) * w3;
    weightSum += w3;
  }
  if (fMicro > 0.005) {
    let w4 = 0.14 * fMicro;
    acc += triNoiseGrad(wp + vec3<f32>(7.9, 61.4, 38.2), w, 9.8) * w4;
    weightSum += w4;
  }
  return vec4<f32>(acc.x / weightSum, acc.yzw);
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let geoN = normalize(in.normal);
  let slope = 1.0 - clamp(geoN.y, 0.0, 1.0);
  let moisture = in.info.x;
  let heat = in.info.y;
  let h = in.worldPos.y;
  let t = frame.cameraPos.w;
  let toCam = frame.cameraPos.xyz - in.worldPos;
  let dist = length(toCam);
  let viewDir = toCam / max(0.0001, dist);

  // Sharp triplanar weights prevent stretching on cliffs, canyon ledges, and cave walls
  let absN = abs(geoN);
  let rawTri = pow(absN, vec3<f32>(4.5));
  let triW = rawTri / max(0.0001, rawTri.x + rawTri.y + rawTri.z);

  // Multi-octave distance-filtered triplanar detail + analytical height gradient
  let detail = triFbmDetail(in.worldPos, triW, dist);
  let grain = clamp(detail.x, 0.0, 1.0);

  // Secondary ridged / rock-fracture layer (crisp on cliffs, basalt, and cave stone)
  let ridgeFade = 1.0 - smoothstep(22.0, 88.0, dist);
  let rRaw = triNoiseGrad(in.worldPos + vec3<f32>(23.4, 9.2, 41.8), triW, 1.65);
  let ridgeSigned = rRaw.x * 2.0 - 1.0;
  let ridgeVal = 1.0 - abs(ridgeSigned);
  let ridgeGrad = -sign(ridgeSigned) * rRaw.yzw * 2.0;

  // Warped sedimentary strata (3D-warped so canyon cliffs & cave walls look layered rather than flat stripes)
  let strataWarp = vnoise(in.worldPos.xz * 0.16) * 3.2 + grain * 1.1;
  let strataPhase = h * 2.15 + strataWarp;
  let strataCoarse = sin(strataPhase) * 0.5 + 0.5;
  let strataFine = sin(h * 6.8 + strataWarp * 1.8) * 0.5 + 0.5;
  let strata = mix(strataCoarse, strataCoarse * 0.72 + strataFine * 0.28, ridgeFade);
  let strataDerivY = cos(strataPhase) * 1.08 + cos(h * 6.8 + strataWarp * 1.8) * 0.95 * ridgeFade;

  // Smooth biome blending based on elevation/moisture/heat + explicit basalt override (e.g. nuclear crater floors)
  let forcedBasalt = smoothstep(3.45, 3.95, in.info.z);
  let wTidal = (1.0 - smoothstep(1.2, 3.8, h)) * (1.0 - forcedBasalt);
  let wBasalt = max(smoothstep(17.5, 24.5, h), forcedBasalt);
  let dryWeight = smoothstep(0.54, 0.32, moisture) + smoothstep(0.56, 0.72, heat) * 0.6;
  let wCanyon = clamp(dryWeight, 0.0, 1.0) * (1.0 - wTidal) * (1.0 - wBasalt);
  let lushRem = max(0.0, 1.0 - wTidal - wBasalt - wCanyon);
  let wForest = lushRem * smoothstep(0.52, 0.66, moisture) * smoothstep(3.0, 6.0, h);
  let wMeadow = max(0.0, lushRem - wForest);

  // Fine sand ripples in tidal shallows & submerged beds (skip when non-tidal or far)
  let rippleFade = 1.0 - smoothstep(10.0, 40.0, dist);
  var sandRipple = 0.0;
  var rippleGrad = vec3<f32>(0.0);
  if (rippleFade > 0.005 && wTidal > 0.01) {
    let ripplePhase = in.worldPos.x * 3.1 + in.worldPos.z * 1.4 + vnoise(in.worldPos.xz * 0.42) * 3.6;
    sandRipple = (sin(ripplePhase) * 0.5 + 0.5) * rippleFade;
    rippleGrad = vec3<f32>(3.1, 0.0, 1.4) * (cos(ripplePhase) * 0.16 * rippleFade);
  }

  let sporeSpots = smoothstep(0.66, 0.84, vnoise(in.worldPos.xz * 0.35 + vec2<f32>(4.2, 4.2)));
  let microMottle = vnoise(in.worldPos.xz * 0.11 + vec2<f32>(12.7, -8.3));

  // Biome base palettes with richer tonal variation and crevice micro-AO
  let tidalDry = mix(vec3<f32>(0.28, 0.48, 0.44), vec3<f32>(0.54, 0.66, 0.56), grain * 0.75 + sandRipple * 0.25);
  let tidalWet = mix(vec3<f32>(0.10, 0.31, 0.35), vec3<f32>(0.24, 0.46, 0.46), grain * 0.7 + sandRipple * 0.3);
  let wetBand = 1.0 - smoothstep(-0.2, 1.15, h);
  let tidalCol = mix(tidalDry, tidalWet, wetBand);

  let meadowBase = mix(vec3<f32>(0.09, 0.30, 0.20), vec3<f32>(0.25, 0.53, 0.33), grain);
  let meadowCol = mix(meadowBase, vec3<f32>(0.18, 0.36, 0.21), microMottle * 0.35);

  let forestBase = mix(vec3<f32>(0.05, 0.19, 0.14), vec3<f32>(0.16, 0.38, 0.24), grain);
  let forestCol = mix(forestBase, vec3<f32>(0.11, 0.17, 0.12), smoothstep(0.55, 0.85, microMottle) * 0.42);

  let canyonBase = mix(vec3<f32>(0.52, 0.23, 0.12), vec3<f32>(0.84, 0.53, 0.31), strata);
  let canyonCol = mix(canyonBase, vec3<f32>(0.36, 0.16, 0.10), (1.0 - grain) * 0.28);

  let basaltBase = mix(vec3<f32>(0.08, 0.09, 0.14), vec3<f32>(0.23, 0.25, 0.34), ridgeVal * 0.6 + grain * 0.4);
  let basaltCol = mix(basaltBase, vec3<f32>(0.05, 0.06, 0.09), smoothstep(0.65, 0.92, 1.0 - ridgeVal) * 0.45);

  var albedo = tidalCol * wTidal + meadowCol * wMeadow + forestCol * wForest + canyonCol * wCanyon + basaltCol * wBasalt;

  // Steep cliff rock exposure + layered cavernous interior stone
  let caveFactor = clamp(in.info.w, 0.0, 1.0);
  let cliffMask = smoothstep(0.28, 0.65, slope);
  let cliffRock = mix(vec3<f32>(0.19, 0.18, 0.21), vec3<f32>(0.44, 0.32, 0.25), strata * 0.65 + ridgeVal * 0.35);
  let cliffCrevice = mix(0.74, 1.08, smoothstep(0.15, 0.85, ridgeVal * 0.55 + grain * 0.45));
  albedo = mix(albedo, cliffRock * cliffCrevice, cliffMask);

  let caveFloorTint = mix(vec3<f32>(0.12, 0.15, 0.20), vec3<f32>(0.24, 0.29, 0.36), grain);
  let caveWallStone = mix(vec3<f32>(0.09, 0.11, 0.17), vec3<f32>(0.30, 0.28, 0.38), strata * 0.55 + ridgeVal * 0.45);
  let caveStone = mix(caveWallStone, caveFloorTint, smoothstep(0.55, 0.88, geoN.y)) * mix(0.76, 1.08, grain);
  albedo = mix(albedo, caveStone, caveFactor * 0.92);

  // Subtle cavity AO darkening in micro-recesses so surface relief reads crisply
  let rockiness = clamp(cliffMask + wBasalt * 0.85 + wCanyon * 0.55 + caveFactor * 0.95, 0.0, 1.0);
  let microAO = mix(0.84, 1.04, mix(grain, ridgeVal, rockiness * 0.55));
  albedo *= microAO;

  // Per-pixel normal perturbation from triplanar analytical gradients (tangent-projected onto geometric normal)
  var worldBumpGrad = detail.yzw * mix(0.19, 0.36, rockiness);
  worldBumpGrad += ridgeGrad * (0.14 * rockiness * ridgeFade);
  worldBumpGrad += vec3<f32>(0.0, strataDerivY * 0.08 * clamp(wCanyon + cliffMask + caveFactor * 0.8, 0.0, 1.0), 0.0);
  worldBumpGrad += rippleGrad * (wTidal * (1.0 - cliffMask) * (1.0 - caveFactor));

  let bumpDistFade = 1.0 - smoothstep(26.0, 95.0, dist);
  let surfGrad = worldBumpGrad - geoN * dot(worldBumpGrad, geoN);
  let n = normalize(geoN - surfGrad * (0.82 * bumpDistFade));

  // Subtle bioluminescence in tidal shallows, deepening abyssal trenches, hadal vents, spore meadow, basalt veins, and cave walls
  let abyssMask = smoothstep(-8.0, -26.0, h);
  let hadalMask = smoothstep(-24.0, -60.0, h);
  var vein = 0.0;
  if (wBasalt > 0.01 || caveFactor > 0.01 || abyssMask > 0.01 || hadalMask > 0.01) {
    let veinTri = triNoiseGrad(in.worldPos, triW, 0.24).x;
    vein = smoothstep(0.84, 0.94, 1.0 - abs(veinTri - 0.5) * 2.0);
  }
  let ventSpots = smoothstep(0.68, 0.88, vnoise(in.worldPos.xz * 0.19 - vec2<f32>(0.0, t * 0.04)));
  albedo = mix(albedo, mix(vec3<f32>(0.025, 0.045, 0.095), vec3<f32>(0.07, 0.11, 0.19), grain), abyssMask * 0.88);
  albedo = mix(albedo, vec3<f32>(0.012, 0.018, 0.042), hadalMask * 0.72);
  let tidalGlow = vec3<f32>(0.12, 0.92, 0.85) * wTidal * smoothstep(1.5, -0.5, h) * (1.0 - abyssMask * 0.85) * (0.18 + 0.12 * sin(t * 1.4 + in.worldPos.x * 0.2));
  let abyssPulse = 0.65 + 0.35 * sin(t * 1.3 + in.worldPos.z * 0.14 + in.worldPos.x * 0.11);
  let abyssGlow = vec3<f32>(0.08, 0.72, 1.0) * abyssMask * vein * abyssPulse;
  let hadalGlow = (vec3<f32>(0.24, 0.96, 0.86) * vein + vec3<f32>(0.48, 0.28, 1.0) * ventSpots * 0.65) * hadalMask * (0.75 + 0.45 * abyssPulse);
  let meadowGlow = vec3<f32>(0.35, 0.95, 0.52) * wMeadow * sporeSpots * 0.26;
  let basaltGlow = vec3<f32>(0.38, 0.55, 1.0) * wBasalt * vein * 0.42;
  let caveVeinTint = mix(vec3<f32>(0.16, 0.84, 0.95), vec3<f32>(0.64, 0.42, 1.0), smoothstep(0.35, 0.75, vnoise(in.worldPos.xz * 0.06)));
  let caveGlow = caveVeinTint * caveFactor * vein * (0.72 + 0.18 * sin(t * 1.1 + in.worldPos.y * 0.4));

  // Lighting (shadow bias uses geometric normal to avoid acne; diffuse & micro-specular use perturbed normal n)
  let sun = normalize(frame.sunDir.xyz);
  let eclipse = clamp(frame.sunDir.w, 0.0, 1.0);
  let dayFactor = smoothstep(-0.10, 0.28, sun.y) * (1.0 - eclipse * 0.88);
  let shadow = sampleShadow(in.worldPos, geoN, sun, dayFactor);
  let waterLightAtten = clamp(exp(min(0.0, h) * 0.045), 0.10, 1.0);
  let ndl = max(dot(n, sun), 0.0) * (1.0 - caveFactor * 0.88) * waterLightAtten;
  let hemi = 0.5 + 0.5 * n.y;
  let caveSideRelief = 0.5 + 0.5 * dot(n, normalize(vec3<f32>(0.45, 0.65, -0.55)));
  let caveAmbient = vec3<f32>(0.10, 0.14, 0.20) * caveFactor * (0.45 + 0.55 * caveSideRelief);
  let ambient = mix(vec3<f32>(0.016, 0.024, 0.044), vec3<f32>(0.17, 0.23, 0.31), dayFactor) * hemi * mix(1.0, 0.32, hadalMask * 0.65 + abyssMask * 0.35) + caveAmbient;
  let sunColor = mix(vec3<f32>(0.032, 0.048, 0.088), vec3<f32>(1.08, 1.00, 0.86), dayFactor);
  let sunVis = mix(1.0, shadow, dayFactor);
  let sunLight = sunColor * ndl * sunVis;

  // Material-dependent micro-specular (wet shoreline, basalt crystals, damp cave stone catch crisp glints)
  let specStrength = clamp(wetBand * wTidal * 0.28 + wBasalt * 0.16 + cliffMask * 0.09 + caveFactor * 0.14 + 0.03, 0.0, 0.35);
  let specPow = mix(18.0, 48.0, wetBand * wTidal + wBasalt * 0.6);
  let halfRaw = sun + viewDir;
  let halfVec = halfRaw / max(0.0001, length(halfRaw));
  let sunSpec = pow(max(dot(n, halfVec), 0.0), specPow) * specStrength * ndl * sunVis * dayFactor * (1.0 - caveFactor * 0.9);

  // Dynamic warm lantern point light (lights dark nights & caves smoothly across wide range)
  var lanternContrib = vec3<f32>(0.0);
  var lanternSpec = vec3<f32>(0.0);
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let dL = length(toL);
    let atten = frame.lanternLight.w / (1.0 + dL * dL * 0.0085 + dL * 0.035);
    let rangeFade = 1.0 - smoothstep(34.0, 62.0, dL);
    let lDir = toL / max(0.001, dL);
    let lWrap = clamp((dot(n, lDir) + 0.38) / 1.38, 0.0, 1.0);
    let flicker = 0.96 + 0.04 * sin(t * 9.5) * cos(t * 14.3);
    let rawL = atten * rangeFade * (0.30 + 0.70 * lWrap) * flicker * 1.65;
    lanternContrib = vec3<f32>(1.0, 0.78, 0.44) * min(2.4, rawL);
    let lHalfRaw = lDir + viewDir;
    let lHalf = lHalfRaw / max(0.0001, length(lHalfRaw));
    let lSpecAmt = pow(max(dot(n, lHalf), 0.0), specPow) * specStrength * atten * rangeFade * flicker * 0.85;
    lanternSpec = vec3<f32>(1.0, 0.84, 0.56) * min(0.8, lSpecAmt);
  }

  let emissive = (tidalGlow + meadowGlow + basaltGlow) * (1.25 - dayFactor * 0.75) + abyssGlow + hadalGlow + caveGlow;
  var lit = albedo * (ambient + sunLight * 0.92 + lanternContrib) + sunColor * sunSpec + lanternSpec + emissive;

  // Underwater caustics on exposed seabed (faded inside roofed underwater caves)
  if (h < 0.0) {
    let caustic = pow(0.5 + 0.5 * sin(in.worldPos.x * 1.3 + t * 2.1) * cos(in.worldPos.z * 1.3 - t * 1.7), 3.0);
    let depthFade = exp(h * 0.07) * (1.0 - caveFactor * 0.85);
    lit += vec3<f32>(0.12, 0.52, 0.58) * caustic * depthFade * 0.5;
  }

  // Atmospheric or underwater distance fog
  let underwaterCam = frame.cameraPos.y < 0.0;
  let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
  let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
  let uwFogCol = mix(mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth), vec3<f32>(0.004, 0.015, 0.048), hadalDepth);
  let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
  let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  lit = mix(lit, fogCol, clamp(fog, 0.0, 1.0));

  return vec4<f32>(lit, 1.0);
}
