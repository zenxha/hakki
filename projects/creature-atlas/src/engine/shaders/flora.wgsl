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
  extra: vec4<f32>,     // x = yaw, y = phase, z = kind (0..7), w = scaleY
};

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
  var lp = vec3<f32>(in.pos.x * scaleXZ, in.pos.y * scaleY, in.pos.z * scaleXZ);

  // Subtle organic lean per instance
  let lean = sin(yaw * 3.7 + inst.extra.y) * 0.14 * in.tipMask;
  lp.x += lean;

  let kind = inst.extra.z;
  let swayAmp = select(select(0.08, 0.30, kind > 6.5), 0.0, kind > 5.5 && kind < 6.5);
  let swayFreq = select(1.4, 1.85, kind > 6.5);
  let sway = sin(t * swayFreq + inst.extra.y + lp.y * 0.85) * swayAmp * in.tipMask;
  lp.x += sway;
  lp.z += cos(t * swayFreq * 0.8 + inst.extra.y + lp.y * 0.7) * swayAmp * 0.45 * in.tipMask;

  let rx = lp.x * cy - lp.z * sy;
  let rz = lp.x * sy + lp.z * cy;
  let wp = vec3<f32>(rx, lp.y, rz) + inst.posScale.xyz;

  let wn = normalize(vec3<f32>(in.normal.x * cy - in.normal.z * sy, in.normal.y, in.normal.x * sy + in.normal.z * cy));

  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(wp, 1.0);
  out.worldPos = wp;
  out.normal = wn;
  out.tipMask = in.tipMask;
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
  if (kind > 2.5 && kind < 4.5 && in.tipMask < 0.32) {
    // Rich dark trunk bark
    baseCol = mix(vec3<f32>(0.22, 0.16, 0.14), vec3<f32>(0.34, 0.28, 0.22), mottle);
  } else if (kind < 0.5 && in.tipMask < 0.45) {
    // Pale mushroom stalk
    baseCol = mix(vec3<f32>(0.68, 0.72, 0.66), inst.colorGlow.rgb, 0.35);
  }

  let ambient = mix(vec3<f32>(0.10, 0.14, 0.22), vec3<f32>(0.28, 0.34, 0.42), dayFactor);
  let litBase = baseCol * (ambient + ndl * 0.85);
  let glow = inst.colorGlow.rgb * in.tipMask * inst.colorGlow.w * (1.3 - dayFactor * 0.65);

  var col = litBase + glow;
  if (in.worldPos.y < 0.0) {
    let t = frame.cameraPos.w;
    let caustic = pow(max(0.0001, 0.5 + 0.5 * sin(in.worldPos.x * 1.4 + t * 2.1) * cos(in.worldPos.z * 1.4 - t * 1.7)), 3.0);
    col += vec3<f32>(0.12, 0.52, 0.58) * caustic * exp(in.worldPos.y * 0.08) * 0.45;
  }
  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let fogCol = select(frame.fogColor.rgb, vec3<f32>(0.03, 0.23, 0.31), underwaterCam);
  let fogDensity = select(frame.fogColor.w, 0.036, underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
  return vec4<f32>(col, 1.0);
}
