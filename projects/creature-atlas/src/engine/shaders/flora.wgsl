struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>, // xyz = world pos, w = intensity
};

struct FloraInstance {
  posScale: vec4<f32>,  // xyz = world pos, w = scaleXZ
  colorGlow: vec4<f32>, // rgb = base color, w = glowAmount
  extra: vec4<f32>,     // x = yaw, y = phase, z = kind (0..17), w = scaleY
};

// tipMask conventions (see treeMeshes.ts):
//   0..0.3 bark, 0.3..1 living tissue, 1..2 emissive pods, >= 2.5 spinning part (subtract 3).
const SPIN_OFFSET: f32 = 3.0;

fn kindId(kind: f32) -> u32 {
  return u32(kind + 0.5);
}

fn swayAmpFor(kind: f32) -> f32 {
  var amp = 0.08;
  switch kindId(kind) {
    case 6u: { amp = 0.0; }    // coral
    case 7u: { amp = 0.30; }   // kelp
    case 18u: { amp = 0.12; }  // sea anemone / tube sponge
    case 19u: { amp = 0.22; }  // sea fan plume
    case 8u: { amp = 0.16; }   // lantern willow strands
    case 14u: { amp = 0.14; }  // bellcap tendrils
    case 17u: { amp = 0.10; }  // tree fern fronds
    case 11u, 13u, 16u: { amp = 0.05; } // stiff baobab, antler, halo
    case 20u: { amp = 0.24; }   // meadow & tidal grass blades
    case 21u: { amp = 0.15; }   // forest ferns
    case 22u: { amp = 0.07; }   // stiff canyon desert scrub
    case 23u: { amp = 0.06; }   // volcanic basalt tuft
    default: {}
  }
  return amp;
}

fn swayFreqFor(kind: f32) -> f32 {
  var freq = 1.4;
  switch kindId(kind) {
    case 7u: { freq = 1.85; }
    case 18u: { freq = 1.45; }
    case 19u: { freq = 1.65; }
    case 14u: { freq = 0.9; }
    case 8u: { freq = 1.1; }
    case 20u: { freq = 2.15; }
    case 21u: { freq = 1.75; }
    case 22u, 23u: { freq = 1.5; }
    default: {}
  }
  return freq;
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> instances: array<FloraInstance>;
@group(2) @binding(0) var shadowMap: texture_depth_2d;
@group(2) @binding(1) var shadowSampler: sampler_comparison;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) tipMask: f32,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) tipMask: f32,
  @location(3) @interpolate(flat) instIdx: u32,
};

struct FloraWorldPos {
  wp: vec3<f32>,
  wn: vec3<f32>,
  tip: f32,
};

