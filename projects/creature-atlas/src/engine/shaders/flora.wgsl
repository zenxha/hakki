struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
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
    default: {}
  }
  return freq;
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> instances: array<FloraInstance>;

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

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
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
  let swayMask = min(tip, 1.3);

  var lp = vec3<f32>(mp.x * scaleXZ, mp.y * scaleY, mp.z * scaleXZ);

  // Subtle organic lean per instance
  let lean = sin(yaw * 3.7 + inst.extra.y) * 0.14 * swayMask;
  lp.x += lean;

  let kind = inst.extra.z;
  let swayAmp = swayAmpFor(kind);
  let swayFreq = swayFreqFor(kind);
  let sway = sin(t * swayFreq + inst.extra.y + lp.y * 0.85) * swayAmp * swayMask;
  lp.x += sway;
  lp.z += cos(t * swayFreq * 0.8 + inst.extra.y + lp.y * 0.7) * swayAmp * 0.45 * swayMask;

  let rx = lp.x * cy - lp.z * sy;
  let rz = lp.x * sy + lp.z * cy;
  let wp = vec3<f32>(rx, lp.y, rz) + inst.posScale.xyz;

  let wn = normalize(vec3<f32>(mn.x * cy - mn.z * sy, mn.y, mn.x * sy + mn.z * cy));

  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(wp, 1.0);
  out.worldPos = wp;
  out.normal = wn;
  out.tipMask = tip;
  out.instIdx = instIdx;
  return out;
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
  let inst = instances[in.instIdx];
  let n = normalize(in.normal);
  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.12, 0.28, sun.y);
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
  let ambient = mix(vec3<f32>(0.10, 0.14, 0.22), vec3<f32>(0.28, 0.34, 0.42), dayFactor) * waterLightAtten;
  let litBase = baseCol * (ambient + ndl * 0.85 * waterLightAtten);
  let night = max(1.3 - dayFactor * 0.65, smoothstep(-3.0, -34.0, in.worldPos.y) * 1.85);
  var glowMask = in.tipMask;
  if (kind > 7.5 && kind < 17.5) {
    // Bark stays dark; pods pulse slowly, each tree on its own phase.
    glowMask = max(0.0, in.tipMask - 0.25) * 1.2;
    if (in.tipMask > 1.05) {
      glowMask *= 0.85 + 0.15 * sin(frame.cameraPos.w * 1.7 + inst.extra.y * 3.0 + in.worldPos.y);
    }
  }
  let glow = inst.colorGlow.rgb * glowMask * inst.colorGlow.w * night + veinGlow * night;

  var col = litBase + glow;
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
