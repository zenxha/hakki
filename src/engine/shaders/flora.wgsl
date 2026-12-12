struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

struct FloraInstance {
  posScale: vec4<f32>,  // xyz = world pos, w = scale
  colorGlow: vec4<f32>, // rgb = base color, w = glowAmount
  extra: vec4<f32>,     // x = yaw, y = phase, z = kind (0: mushroom, 1: crystal, 2: reed), w = unused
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

  var lp = in.pos * inst.posScale.w;
  let sway = sin(t * 1.4 + inst.extra.y + lp.y * 0.4) * 0.08 * in.tipMask;
  lp.x += sway;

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

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let inst = instances[in.instIdx];
  let n = normalize(in.normal);
  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.12, 0.28, sun.y);
  let ndl = max(dot(n, sun), 0.0);

  let baseCol = inst.colorGlow.rgb;
  let ambient = mix(vec3<f32>(0.10, 0.14, 0.22), vec3<f32>(0.28, 0.34, 0.42), dayFactor);
  let litBase = baseCol * (ambient + ndl * 0.85);
  let glow = baseCol * in.tipMask * inst.colorGlow.w * (1.3 - dayFactor * 0.65);

  var col = litBase + glow;
  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let fogCol = select(frame.fogColor.rgb, vec3<f32>(0.03, 0.23, 0.31), underwaterCam);
  let fogDensity = select(frame.fogColor.w, 0.036, underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
  return vec4<f32>(col, 1.0);
}