fn computeFloraWorldPos(in: VertexIn, instIdx: u32) -> FloraWorldPos {
  let inst = instances[instIdx];
  let t = frame.cameraPos.w;
  let yaw = inst.extra.x;
  let cy = cos(yaw);
  let sy = sin(yaw);

  let scaleXZ = inst.posScale.w;
  let scaleY = inst.extra.w;

  // Spinning parts (halo rings) orbit the trunk axis before scaling.
  var tip = in.tipMask;
  var mp = in.pos;
  var mn = in.normal;
  if (tip >= 2.5) {
    tip = tip - SPIN_OFFSET;
    let spin = t * (0.22 + 0.07 * in.pos.y) + inst.extra.y;
    let cs = cos(spin);
    let ss = sin(spin);
    mp = vec3<f32>(mp.x * cs - mp.z * ss, mp.y, mp.x * ss + mp.z * cs);
    mn = vec3<f32>(mn.x * cs - mn.z * ss, mn.y, mn.x * ss + mn.z * cs);
  }
  let kind = inst.extra.z;
  let isGroundFoliage = kind >= 19.5;
  var distScale = 1.0;
  if (isGroundFoliage) {
    let camDist = length(inst.posScale.xyz - frame.cameraPos.xyz);
    distScale = 1.0 - smoothstep(66.0, 96.0, camDist);
  }
  let swayMask = select(min(tip, 1.3), tip * tip, isGroundFoliage);

  var lp = vec3<f32>(mp.x * scaleXZ * distScale, mp.y * scaleY * distScale, mp.z * scaleXZ * distScale);

  // Subtle organic lean per instance
  let lean = sin(yaw * 3.7 + inst.extra.y) * 0.14 * swayMask * distScale;
  lp.x += lean;

  let swayAmp = swayAmpFor(kind);
  let swayFreq = swayFreqFor(kind);
  if (isGroundFoliage) {
    // Rolling world-space breeze waves ripple smoothly across grass & fern patches
    let worldPhase = inst.posScale.x * 0.16 + inst.posScale.z * 0.13;
    let gust = sin(t * swayFreq + worldPhase) * 0.68 + sin(t * (swayFreq * 1.65) + inst.extra.y) * 0.32;
    let gustZ = cos(t * (swayFreq * 0.82) + worldPhase * 0.85 + inst.extra.y * 0.4);
    let rx0 = lp.x * cy - lp.z * sy;
    let rz0 = lp.x * sy + lp.z * cy;
    let wp = vec3<f32>(
      rx0 + gust * swayAmp * swayMask * distScale,
      lp.y,
      rz0 + gustZ * swayAmp * 0.55 * swayMask * distScale
    ) + inst.posScale.xyz;
    let wn = normalize(vec3<f32>(mn.x * cy - mn.z * sy, mn.y, mn.x * sy + mn.z * cy));
    return FloraWorldPos(wp, wn, tip);
  }

  let sway = sin(t * swayFreq + inst.extra.y + lp.y * 0.85) * swayAmp * swayMask;
  lp.x += sway;
  lp.z += cos(t * swayFreq * 0.8 + inst.extra.y + lp.y * 0.7) * swayAmp * 0.45 * swayMask;

  let rx = lp.x * cy - lp.z * sy;
  let rz = lp.x * sy + lp.z * cy;
  let wp = vec3<f32>(rx, lp.y, rz) + inst.posScale.xyz;
  let wn = normalize(vec3<f32>(mn.x * cy - mn.z * sy, mn.y, mn.x * sy + mn.z * cy));
  return FloraWorldPos(wp, wn, tip);
}

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let fw = computeFloraWorldPos(in, instIdx);
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(fw.wp, 1.0);
  out.worldPos = fw.wp;
  out.normal = fw.wn;
  out.tipMask = fw.tip;
  out.instIdx = instIdx;
  return out;
}

@vertex
fn vs_shadow(in: VertexIn, @builtin(instance_index) instIdx: u32) -> @builtin(position) vec4<f32> {
  let fw = computeFloraWorldPos(in, instIdx);
  return frame.lightViewProj * vec4<f32>(fw.wp, 1.0);
}

fn sampleFloraShadow(worldPos: vec3<f32>, n: vec3<f32>, sun: vec3<f32>, dayFactor: f32) -> f32 {
  let biased = worldPos + n * 0.22 + sun * 0.16;
  let ls = frame.lightViewProj * vec4<f32>(biased, 1.0);
  let ndc = ls.xyz / max(0.0001, ls.w);
  let rawUv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let uv = clamp(rawUv, vec2<f32>(0.002), vec2<f32>(0.998));
  let depth = clamp(ndc.z - 0.0014, 0.0, 1.0);
  let t = 1.0 / 2048.0;

  var acc = textureSampleCompare(shadowMap, shadowSampler, uv, depth) * 0.28;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, -t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, -t * 1.4), depth) * 0.18;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  let inRange = (1.0 - smoothstep(0.84, 0.99, edgeDist)) * f32(ndc.z >= 0.0 && ndc.z <= 1.0);
  return mix(1.0, acc, inRange * dayFactor);
}

