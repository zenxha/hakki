struct ViewmodelUniforms {
  mvp: mat4x4<f32>,
  sunDir: vec4<f32>, // w = underwaterFlag (1.0 if submerged)
  tint: vec4<f32>,   // rgb = muzzle/hit flash, w = flashAmount
};

@group(0) @binding(0) var<uniform> vm: ViewmodelUniforms;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
  @location(3) emissive: f32,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) color: vec3<f32>,
  @location(2) emissive: f32,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  var out: VertexOut;
  out.clipPos = vm.mvp * vec4<f32>(in.pos, 1.0);
  out.normal = in.normal;
  out.color = in.color;
  out.emissive = in.emissive;
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let n = normalize(in.normal);
  let lightDir = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let ndl = max(dot(n, lightDir), 0.0);
  let hemi = 0.5 + 0.5 * n.y;
  let lit = in.color * (0.28 + 0.25 * hemi + 0.72 * ndl) + in.color * in.emissive * 0.85;
  var col = lit + vm.tint.rgb * vm.tint.w * 0.45;
  if (vm.sunDir.w > 0.5) {
    col = mix(col, vec3<f32>(0.05, 0.30, 0.38), 0.28);
  }
  return vec4<f32>(col, 1.0);
}
