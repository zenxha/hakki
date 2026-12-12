struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>,
};

struct GibInstance {
  posScale: vec4<f32>, // xyz = world pos, w = uniform scale
  rotScale: vec4<f32>, // xyz = euler angles (yaw, pitch, roll), w = fade (1..0)
  colorA: vec4<f32>,   // rgb = outer carapace, w = stretchX
  colorB: vec4<f32>,   // rgb = inner flesh/glow, w = stretchZ
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> gibs: array<GibInstance>;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) localPos: vec3<f32>,
  @location(3) @interpolate(flat) instIdx: u32,
};

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let g = gibs[instIdx];
  let sc = g.posScale.w * g.rotScale.w;
  var lp = vec3<f32>(in.pos.x * g.colorA.w, in.pos.y, in.pos.z * g.colorB.w) * sc;
  var ln = in.normal;

  let cy = cos(g.rotScale.x);
  let sy = sin(g.rotScale.x);
  let cp = cos(g.rotScale.y);
  let sp = sin(g.rotScale.y);
  let cr = cos(g.rotScale.z);
  let sr = sin(g.rotScale.z);

  // Rotate Z -> X -> Y
  let x1 = lp.x * cr - lp.y * sr;
  let y1 = lp.x * sr + lp.y * cr;
  let y2 = y1 * cp - lp.z * sp;
  let z2 = y1 * sp + lp.z * cp;
  let rx = x1 * cy + z2 * sy;
  let rz = -x1 * sy + z2 * cy;

  let nx1 = ln.x * cr - ln.y * sr;
  let ny1 = ln.x * sr + ln.y * cr;
  let ny2 = ny1 * cp - ln.z * sp;
  let nz2 = ny1 * sp + ln.z * cp;
  let rnx = nx1 * cy + nz2 * sy;
  let rnz = -nx1 * sy + nz2 * cy;

  let wp = vec3<f32>(rx, y2, rz) + g.posScale.xyz;

  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(wp, 1.0);
  out.worldPos = wp;
  out.worldNormal = normalize(vec3<f32>(rnx, ny2, rnz));
  out.localPos = in.pos;
  out.instIdx = instIdx;
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let g = gibs[in.instIdx];
  let n = normalize(in.worldNormal);
  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.28, sun.y);

  // Mix outer creature skin and torn inner flesh/ichor
  let splitMask = smoothstep(-0.15, 0.22, in.localPos.y + in.localPos.x * 0.4);
  let albedo = mix(g.colorB.rgb, g.colorA.rgb, splitMask);
  let ndl = max(dot(n, sun), 0.0) * dayFactor;
  let ambient = mix(vec3<f32>(0.025, 0.036, 0.062), vec3<f32>(0.32, 0.36, 0.44), dayFactor);
  var lanternContrib = vec3<f32>(0.0);
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let dL = length(toL);
    let atten = frame.lanternLight.w / (1.0 + dL * dL * 0.0085 + dL * 0.035);
    lanternContrib = vec3<f32>(1.0, 0.78, 0.44) * min(2.2, atten * (1.0 - smoothstep(34.0, 62.0, dL)) * 1.5);
  }
  var col = albedo * (ambient + ndl * 0.9 + lanternContrib) + g.colorB.rgb * (0.04 + 0.10 * dayFactor);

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
