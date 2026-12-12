struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

struct SporeParticle {
  pos: vec4<f32>,
  vel: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> particles: array<SporeParticle>;

struct ParticleOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) quadUv: vec2<f32>,
  @location(1) glow: vec3<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> ParticleOut {
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, 1.0)
  );
  let c = corners[vid];
  let p = particles[iid];

  let clipCenter = frame.viewProj * vec4<f32>(p.pos.xyz, 1.0);
  let pulse = 0.65 + 0.35 * sin(frame.cameraPos.w * 2.4 + p.pos.w);
  let size = p.vel.w * pulse;

  var out: ParticleOut;
  out.clipPos = clipCenter + vec4<f32>(c.x * size * 0.14, c.y * size * 0.22, 0.0, 0.0);
  out.quadUv = c;
  let hueShift = fract(p.pos.w * 0.15915);
  out.glow = mix(vec3<f32>(0.25, 0.95, 0.78), vec3<f32>(0.65, 0.72, 1.0), hueShift);
  return out;
}

@fragment
fn fs_main(in: ParticleOut) -> @location(0) vec4<f32> {
  let d = length(in.quadUv);
  if (d > 1.0) {
    discard;
  }
  let alpha = pow(1.0 - d, 2.2) * 0.72;
  return vec4<f32>(in.glow, alpha);
}
