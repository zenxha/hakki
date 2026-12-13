struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>,
};

struct FxInstance {
  posScale: vec4<f32>,   // xyz = pos, w = scale
  colorAlpha: vec4<f32>, // rgb = glow color, w = alpha
  rotShape: vec4<f32>,   // x = yaw, y = pitch, z = shapeKind (0: orb/blast, 1: slash arc), w = unused
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> fxList: array<FxInstance>;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldNormal: vec3<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) @interpolate(flat) instIdx: u32,
};

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let fx = fxList[instIdx];
  var lp = in.pos * fx.posScale.w;
  var ln = in.normal;

  if (fx.rotShape.z > 1.5) {
    // Tether cable aligned from midpoint along (+Z rotated by -pitch then +yaw)
    lp = vec3<f32>(in.pos.x * fx.posScale.w, in.pos.y * fx.posScale.w, in.pos.z * fx.rotShape.w);
    let cp = cos(-fx.rotShape.y);
    let sp = sin(-fx.rotShape.y);
    let py = lp.y * cp - lp.z * sp;
    let pz = lp.y * sp + lp.z * cp;
    lp.y = py;
    lp.z = pz;

    let cy = cos(fx.rotShape.x);
    let sy = sin(fx.rotShape.x);
    let rx = lp.x * cy + lp.z * sy;
    let rz = -lp.x * sy + lp.z * cy;
    lp.x = rx;
    lp.z = rz;
  } else if (fx.rotShape.z > 0.5) {
    // Crescent sword slash arc
    lp.x *= 1.55;
    lp.y *= 0.11;
    lp.z = lp.z * 0.35 - (lp.x * lp.x) * 0.18;

    let cp = cos(fx.rotShape.y);
    let sp = sin(fx.rotShape.y);
    let py = lp.y * cp - lp.z * sp;
    let pz = lp.y * sp + lp.z * cp;
    lp.y = py;
    lp.z = pz;

    let cy = cos(fx.rotShape.x);
    let sy = sin(fx.rotShape.x);
    let rx = lp.x * cy + lp.z * sy;
    let rz = -lp.x * sy + lp.z * cy;
    lp.x = rx;
    lp.z = rz;
  }

  let wp = lp + fx.posScale.xyz;
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(wp, 1.0);
  out.worldNormal = normalize(ln);
  out.worldPos = wp;
  out.instIdx = instIdx;
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let fx = fxList[in.instIdx];
  let viewDir = normalize(frame.cameraPos.xyz - in.worldPos);
  let rim = 0.45 + 0.55 * pow(max(0.0001, 1.0 - abs(dot(viewDir, normalize(in.worldNormal)))), 1.5);
  return vec4<f32>(fx.colorAlpha.rgb * (1.1 + rim * 0.7), fx.colorAlpha.w * rim);
}
