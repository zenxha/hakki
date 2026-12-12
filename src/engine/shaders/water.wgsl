struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
};

@vertex
fn vs_main(@location(0) pos: vec3<f32>) -> VertexOut {
  let t = frame.cameraPos.w;
  var p = pos;
  p.y += sin(p.x * 0.32 + t * 1.6) * 0.06 + cos(p.z * 0.27 + t * 1.2) * 0.06;
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(p, 1.0);
  out.worldPos = p;
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let t = frame.cameraPos.w;
  let viewDir = normalize(frame.cameraPos.xyz - in.worldPos);

  // Procedural ripples
  let rx = sin(in.worldPos.x * 1.6 + t * 2.1) * 0.08 + cos(in.worldPos.z * 2.3 - t * 1.4) * 0.05;
  let rz = cos(in.worldPos.z * 1.8 + t * 1.9) * 0.08;
  let n = normalize(vec3<f32>(rx, 1.0, rz));

  let sun = normalize(frame.sunDir.xyz);
  let fresnel = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 3.0);
  let halfVec = normalize(sun + viewDir);
  let spec = pow(max(dot(n, halfVec), 0.0001), 96.0) * smoothstep(-0.1, 0.2, sun.y);

  let deep = vec3<f32>(0.04, 0.24, 0.32);
  let shallow = vec3<f32>(0.10, 0.56, 0.58);
  var col = mix(deep, shallow, 0.4 + 0.35 * fresnel) + vec3<f32>(1.0, 0.95, 0.85) * spec * 0.9;

  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let fogCol = select(frame.fogColor.rgb, vec3<f32>(0.03, 0.23, 0.31), underwaterCam);
  let fogDensity = select(frame.fogColor.w, 0.036, underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));

  return vec4<f32>(col, 0.72 + fresnel * 0.2);
}