fn hash2(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i), hash2(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash2(i + vec2<f32>(0.0, 1.0)), hash2(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  // Compute screen-space world derivatives in uniform control flow for faceted crystal shading
  let dpx = dpdx(in.worldPos);
  let dpy = dpdy(in.worldPos);

  let inst = instances[in.instIdx];
  let n = normalize(in.normal);
  let sun = normalize(frame.sunDir.xyz);
  let eclipse = clamp(frame.sunDir.w, 0.0, 1.0);
  let dayFactor = smoothstep(-0.12, 0.28, sun.y) * (1.0 - eclipse * 0.88);
  let ndl = max(dot(n, sun), 0.0);
  let kind = inst.extra.z;

  // Dappled procedural surface mottling + bark/trunk differentiation on trees/mushrooms
  let mottle = vnoise(in.worldPos.xz * 1.4 + in.worldPos.y * 0.9);
  var baseCol = inst.colorGlow.rgb * (0.82 + 0.36 * mottle);
  var veinGlow = vec3<f32>(0.0);
  if (kind > 2.5 && kind < 4.5 && in.tipMask < 0.32) {
    // Rich dark trunk bark
    baseCol = mix(vec3<f32>(0.22, 0.16, 0.14), vec3<f32>(0.34, 0.28, 0.22), mottle);
  } else if (kind < 0.5 && in.tipMask < 0.45) {
    // Pale mushroom stalk
    baseCol = mix(vec3<f32>(0.68, 0.72, 0.66), inst.colorGlow.rgb, 0.35);
  } else if (kind > 7.5 && kind < 17.5) {
    // Trees 8..17: bark below tip 0.3 blends into living tissue above it.
    let id = kindId(kind);
    let streak = vnoise(vec2<f32>(atan2(in.normal.z, in.normal.x) * 3.0, in.worldPos.y * 0.6));
    var bark = mix(vec3<f32>(0.22, 0.16, 0.14), vec3<f32>(0.36, 0.28, 0.22), mottle);
    if (id == 11u) {
      bark = mix(vec3<f32>(0.42, 0.36, 0.32), vec3<f32>(0.58, 0.5, 0.44), streak * 0.7 + mottle * 0.3);
    } else if (id == 12u) {
      bark = mix(vec3<f32>(0.13, 0.11, 0.1), vec3<f32>(0.24, 0.19, 0.15), mottle);
    } else if (id == 13u || id == 16u) {
      bark = mix(vec3<f32>(0.06, 0.06, 0.09), vec3<f32>(0.15, 0.14, 0.2), mottle);
      // Basalt trees carry thin glowing veins up the trunk.
      let v = vnoise(in.worldPos.xz * 2.2 + vec2<f32>(in.worldPos.y * 1.7, -in.worldPos.y * 0.9));
      let vein = 1.0 - smoothstep(0.0, 0.05, abs(v - 0.5));
      veinGlow = inst.colorGlow.rgb * vein * 0.75;
    }
    let barkWeight = 1.0 - smoothstep(0.24, 0.36, in.tipMask);
    baseCol = mix(baseCol, bark, barkWeight);
    veinGlow *= barkWeight;
    if (in.tipMask > 1.05) {
      // Emissive pods: paler core.
      baseCol = mix(baseCol, vec3<f32>(1.0, 0.96, 0.88), 0.35);
    }
  }

  let waterLightAtten = clamp(exp(min(0.0, in.worldPos.y) * 0.042), 0.12, 1.0);
  let shadow = sampleFloraShadow(in.worldPos, n, sun, dayFactor);
  let ambient = mix(vec3<f32>(0.018, 0.026, 0.046), vec3<f32>(0.19, 0.25, 0.32), dayFactor) * waterLightAtten;
  let sunLight = mix(vec3<f32>(0.024, 0.036, 0.068), vec3<f32>(1.04, 0.98, 0.88), dayFactor) * ndl * waterLightAtten * mix(1.0, shadow, dayFactor);

  // Dynamic warm lantern point light illuminates dark trees & foliage at night
  var lanternContrib = vec3<f32>(0.0);
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let dL = length(toL);
    let atten = frame.lanternLight.w / (1.0 + dL * dL * 0.0085 + dL * 0.035);
    let rangeFade = 1.0 - smoothstep(34.0, 62.0, dL);
    let lDir = toL / max(0.001, dL);
    let lWrap = clamp((dot(n, lDir) + 0.48) / 1.48, 0.0, 1.0);
    let flicker = 0.96 + 0.04 * sin(frame.cameraPos.w * 9.5) * cos(frame.cameraPos.w * 14.3);
    let rawL = atten * rangeFade * (0.32 + 0.68 * lWrap) * flicker * 1.65;
    lanternContrib = vec3<f32>(1.0, 0.78, 0.44) * min(2.4, rawL);
  }

  let litBase = baseCol * (ambient + sunLight * 0.88 + lanternContrib);
  let night = max(1.15 - dayFactor * 0.65, smoothstep(-3.0, -34.0, in.worldPos.y) * 1.85);
  var glowMask = in.tipMask;
  var groundTrans = vec3<f32>(0.0);
  var groundedLit = litBase;
  if (kind >= 19.5) {
    // Ground grass, ferns, canyon scrub, and basalt tufts: grounded root AO + warm backlit sunlight translucency
    let rootAo = mix(0.46, 1.14, clamp(in.tipMask, 0.0, 1.0));
    groundedLit = litBase * rootAo;
    let viewDir = normalize(frame.cameraPos.xyz - in.worldPos);
    let backLit = pow(max(dot(viewDir, -sun), 0.0), 3.2) * in.tipMask * dayFactor * mix(1.0, shadow, dayFactor) * waterLightAtten;
    groundTrans = baseCol * vec3<f32>(1.15, 1.18, 0.75) * backLit * 0.55;
    // Only basalt crystal-tufts (kind 23 with colorGlow.w > 0) shimmer gently at tips in the dark
    glowMask = select(0.0, pow(clamp(in.tipMask, 0.0, 1.0), 2.0), kindId(kind) == 23u);
  } else if (kind > 7.5 && kind < 17.5) {
    // Only explicit emissive pods/rings/caps glow brightly; regular leafy canopies stay dark at night
    let id = kindId(kind);
    if (in.tipMask > 1.05) {
      glowMask = (in.tipMask - 0.55) * (0.85 + 0.15 * sin(frame.cameraPos.w * 1.7 + inst.extra.y * 3.0 + in.worldPos.y));
    } else if (id == 14u) {
      // Bellcap drifter fungal cap glows softly
      glowMask = max(0.0, in.tipMask - 0.35) * 0.9;
    } else {
      glowMask = 0.0;
    }
  }
  let glow = inst.colorGlow.rgb * glowMask * inst.colorGlow.w * night + veinGlow * night;

  var col = groundedLit + groundTrans + glow;

  // Crystalline optical shading for Crystal Spires (kind == 1):
  // razor-crisp planar facets, Schlick Fresnel glass reflection, prismatic dispersion,
  // subsurface internal glow, and sharp sun + lantern facet glints!
  if (kindId(kind) == 1u) {
    let toCamC = frame.cameraPos.xyz - in.worldPos;
    let viewDir = toCamC / max(0.0001, length(toCamC));
    // Planar face normal from screen-space worldPos derivatives for razor-sharp crystal facets
    var flatN = normalize(cross(dpx, dpy) + vec3<f32>(0.0, 0.00001, 0.0));
    if (dot(flatN, n) < 0.0) {
      flatN = -flatN;
    }
    let cn = normalize(mix(n, flatN, 0.88));
    let ndv = clamp(dot(cn, viewDir), 0.0, 1.0);
    let fresnel = 0.10 + 0.90 * pow(1.0 - ndv, 3.4);

    // Prismatic chromatic dispersion across grazing facet angles
    let prismPhase = ndv * 0.95 + in.tipMask * 0.45 + dot(cn, vec3<f32>(0.35, 0.55, 0.25)) * 0.65;
    let prismRgb = 0.5 + 0.5 * cos(6.28318 * (prismPhase + vec3<f32>(0.0, 0.33, 0.67)));

    // Internal lattice refraction striations & deeper translucent core
    let lattice = vnoise(in.worldPos.xz * 4.8 + vec2<f32>(in.worldPos.y * 3.2, -in.worldPos.y * 2.4));
    let cleavage = 0.62 + 0.38 * smoothstep(0.25, 0.85, lattice);
    let deepTint = inst.colorGlow.rgb * vec3<f32>(0.55, 0.72, 0.92);
    let tipTrans = mix(deepTint, mix(inst.colorGlow.rgb, vec3<f32>(0.92, 0.98, 1.0), 0.42), in.tipMask);

    // Sharp sun facet specular + backlit subsurface transmission
    let cNdl = max(dot(cn, sun), 0.0);
    let halfSunRaw = sun + viewDir;
    let halfSun = halfSunRaw / max(0.0001, length(halfSunRaw));
    let sunSpec = pow(max(dot(cn, halfSun), 0.0), 116.0) * (0.85 + 0.95 * dayFactor) * mix(1.0, shadow, dayFactor);
    let backTrans = pow(max(dot(viewDir, -sun), 0.0), 3.0) * (0.28 + 0.55 * in.tipMask) * dayFactor * waterLightAtten;

    // Sharp sparkling lantern facet glints inside dark caves & at night
    var lanternSpec = vec3<f32>(0.0);
    if (frame.lanternLight.w > 0.01) {
      let toL = frame.lanternLight.xyz - in.worldPos;
      let dL = length(toL);
      let lDir = toL / max(0.001, dL);
      let halfLRaw = lDir + viewDir;
      let halfL = halfLRaw / max(0.0001, length(halfLRaw));
      let lAtten = frame.lanternLight.w / (1.0 + dL * dL * 0.009 + dL * 0.03);
      let lRange = 1.0 - smoothstep(32.0, 58.0, dL);
      let lGlint = pow(max(dot(cn, halfL), 0.0), 84.0) * 2.35 + pow(max(dot(viewDir, -lDir), 0.0), 2.5) * 0.45;
      lanternSpec = mix(vec3<f32>(1.0, 0.84, 0.52), prismRgb, 0.28) * lGlint * lAtten * lRange;
    }

    // Sky/cave environment mirror tint on grazing facets
    let reflEnv = mix(
      vec3<f32>(0.10, 0.18, 0.30),
      vec3<f32>(0.76, 0.92, 1.0),
      dayFactor * (0.45 + 0.55 * clamp(cn.y * 0.5 + 0.5, 0.0, 1.0))
    ) * waterLightAtten;
    let glassEdge = mix(reflEnv, prismRgb, 0.42) * fresnel * (0.65 + 0.45 * dayFactor);

    // Luminous crystalline core (glows gently in dark caves & night, crisp & gem-like in daylight)
    let corePulse = 0.88 + 0.12 * sin(frame.cameraPos.w * 2.1 + inst.extra.y * 4.0 + in.worldPos.y * 1.4);
    let innerGlow = mix(inst.colorGlow.rgb, prismRgb, 0.18) * (0.24 + 0.76 * in.tipMask) * inst.colorGlow.w * cleavage * corePulse * (0.72 + 0.55 * night);

    let facetDiffuse = tipTrans * cleavage * (ambient * 0.85 + vec3<f32>(0.95, 0.98, 1.0) * cNdl * dayFactor * waterLightAtten * mix(1.0, shadow, dayFactor) * 0.72 + lanternContrib * 0.85);
    let sunGlintCol = mix(vec3<f32>(1.0, 0.99, 0.96), prismRgb, 0.25) * sunSpec * waterLightAtten;
    col = facetDiffuse + tipTrans * backTrans + glassEdge + sunGlintCol + lanternSpec + innerGlow;
  }
  if (in.worldPos.y < 0.0) {
    let t = frame.cameraPos.w;
    let caustic = pow(max(0.0001, 0.5 + 0.5 * sin(in.worldPos.x * 1.4 + t * 2.1) * cos(in.worldPos.z * 1.4 - t * 1.7)), 3.0);
    col += vec3<f32>(0.12, 0.52, 0.58) * caustic * exp(in.worldPos.y * 0.08) * 0.45;
  }
  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
  let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
  let uwFogCol = mix(mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth), vec3<f32>(0.004, 0.015, 0.048), hadalDepth);
  let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
  let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
  return vec4<f32>(col, 1.0);
}
