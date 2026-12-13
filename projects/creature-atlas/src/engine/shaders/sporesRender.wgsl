struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>,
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
  @location(2) fade: f32,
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

  let toParticle = p.pos.xyz - frame.cameraPos.xyz;
  let dist = length(toParticle);

  var out: ParticleOut;
  if (dist < 1.2 || dist > 72.0) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.quadUv = c;
    out.glow = vec3<f32>(0.0);
    out.fade = 0.0;
    return out;
  }

  let look = toParticle / dist;
  let upHint = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(look.y) > 0.98);
  let right = normalize(cross(upHint, look));
  let up = cross(look, right);

  let pulse = 0.65 + 0.35 * sin(frame.cameraPos.w * 2.4 + p.pos.w);
  let underwater = p.pos.y < -0.15;
  let worldSize = p.vel.w * pulse * select(0.14, 0.19, underwater);
  let worldPos = p.pos.xyz + (right * c.x + up * c.y) * worldSize;

  out.clipPos = frame.viewProj * vec4<f32>(worldPos, 1.0);
  out.quadUv = c;
  let hueShift = fract(p.pos.w * 0.15915);
  let abyssSnow = smoothstep(-8.0, -50.0, p.pos.y);
  let airGlow = mix(vec3<f32>(0.25, 0.95, 0.78), vec3<f32>(0.65, 0.72, 1.0), hueShift);
  let waterGlow = mix(vec3<f32>(0.38, 0.92, 1.0), vec3<f32>(0.78, 0.98, 1.0), hueShift);
  let hadalGlow = mix(vec3<f32>(0.15, 0.98, 0.88), vec3<f32>(0.62, 0.42, 1.0), hueShift) * (1.25 + 0.45 * pulse);
  out.glow = select(airGlow, mix(waterGlow, hadalGlow, abyssSnow), underwater);
  out.fade = smoothstep(1.2, 3.0, dist) * (1.0 - smoothstep(48.0, 72.0, dist)) * (1.0 + abyssSnow * 0.35);
  return out;
}

@fragment
fn fs_main(in: ParticleOut) -> @location(0) vec4<f32> {
  let d = length(in.quadUv);
  if (d > 1.0 || in.fade <= 0.001) {
    discard;
  }
  let alpha = pow(max(0.0001, 1.0 - d), 2.2) * 0.72 * in.fade;
  return vec4<f32>(in.glow, alpha);
}
